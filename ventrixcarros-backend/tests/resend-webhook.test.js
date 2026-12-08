const crypto = require("crypto");
const test = require("node:test");
const assert = require("node:assert/strict");

const sequelize = require("../src/config/database");
const Application = require("../src/models/Application");
const ApplicationEmailEvent = require("../src/models/ApplicationEmailEvent");
const resendWebhookService = require("../src/services/resendWebhookService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function signedHeaders(rawBody, key, eventId, timestamp = String(Math.floor(Date.now() / 1000))) {
  const signature = crypto
    .createHmac("sha256", key)
    .update(`${eventId}.${timestamp}.${rawBody}`)
    .digest("base64");
  return {
    "svix-id": eventId,
    "svix-timestamp": timestamp,
    "svix-signature": `v1,${signature}`,
  };
}

test("verified Resend delivery events are idempotent and do not downgrade delivery status", async (t) => {
  const key = crypto.randomBytes(32);
  const secret = `whsec_${key.toString("base64")}`;
  const originalSecret = process.env.RESEND_WEBHOOK_SECRET;
  process.env.RESEND_WEBHOOK_SECRET = secret;
  t.after(() => {
    if (originalSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET;
    else process.env.RESEND_WEBHOOK_SECRET = originalSecret;
  });

  const emailEvent = {
    id: 55,
    application_id: 21,
    email_type: "rejected",
    status: "sent",
    recipient_email: "candidate@example.com",
    provider_message_id: "provider-message-id",
    delivery_status: "pending",
    delivery_event_id: null,
    updateCount: 0,
    update: async function update(values) {
      this.updateCount += 1;
      Object.assign(this, values);
      return this;
    },
  };
  const application = {
    screening_details: {},
    update: async function update(values) {
      Object.assign(this, values);
      return this;
    },
  };
  replace(sequelize, "transaction", async (callback) =>
    callback({ LOCK: { UPDATE: "UPDATE" } }), t);
  replace(ApplicationEmailEvent, "findOne", async () => emailEvent, t);
  replace(Application, "findByPk", async () => application, t);

  const deliveredPayload = JSON.stringify({
    type: "email.delivered",
    data: { email_id: "provider-message-id" },
  });
  const deliveredHeaders = signedHeaders(
    deliveredPayload,
    key,
    "event-delivered"
  );
  const first = await resendWebhookService.processResendWebhook(
    Buffer.from(deliveredPayload),
    deliveredHeaders
  );
  const duplicate = await resendWebhookService.processResendWebhook(
    Buffer.from(deliveredPayload),
    deliveredHeaders
  );

  assert.equal(first.matched, true);
  assert.equal(emailEvent.delivery_status, "delivered");
  assert.equal(
    application.screening_details.emailNotifications.rejected.deliveryStatus,
    "delivered"
  );
  assert.equal(duplicate.duplicate, true);
  assert.equal(emailEvent.updateCount, 1);

  const delayedPayload = JSON.stringify({
    type: "email.delivery_delayed",
    data: { email_id: "provider-message-id" },
  });
  await resendWebhookService.processResendWebhook(
    Buffer.from(delayedPayload),
    signedHeaders(delayedPayload, key, "event-delayed")
  );
  assert.equal(emailEvent.delivery_status, "delivered");
});

test("invalid Resend webhook signature is rejected before database access", async (t) => {
  const key = crypto.randomBytes(32);
  const originalSecret = process.env.RESEND_WEBHOOK_SECRET;
  process.env.RESEND_WEBHOOK_SECRET = `whsec_${key.toString("base64")}`;
  t.after(() => {
    if (originalSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET;
    else process.env.RESEND_WEBHOOK_SECRET = originalSecret;
  });

  let databaseCalls = 0;
  replace(sequelize, "transaction", async () => {
    databaseCalls += 1;
  }, t);
  const rawBody = Buffer.from(JSON.stringify({
    type: "email.delivered",
    data: { email_id: "provider-message-id" },
  }));
  const headers = signedHeaders(
    rawBody.toString("utf8"),
    key,
    "event-invalid"
  );
  headers["svix-signature"] = "v1,invalid-signature";

  await assert.rejects(
    resendWebhookService.processResendWebhook(rawBody, headers),
    (error) => error.status === 401
  );
  assert.equal(databaseCalls, 0);
});
