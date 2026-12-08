const test = require("node:test");
const assert = require("node:assert/strict");

const sequelize = require("../src/config/database");
const Application = require("../src/models/Application");
const ApplicationEmailEvent = require("../src/models/ApplicationEmailEvent");
const aiToolsService = require("../src/services/aiToolsService");
const emailService = require("../src/services/emailService");
const dispatcher = require("../src/services/applicationEmailDispatcher");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function setAutomationMode(t, mode) {
  const originalMode = process.env.RECRUITMENT_AUTOMATION_MODE;
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.RECRUITMENT_AUTOMATION_MODE = mode;
  process.env.NODE_ENV = "production";
  t.after(() => {
    if (originalMode === undefined) delete process.env.RECRUITMENT_AUTOMATION_MODE;
    else process.env.RECRUITMENT_AUTOMATION_MODE = originalMode;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });
}

function setupDispatcherMocks(t, sendResult) {
  const application = {
    id: 21,
    company_id: 12,
    status: "shortlisted",
    shortlist_email_status: "not_sent",
    screening_details: {
      communicationConsent: {
        recruitmentEmail: { granted: true },
      },
    },
    candidate: {
      email: "candidate@example.com",
      user: {
        email: "candidate@example.com",
        role: "candidate",
      },
    },
    update: async function update(values) {
      Object.assign(this, values);
      return this;
    },
  };
  const event = {
    id: 55,
    application_id: 21,
    company_id: 12,
    requested_by: 7,
    email_type: "shortlisted",
    status: "queued",
    idempotency_key: "stable-key",
    recipient_email: "candidate@example.com",
    attempt_count: 0,
    retryable: false,
    get: () => event,
    update: async function update(values) {
      Object.assign(this, values);
      return this;
    },
  };
  let draftCalls = 0;
  let sendCalls = 0;
  let sentPayload = null;

  replace(sequelize, "transaction", async (callback) =>
    callback({ LOCK: { UPDATE: "UPDATE" } }), t);
  replace(Application, "findByPk", async () => application, t);
  replace(Application, "findOne", async () => application, t);
  replace(ApplicationEmailEvent, "update", async (values, options) => {
    if (!options.where.id) return [0];
    if (event.status !== options.where.status) return [0];
    const updates = { ...values };
    if (Object.prototype.hasOwnProperty.call(values, "attempt_count")) {
      event.attempt_count += 1;
      delete updates.attempt_count;
    }
    Object.assign(event, updates);
    return [1];
  }, t);
  replace(ApplicationEmailEvent, "findAll", async () => [event], t);
  replace(ApplicationEmailEvent, "findByPk", async () => event, t);
  replace(aiToolsService, "generateDecisionEmailDraft", async () => {
    draftCalls += 1;
    return {
      recipientEmail: "candidate@example.com",
      subject: "Next steps",
      body: "Thank you for applying.",
    };
  }, t);
  replace(emailService, "sendRecruiterComposedEmail", async (options) => {
    sendCalls += 1;
    sentPayload = options;
    assert.equal(options.email, "candidate@example.com");
    assert.equal(options.idempotencyKey, "stable-key");
    return typeof sendResult === "function" ? sendResult() : sendResult;
  }, t);

  return {
    application,
    event,
    get draftCalls() { return draftCalls; },
    get sendCalls() { return sendCalls; },
    get sentPayload() { return sentPayload; },
  };
}

test("live dispatcher sends only after mock AI draft and records provider acceptance", async (t) => {
  setAutomationMode(t, "live");
  const state = setupDispatcherMocks(t, {
    accepted: true,
    providerMessageId: "provider-accepted-id",
  });

  const result = await dispatcher.dispatchPendingApplicationEmails();

  assert.equal(result.sent, 1);
  assert.equal(state.draftCalls, 1);
  assert.equal(state.sendCalls, 1);
  assert.equal(state.event.status, "sent");
  assert.equal(state.event.provider_message_id, "provider-accepted-id");
  assert.ok(state.event.accepted_at instanceof Date);
  assert.equal(state.application.shortlist_email_status, "sent");
  assert.equal(
    state.application.screening_details.emailNotifications.shortlisted.status,
    "sent"
  );
});

