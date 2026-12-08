const { Op, literal } = require("sequelize");
const sequelize = require("../config/database");
const Application = require("../models/Application");
const Candidate = require("../models/Candidate");
const User = require("../models/User");
const aiToolsService = require("./aiToolsService");
const emailService = require("./emailService");
const automationConfig = require("../config/recruitmentAutomation");
const { getNotificationRecipient } = require("./applicationWorkflowService");

const BATCH_LIMIT = 25;
const RETRY_DELAY_MS = 60 * 1000;
const STALE_SEND_MINUTES = 15;
const statusByEmailType = {
  shortlisted: "shortlisted",
  rejected: "rejected",
  selected: "hired",
};

function getApplicationEmailEventModel() {
  return require("../models/ApplicationEmailEvent");
}

function errorMessage(error) {
  return String(error?.message || "Email could not be sent.").slice(0, 1000);
}

async function recoverStaleEvents(EmailEvent, now) {
  const staleBefore = new Date(
    now.getTime() - STALE_SEND_MINUTES * 60 * 1000
  );
  const staleSending = {
    status: "sending",
    last_attempt_at: { [Op.lt]: staleBefore },
  };

  await EmailEvent.update(
    {
      status: "failed",
      retryable: true,
      next_attempt_at: now,
      last_error:
        "Recovered an interrupted send; retry uses the same provider idempotency key.",
    },
    {
      where: {
        ...staleSending,
        attempt_count: {
          [Op.lt]: automationConfig.MAX_EMAIL_DELIVERY_ATTEMPTS,
        },
      },
    }
  );
  await EmailEvent.update(
    {
      status: "failed",
      retryable: false,
      next_attempt_at: null,
      last_error: "Maximum email delivery attempts reached.",
    },
    {
      where: {
        ...staleSending,
        attempt_count: {
          [Op.gte]: automationConfig.MAX_EMAIL_DELIVERY_ATTEMPTS,
        },
      },
    }
  );
}

async function setEventBlocked(event, reason) {
  await event.update({
    status: "blocked",
    retryable: false,
    next_attempt_at: null,
    last_error: reason,
  });
  return { id: event.id, status: "blocked", reason };
}

async function persistApplicationEmailStatus(event) {
  await sequelize.transaction(async (transaction) => {
    const application = await Application.findByPk(event.application_id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!application) return;

    const details =
      application.screening_details &&
      typeof application.screening_details === "object" &&
      !Array.isArray(application.screening_details)
        ? application.screening_details
        : {};
    const notifications = { ...(details.emailNotifications || {}) };
    notifications[event.email_type] = {
      id: event.id,
      type: event.email_type,
      status: event.status,
      recipientEmail: event.recipient_email,
      providerMessageId: event.provider_message_id || null,
      reason: event.last_error || null,
      acceptedAt: event.accepted_at || null,
    };

    const updates = {
      screening_details: {
        ...details,
        emailNotifications: notifications,
      },
    };
    if (event.email_type === "shortlisted") {
      if (event.status === "sending") {
        updates.shortlist_email_status = "sending";
      } else if (event.status === "sent") {
        updates.shortlist_email_status = "sent";
        updates.shortlist_email_sent_at = event.accepted_at;
      } else if (event.status === "failed" || event.status === "blocked") {
        updates.shortlist_email_status = "failed";
      }
    }

    await application.update(updates, { transaction });
  });
}

