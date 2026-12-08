const crypto = require("crypto");
const { Op, QueryTypes } = require("sequelize");
const sequelize = require("../config/database");
const Application = require("../models/Application");
const Candidate = require("../models/Candidate");
const Job = require("../models/Job");
const User = require("../models/User");
const Shortlist = require("../models/Shortlist");
const automationConfig = require("../config/recruitmentAutomation");
const aiToolsService = require("./aiToolsService");

const decisionStatuses = new Set([
  "submitted",
  "reviewing",
  "shortlisted",
  "rejected",
  "hired",
]);
const emailTypeByStatus = {
  shortlisted: "shortlisted",
  hired: "selected",
};
const applicationStatusByEmailType = {
  shortlisted: "shortlisted",
  rejected: "rejected",
  selected: "hired",
};

function getApplicationEmailEventModel() {
  return require("../models/ApplicationEmailEvent");
}

function normalizeEmail(value) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

function getNotificationRecipient(application) {
  const account = application.candidate?.user;
  const accountEmail = normalizeEmail(account?.email);
  const profileEmail = normalizeEmail(application.candidate?.email);
  const extractedEmail = normalizeEmail(
    application.screening_details?.resumeProcessing?.extractedData?.email
  );
  const consent =
    application.screening_details?.communicationConsent?.recruitmentEmail
      ?.granted === true;

  if (!consent) {
    return {
      email: null,
      reason: "Candidate has not consented to recruitment email notifications.",
    };
  }
  if (account?.role !== "candidate" || !accountEmail) {
    return {
      email: null,
      reason: "A valid candidate account email is not available.",
    };
  }
  if (!profileEmail || accountEmail !== profileEmail) {
    return {
      email: null,
      reason: "The candidate account and profile emails do not match.",
    };
  }
  if (extractedEmail && accountEmail !== extractedEmail) {
    return {
      email: null,
      reason: "The resume email does not match the candidate account email.",
    };
  }

  return { email: accountEmail, reason: null };
}

function eventSummary(event) {
  if (!event) return null;
  const value = typeof event.get === "function" ? event.get({ plain: true }) : event;
  return {
    id: value.id,
    type: value.email_type,
    status: value.status,
    recipientEmail: value.recipient_email,
    providerMessageId: value.provider_message_id || null,
    reason: value.last_error || null,
    retryable: value.retryable === true || value.retryable === 1,
    deliveryStatus: value.delivery_status || null,
  };
}

