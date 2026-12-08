const crypto = require("crypto");
const sequelize = require("../config/database");
const Application = require("../models/Application");

const webhookStatuses = {
  "email.sent": "pending",
  "email.delivery_delayed": "pending",
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.complained": "complained",
  "email.failed": "failed",
};

function createWebhookError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function verifyResendSignature(rawBody, headers, now = Date.now()) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    throw createWebhookError("Resend webhook verification is not configured.", 503);
  }

  const eventId = headers["svix-id"];
  const timestamp = headers["svix-timestamp"];
  const signatureHeader = headers["svix-signature"];
  const timestampSeconds = Number(timestamp);
  if (
    typeof eventId !== "string" ||
    typeof timestamp !== "string" ||
    !Number.isInteger(timestampSeconds) ||
    Math.abs(Math.floor(now / 1000) - timestampSeconds) > 5 * 60 ||
    typeof signatureHeader !== "string"
  ) {
    throw createWebhookError("Invalid or expired Resend webhook signature.", 401);
  }

  const encodedSecret = secret.startsWith("whsec_")
    ? secret.slice("whsec_".length)
    : secret;
  const signingKey = Buffer.from(encodedSecret, "base64");
  if (!signingKey.length) {
    throw createWebhookError("Resend webhook verification is misconfigured.", 503);
  }
  const signedContent = Buffer.concat([
    Buffer.from(`${eventId}.${timestamp}.`, "utf8"),
    Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8"),
  ]);
  const expected = crypto
    .createHmac("sha256", signingKey)
    .update(signedContent)
    .digest("base64");

  const valid = signatureHeader.split(" ").some((signature) => {
    const [version, value] = signature.split(",", 2);
    if (version !== "v1" || !value) return false;
    const actualBuffer = Buffer.from(value, "base64");
    const expectedBuffer = Buffer.from(expected, "base64");
    return (
      actualBuffer.length === expectedBuffer.length &&
      crypto.timingSafeEqual(actualBuffer, expectedBuffer)
    );
  });
  if (!valid) {
    throw createWebhookError("Invalid or expired Resend webhook signature.", 401);
  }

  return eventId;
}

function resolveDeliveryStatus(current, incoming) {
  if (current === "complained" || current === "bounced" || current === "failed") {
    return current;
  }
  if (current === "delivered" && incoming !== "complained") {
    return current;
  }
  return incoming;
}

async function processResendWebhook(rawBody, headers) {
  const webhookEventId = verifyResendSignature(rawBody, headers);
  let payload;
  try {
    payload = JSON.parse(
      Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody)
    );
  } catch {
    throw createWebhookError("Resend webhook body must be valid JSON.", 400);
  }

  const incomingStatus = webhookStatuses[payload?.type];
  if (!incomingStatus) {
    return { received: true, ignored: true };
  }

  const providerMessageId = payload?.data?.email_id || payload?.data?.id;
  if (typeof providerMessageId !== "string" || !providerMessageId.trim()) {
    throw createWebhookError("Resend webhook is missing its email identifier.", 400);
  }

  const ApplicationEmailEvent = require("../models/ApplicationEmailEvent");
  return sequelize.transaction(async (transaction) => {
    const emailEvent = await ApplicationEmailEvent.findOne({
      where: { provider_message_id: providerMessageId.trim() },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!emailEvent) {
      return { received: true, matched: false };
    }
    if (emailEvent.delivery_event_id === webhookEventId) {
      return { received: true, matched: true, duplicate: true };
    }

    const deliveryStatus = resolveDeliveryStatus(
      emailEvent.delivery_status,
      incomingStatus
    );
    await emailEvent.update(
      {
        delivery_status: deliveryStatus,
        delivery_event_id: webhookEventId,
        delivery_event_type: payload.type,
        delivery_received_at: new Date(),
      },
      { transaction }
    );

    const application = await Application.findByPk(emailEvent.application_id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (application) {
      const details =
        application.screening_details &&
        typeof application.screening_details === "object" &&
        !Array.isArray(application.screening_details)
          ? application.screening_details
          : {};
      const emailNotifications = { ...(details.emailNotifications || {}) };
      emailNotifications[emailEvent.email_type] = {
        ...(emailNotifications[emailEvent.email_type] || {}),
        id: emailEvent.id,
        type: emailEvent.email_type,
        status: emailEvent.status,
        recipientEmail: emailEvent.recipient_email,
        providerMessageId: emailEvent.provider_message_id || null,
        deliveryStatus,
        reason: emailEvent.last_error || null,
      };
      await application.update(
        {
          screening_details: {
            ...details,
            emailNotifications,
          },
        },
        { transaction }
      );
    }

    return { received: true, matched: true, duplicate: false };
  });
}

module.exports = {
  processResendWebhook,
  verifyResendSignature,
};