async function dispatchEvent(EmailEvent, queuedEvent, now) {
  const retrying = queuedEvent.status === "failed";
  const claimWhere = {
    id: queuedEvent.id,
    status: queuedEvent.status,
    attempt_count: {
      [Op.lt]: automationConfig.MAX_EMAIL_DELIVERY_ATTEMPTS,
    },
    ...(retrying
      ? {
          retryable: true,
          next_attempt_at: { [Op.lte]: now },
        }
      : {}),
  };
  const [claimed] = await EmailEvent.update(
    {
      status: "sending",
      attempt_count: literal("attempt_count + 1"),
      last_attempt_at: now,
      next_attempt_at: null,
      last_error: null,
    },
    { where: claimWhere }
  );
  if (!claimed) return { id: queuedEvent.id, status: "skipped" };

  const event = await EmailEvent.findByPk(queuedEvent.id);
  await persistApplicationEmailStatus(event);
  const application = await Application.findOne({
    where: {
      id: event.application_id,
      company_id: event.company_id,
    },
    include: [
      {
        model: Candidate,
        as: "candidate",
        required: true,
        include: [
          {
            model: User,
            as: "user",
            attributes: ["id", "email", "role"],
            required: false,
          },
        ],
      },
    ],
  });

  if (!application) {
    return setEventBlocked(event, "Application is no longer available.");
  }
  if (application.status !== statusByEmailType[event.email_type]) {
    await setEventBlocked(
      event,
      "Application decision changed before the notification could be sent."
    );
    await persistApplicationEmailStatus(event);
    return { id: event.id, status: "blocked", reason: event.last_error };
  }

  const recipient = getNotificationRecipient(application);
  if (!recipient.email || recipient.email !== event.recipient_email) {
    await setEventBlocked(
      event,
      recipient.reason || "Candidate email changed after recruiter approval."
    );
    await persistApplicationEmailStatus(event);
    return { id: event.id, status: "blocked", reason: event.last_error };
  }

  let providerResult;
  try {
    const savedRejectionDraft =
      event.email_type === "rejected"
        ? application.screening_details?.rejectionEmailDraft
        : null;
    if (
      event.email_type === "rejected" &&
      (savedRejectionDraft?.approved !== true ||
        typeof savedRejectionDraft.subject !== "string" ||
        typeof savedRejectionDraft.body !== "string" ||
        Number(savedRejectionDraft.recruiterId) !== Number(event.requested_by))
    ) {
      const error = new Error(
        "A recruiter must approve the rejection email preview before sending."
      );
      error.blocked = true;
      throw error;
    }

    const draft = savedRejectionDraft
      ? {
          subject: savedRejectionDraft.subject,
          body: savedRejectionDraft.body,
          recipientEmail: savedRejectionDraft.recipientEmail,
        }
      : await aiToolsService.generateDecisionEmailDraft(
          event.requested_by,
          event.application_id,
          event.email_type
        );
    if (
      !draft ||
      draft.recipientEmail?.trim().toLowerCase() !==
        event.recipient_email.trim().toLowerCase()
    ) {
      const error = new Error(
        "AI draft recipient does not match the approved candidate email."
      );
      error.blocked = true;
      throw error;
    }

    providerResult = await emailService.sendRecruiterComposedEmail({
      email: event.recipient_email,
      subject: draft.subject,
      body: draft.body,
      idempotencyKey: event.idempotency_key,
    });
    if (providerResult?.accepted !== true) {
      const error = new Error("Email provider did not confirm acceptance.");
      error.retryable = false;
      throw error;
    }
  } catch (error) {
    if (error.blocked) {
      await setEventBlocked(event, errorMessage(error));
      await persistApplicationEmailStatus(event);
      return { id: event.id, status: "blocked", reason: event.last_error };
    }
    const attempts = Number(event.attempt_count) || 1;
    const retryable =
      error.retryable === true &&
      attempts < automationConfig.MAX_EMAIL_DELIVERY_ATTEMPTS;
    const delay = Math.min(
      RETRY_DELAY_MS * 2 ** Math.max(0, attempts - 1),
      60 * 60 * 1000
    );
    await event.update({
      status: "failed",
      retryable,
      next_attempt_at: retryable ? new Date(Date.now() + delay) : null,
      last_error: errorMessage(error),
    });
    await persistApplicationEmailStatus(event);
    console.error(
      `Automated candidate email failed for event ${event.id} (attempt ${attempts}).`
    );
    return {
      id: event.id,
      status: "failed",
      retryable,
      reason: errorMessage(error),
    };
  }

  await event.update({
    status: "sent",
    provider_message_id: providerResult.providerMessageId || null,
    accepted_at: new Date(),
    delivery_status: "pending",
    retryable: false,
    next_attempt_at: null,
    last_error: null,
  });
  await persistApplicationEmailStatus(event);
  return { id: event.id, status: "sent" };
}

async function dispatchPendingApplicationEmails() {
  if (!automationConfig.isLiveRecruitmentAutomationEnabled()) {
    return { processed: 0, skipped: true, reason: "automation_not_live" };
  }

  const EmailEvent = getApplicationEmailEventModel();
  const now = new Date();
  await recoverStaleEvents(EmailEvent, now);
  const events = await EmailEvent.findAll({
    where: {
      [Op.or]: [
        {
          status: "queued",
          attempt_count: {
            [Op.lt]: automationConfig.MAX_EMAIL_DELIVERY_ATTEMPTS,
          },
        },
        {
          status: "failed",
          retryable: true,
          attempt_count: {
            [Op.lt]: automationConfig.MAX_EMAIL_DELIVERY_ATTEMPTS,
          },
          next_attempt_at: { [Op.lte]: now },
        },
      ],
    },
    order: [["created_at", "ASC"]],
    limit: BATCH_LIMIT,
  });

  const results = [];
  for (const event of events) {
    results.push(await dispatchEvent(EmailEvent, event, now));
  }
  return {
    processed: results.length,
    sent: results.filter((result) => result.status === "sent").length,
    failed: results.filter((result) => result.status === "failed").length,
    blocked: results.filter((result) => result.status === "blocked").length,
  };
}

module.exports = {
  dispatchPendingApplicationEmails,
};