async function blockEmailEvent(event, reason, application, transaction) {
  await event.update(
    {
      status: "blocked",
      retryable: false,
      next_attempt_at: null,
      last_error: reason,
    },
    { transaction }
  );
  if (application) {
    const details =
      application.screening_details &&
      typeof application.screening_details === "object" &&
      !Array.isArray(application.screening_details)
        ? application.screening_details
        : {};
    const emailNotifications = { ...(details.emailNotifications || {}) };
    emailNotifications[event.email_type] = eventSummary(event);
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
  return eventSummary(event);
}

async function queueDecisionEmail(application, recruiter, status, transaction) {
  const emailType = emailTypeByStatus[status];
  if (!emailType) return null;

  const recipient = getNotificationRecipient(application);
  const idempotencyKey = crypto
    .createHash("sha256")
    .update(`${application.id}:${emailType}:v1`)
    .digest("hex");
  const EmailEvent = getApplicationEmailEventModel();
  const [event, created] = await EmailEvent.findOrCreate({
    where: { idempotency_key: idempotencyKey },
    defaults: {
      application_id: application.id,
      company_id: recruiter.company_id,
      job_id: application.job_id,
      requested_by: recruiter.id,
      email_type: emailType,
      status: recipient.email ? "queued" : "blocked",
      idempotency_key: idempotencyKey,
      recipient_email: recipient.email,
      attempt_count: 0,
      retryable: false,
      last_error: recipient.reason,
    },
    transaction,
  });

  if (
    !created &&
    event.status === "blocked" &&
    recipient.email
  ) {
    await event.update(
      {
        status: "queued",
        recipient_email: recipient.email,
        last_error: null,
        retryable: false,
      },
      { transaction }
    );
  }

  return event;
}

function getApplicationDetails(application) {
  return application.screening_details &&
    typeof application.screening_details === "object" &&
    !Array.isArray(application.screening_details)
    ? application.screening_details
    : {};
}

async function findRejectedApplication(userId, applicationId, transaction) {
  const recruiter = await getRecruiter(userId);
  const application = await Application.findOne({
    where: {
      id: applicationId,
      company_id: recruiter.company_id,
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
      {
        model: Job,
        as: "job",
        attributes: ["id", "title"],
        required: true,
      },
    ],
    ...(transaction
      ? { transaction, lock: transaction.LOCK.UPDATE }
      : {}),
  });

  if (!application) {
    const error = new Error("Application was not found for your company.");
    error.status = 404;
    throw error;
  }
  if (application.status !== "rejected") {
    const error = new Error(
      "A rejection email is available only after a recruiter marks the application rejected."
    );
    error.status = 409;
    throw error;
  }

  return { recruiter, application };
}

function assertRecipientEligible(application) {
  const recipient = getNotificationRecipient(application);
  if (!recipient.email) {
    const error = new Error(recipient.reason);
    error.status = 409;
    throw error;
  }
  return recipient.email;
}

async function generateRejectionEmailDraft(userId, applicationId) {
  const { application } = await findRejectedApplication(userId, applicationId);
  const recipientEmail = assertRecipientEligible(application);
  const draft = await aiToolsService.generateDecisionEmailDraft(
    userId,
    application.id,
    "rejected"
  );

  if (normalizeEmail(draft.recipientEmail) !== recipientEmail) {
    const error = new Error(
      "The generated draft recipient does not match the eligible candidate email."
    );
    error.status = 409;
    throw error;
  }

  return {
    ...draft,
    recipientEmail,
    applicationId: application.id,
  };
}

async function assertApplicationEmailOutboxAvailable() {
  const tables = await sequelize.query(
    `SELECT COUNT(*) AS table_count
     FROM information_schema.tables
     WHERE table_schema = DATABASE()
       AND table_name = 'application_email_events'`,
    { type: QueryTypes.SELECT }
  );
  const tableCount = Number(tables?.[0]?.table_count || 0);
  if (!Number.isFinite(tableCount) || tableCount < 1) {
    const error = new Error(
      "Rejection email sending is unavailable until the application email outbox migration is applied."
    );
    error.status = 503;
    throw error;
  }
}

async function queueRejectionEmail(userId, applicationId, { subject, body }) {
  const cleanSubject = typeof subject === "string" ? subject.trim() : "";
  const cleanBody = typeof body === "string" ? body.trim() : "";
  if (
    !cleanSubject ||
    cleanSubject.length > 200 ||
    /[\r\n]/.test(cleanSubject) ||
    !cleanBody ||
    cleanBody.length > 12000
  ) {
    const error = new Error("Enter a valid email subject and body.");
    error.status = 400;
    throw error;
  }

  const recruiter = await getRecruiter(userId);
  await assertApplicationEmailOutboxAvailable();
  const idempotencyKey = crypto
    .createHash("sha256")
    .update(`${applicationId}:rejected:v1`)
    .digest("hex");
  const EmailEvent = getApplicationEmailEventModel();

  return sequelize.transaction(async (transaction) => {
    const { application } = await findRejectedApplication(
      userId,
      applicationId,
      transaction
    );
    const recipientEmail = assertRecipientEligible(application);
    const event = await EmailEvent.findOne({
      where: { idempotency_key: idempotencyKey },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const details = getApplicationDetails(application);
    const approvedDraft = details.rejectionEmailDraft;

    if (event) {
      if (event.status === "failed") {
        const error = new Error(
          "This rejection email already failed. Use the retry action instead of sending it again."
        );
        error.status = 409;
        throw error;
      }
      if (
        event.status === "sent" ||
        event.status === "sending" ||
        (event.status === "queued" && approvedDraft?.approved === true)
      ) {
        return eventSummary(event);
      }
      if (event.provider_message_id || event.accepted_at) {
        const error = new Error(
          "The email provider already accepted this rejection email."
        );
        error.status = 409;
        throw error;
      }
      await event.update(
        {
          status: "queued",
          requested_by: recruiter.id,
          recipient_email: recipientEmail,
          retryable: false,
          next_attempt_at: null,
          last_error: null,
        },
        { transaction }
      );
    } else {
      await EmailEvent.create(
        {
          application_id: application.id,
          company_id: recruiter.company_id,
          job_id: application.job_id,
          requested_by: recruiter.id,
          email_type: "rejected",
          status: "queued",
          idempotency_key: idempotencyKey,
          recipient_email: recipientEmail,
          attempt_count: 0,
          retryable: false,
        },
        { transaction }
      );
    }

    const savedEvent = event || await EmailEvent.findOne({
      where: { idempotency_key: idempotencyKey },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const approvedAt = new Date().toISOString();
    const emailNotifications = { ...(details.emailNotifications || {}) };
    emailNotifications.rejected = eventSummary(savedEvent);
    await application.update(
      {
        screening_details: {
          ...details,
          rejectionEmailDraft: {
            approved: true,
            subject: cleanSubject,
            body: cleanBody,
            recipientEmail,
            recruiterId: recruiter.id,
            approvedAt,
          },
          emailNotifications,
        },
      },
      { transaction }
    );

    return eventSummary(savedEvent);
  });
}

async function updateDecisionInTransaction(
  application,
  recruiter,
  decision,
  transaction
) {
  if (!decisionStatuses.has(decision.status)) {
    const error = new Error("Choose a valid application decision.");
    error.status = 400;
    throw error;
  }

  const currentDetails =
    application.screening_details &&
    typeof application.screening_details === "object" &&
    !Array.isArray(application.screening_details)
      ? application.screening_details
      : {};
  const reviewedAt = new Date().toISOString();
  const decisionHistory = Array.isArray(currentDetails.reviewerDecisions)
    ? currentDetails.reviewerDecisions
    : [];
  const reviewerDecisions = [
    ...decisionHistory,
    {
      status: decision.status,
      recruiterId: recruiter.id,
      reviewedAt,
    },
  ];

  let shortlistEntry = null;
  if (decision.status === "shortlisted") {
    [shortlistEntry] = await Shortlist.findOrCreate({
      where: {
        candidate_id: application.candidate_id,
        job_id: application.job_id,
        company_id: recruiter.company_id,
      },
      defaults: {
        candidate_id: application.candidate_id,
        job_id: application.job_id,
        company_id: recruiter.company_id,
        added_by: recruiter.id,
      },
      transaction,
    });
  }

  const emailEvent = await queueDecisionEmail(
    application,
    recruiter,
    decision.status,
    transaction
  );
  const emailNotifications = {
    ...(currentDetails.emailNotifications || {}),
  };
  if (emailEvent) {
    emailNotifications[emailEvent.email_type] = eventSummary(emailEvent);
  }

  const screeningDetails = {
    ...currentDetails,
    reviewerDecisions,
    ...(Object.keys(emailNotifications).length ? { emailNotifications } : {}),
  };
  await application.update(
    {
      status: decision.status,
      screening_details: screeningDetails,
      ...(decision.notes !== undefined
        ? { notes: String(decision.notes).trim() || null }
        : {}),
    },
    { transaction }
  );

  return {
    application,
    shortlistEntry,
    emailEvent: eventSummary(emailEvent),
  };
}

async function getRecruiter(userId) {
  const user = await User.findByPk(userId);
  if (!user || user.role !== "recruiter" || !user.company_id) {
    const error = new Error("Recruiter account must be linked to a company.");
    error.status = 403;
    throw error;
  }
  return user;
}

async function updateApplicationDecisions(userId, decisions) {
  const recruiter = await getRecruiter(userId);
  if (!Array.isArray(decisions) || decisions.length < 1 || decisions.length > 25) {
    const error = new Error("Submit between 1 and 25 application decisions.");
    error.status = 400;
    throw error;
  }
  if (
    decisions.some(
      (decision) =>
        !decision ||
        typeof decision !== "object" ||
        Array.isArray(decision)
    )
  ) {
    const error = new Error("Each application decision must be an object.");
    error.status = 400;
    throw error;
  }

  const applicationIds = decisions.map((decision) => Number(decision.applicationId));
  if (
    applicationIds.some((id) => !Number.isInteger(id) || id < 1) ||
    new Set(applicationIds).size !== applicationIds.length
  ) {
    const error = new Error("Application IDs must be valid and unique.");
    error.status = 400;
    throw error;
  }
  if (decisions.some((decision) => !decisionStatuses.has(decision.status))) {
    const error = new Error("Choose a valid application decision.");
    error.status = 400;
    throw error;
  }
  if (
    decisions.some(
      (decision) =>
        decision.notes !== undefined &&
        (typeof decision.notes !== "string" || decision.notes.length > 5000)
    )
  ) {
    const error = new Error("Notes must be 5000 characters or fewer.");
    error.status = 400;
    throw error;
  }

  return sequelize.transaction(async (transaction) => {
    const applications = await Application.findAll({
      where: {
        id: { [Op.in]: applicationIds },
        company_id: recruiter.company_id,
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
        {
          model: Job,
          as: "job",
          attributes: ["id", "title"],
          required: true,
        },
      ],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (applications.length !== applicationIds.length) {
      const error = new Error("One or more applications were not found for your company.");
      error.status = 404;
      throw error;
    }

    const applicationById = new Map(
      applications.map((application) => [Number(application.id), application])
    );
    const results = [];
    for (const decision of decisions) {
      const application = applicationById.get(Number(decision.applicationId));
      results.push(
        await updateDecisionInTransaction(
          application,
          recruiter,
          decision,
          transaction
        )
      );
    }

    return results;
  });
}

async function approveApplicationForShortlist(userId, jobId, candidateId) {
  const recruiter = await getRecruiter(userId);
  const application = await Application.findOne({
    where: {
      job_id: jobId,
      candidate_id: candidateId,
      company_id: recruiter.company_id,
    },
    attributes: ["id"],
  });

  if (!application) {
    const error = new Error("This candidate has not applied to this job.");
    error.status = 404;
    throw error;
  }

  const [result] = await updateApplicationDecisions(userId, [
    { applicationId: application.id, status: "shortlisted" },
  ]);
  return result;
}

async function retryApplicationEmailEvent(userId, eventId) {
  const recruiter = await getRecruiter(userId);
  const EmailEvent = getApplicationEmailEventModel();
  await assertApplicationEmailOutboxAvailable();

  return sequelize.transaction(async (transaction) => {
    const event = await EmailEvent.findOne({
      where: {
        id: eventId,
        company_id: recruiter.company_id,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!event) {
      const error = new Error("Email event was not found for your company.");
      error.status = 404;
      throw error;
    }
    if (event.status !== "failed") {
      const error = new Error("Only failed email events can be retried.");
      error.status = 409;
      throw error;
    }
    if (event.retryable !== true && event.retryable !== 1) {
      const error = new Error("This email event is not eligible for retry.");
      error.status = 409;
      throw error;
    }
    if (
      Number(event.attempt_count) >=
        automationConfig.MAX_EMAIL_DELIVERY_ATTEMPTS ||
      event.provider_message_id
    ) {
      const error = new Error(
        "This email event has reached its retry limit or was already accepted by the provider."
      );
      error.status = 409;
      throw error;
    }

    const application = await Application.findOne({
      where: {
        id: event.application_id,
        company_id: recruiter.company_id,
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
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!application) {
      return blockEmailEvent(
        event,
        "Application was not found for your company.",
        null,
        transaction
      );
    }
    if (
      application.status !==
      (applicationStatusByEmailType[event.email_type] || "")
    ) {
      return blockEmailEvent(
        event,
        "The application decision no longer matches this email event.",
        application,
        transaction
      );
    }

    const recipient = getNotificationRecipient(application);
    if (!recipient.email || recipient.email !== event.recipient_email) {
      return blockEmailEvent(
        event,
        recipient.reason || "Candidate email changed after recruiter approval.",
        application,
        transaction
      );
    }

    await event.update(
      {
        status: "queued",
        retryable: false,
        next_attempt_at: null,
        last_error: null,
      },
      { transaction }
    );

    const details =
      application.screening_details &&
      typeof application.screening_details === "object" &&
      !Array.isArray(application.screening_details)
        ? application.screening_details
        : {};
    const emailNotifications = { ...(details.emailNotifications || {}) };
    emailNotifications[event.email_type] = eventSummary(event);
    await application.update(
      {
        screening_details: {
          ...details,
          emailNotifications,
        },
      },
      { transaction }
    );

    return eventSummary(event);
  });
}

module.exports = {
  updateApplicationDecisions,
  approveApplicationForShortlist,
  generateRejectionEmailDraft,
  queueRejectionEmail,
  retryApplicationEmailEvent,
  getNotificationRecipient,
};