test("transient provider failure is stored for bounded retry", async (t) => {
  setAutomationMode(t, "live");
  const error = Object.assign(new Error("provider temporarily unavailable"), {
    retryable: true,
  });
  const state = setupDispatcherMocks(t, () => {
    throw error;
  });

  const result = await dispatcher.dispatchPendingApplicationEmails();

  assert.equal(result.failed, 1);
  assert.equal(state.event.status, "failed");
  assert.equal(state.event.retryable, true);
  assert.ok(state.event.next_attempt_at instanceof Date);
  assert.equal(state.event.attempt_count, 1);
  assert.equal(state.application.shortlist_email_status, "failed");
});

test("AI draft failure is recorded and never falls back to a fabricated email", async (t) => {
  setAutomationMode(t, "live");
  const state = setupDispatcherMocks(t, {
    accepted: true,
    providerMessageId: "should-not-be-used",
  });
  replace(aiToolsService, "generateDecisionEmailDraft", async () => {
    throw new Error("OpenAI quota unavailable.");
  }, t);

  const result = await dispatcher.dispatchPendingApplicationEmails();

  assert.equal(result.failed, 1);
  assert.equal(state.sendCalls, 0);
  assert.equal(state.event.status, "failed");
  assert.match(state.event.last_error, /OpenAI quota unavailable/);
});

test("rejection dispatch uses only the recruiter's explicitly approved edited draft", async (t) => {
  setAutomationMode(t, "live");
  const state = setupDispatcherMocks(t, {
    accepted: true,
    providerMessageId: "provider-rejection-id",
  });
  state.application.status = "rejected";
  state.application.screening_details.rejectionEmailDraft = {
    approved: true,
    subject: "Your application update",
    body: "Thank you for taking the time to meet with us.",
    recipientEmail: "candidate@example.com",
    recruiterId: 7,
  };
  state.event.email_type = "rejected";
  replace(aiToolsService, "generateDecisionEmailDraft", async () => {
    throw new Error("An approved rejection draft must not be regenerated.");
  }, t);

  const result = await dispatcher.dispatchPendingApplicationEmails();

  assert.equal(result.sent, 1);
  assert.equal(state.draftCalls, 0);
  assert.equal(state.sendCalls, 1);
  assert.equal(state.sentPayload.subject, "Your application update");
  assert.equal(
    state.sentPayload.body,
    "Thank you for taking the time to meet with us."
  );
  assert.equal(state.event.status, "sent");
});

test("rejection email without recruiter approval is blocked before provider delivery", async (t) => {
  setAutomationMode(t, "live");
  const state = setupDispatcherMocks(t, {
    accepted: true,
    providerMessageId: "must-not-send",
  });
  state.application.status = "rejected";
  state.event.email_type = "rejected";

  const result = await dispatcher.dispatchPendingApplicationEmails();

  assert.equal(result.blocked, 1);
  assert.equal(state.sendCalls, 0);
  assert.equal(state.event.status, "blocked");
  assert.match(state.event.last_error, /approve the rejection email preview/i);
});

test("disabled automation does not query the outbox or call AI and email providers", async (t) => {
  setAutomationMode(t, "disabled");
  let databaseCalls = 0;
  let externalCalls = 0;
  replace(ApplicationEmailEvent, "findAll", async () => {
    databaseCalls += 1;
    return [];
  }, t);
  replace(aiToolsService, "generateDecisionEmailDraft", async () => {
    externalCalls += 1;
  }, t);
  replace(emailService, "sendRecruiterComposedEmail", async () => {
    externalCalls += 1;
  }, t);

  const result = await dispatcher.dispatchPendingApplicationEmails();

  assert.equal(result.skipped, true);
  assert.equal(databaseCalls, 0);
  assert.equal(externalCalls, 0);
});

test("live automation remains disabled under the test runtime", async (t) => {
  setAutomationMode(t, "live");
  process.env.NODE_ENV = "test";
  let databaseCalls = 0;
  replace(ApplicationEmailEvent, "findAll", async () => {
    databaseCalls += 1;
    return [];
  }, t);

  const result = await dispatcher.dispatchPendingApplicationEmails();

  assert.equal(result.skipped, true);
  assert.equal(databaseCalls, 0);
});
