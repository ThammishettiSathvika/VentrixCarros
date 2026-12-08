const test = require("node:test");
const assert = require("node:assert/strict");

const User = require("../src/models/User");
const Application = require("../src/models/Application");
const ApplicationEmailEvent = require("../src/models/ApplicationEmailEvent");
const sequelize = require("../src/config/database");
const aiToolsService = require("../src/services/aiToolsService");
const applicationWorkflowService = require("../src/services/applicationWorkflowService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function setupMocks(t, overrides = {}) {
  const application = {
    id: 21,
    job_id: 3,
    company_id: 12,
    status: "rejected",
    screening_details: {
      communicationConsent: {
        recruitmentEmail: { granted: true },
      },
    },
    candidate: {
      id: 9,
      email: "candidate@example.com",
      user: {
        id: 15,
        email: "candidate@example.com",
        role: "candidate",
      },
    },
    job: { id: 3, title: "Engineer" },
    update: async function update(values) {
      Object.assign(this, values);
      return this;
    },
  };
  const events = new Map();
  let createdEvents = 0;

  replace(User, "findByPk", async () => ({
    id: 7,
    role: "recruiter",
    company_id: 12,
  }), t);
  replace(Application, "findOne", async (options) => {
    if (overrides.applicationMissing) return null;
    assert.equal(options.where.company_id, 12);
    return application;
  }, t);
  replace(sequelize, "query", async () => [
    { table_count: overrides.outboxAvailable === false ? 0 : 1 },
  ], t);
  replace(sequelize, "transaction", async (callback) =>
    callback({ LOCK: { UPDATE: "UPDATE" } }), t);
  replace(ApplicationEmailEvent, "findOne", async ({ where }) =>
    events.get(where.idempotency_key) || null, t);
  replace(ApplicationEmailEvent, "create", async (values) => {
    createdEvents += 1;
    const event = {
      id: 55,
      ...values,
      delivery_status: "pending",
      get: () => event,
      update: async function update(updates) {
        Object.assign(this, updates);
        return this;
      },
    };
    events.set(values.idempotency_key, event);
    return event;
  }, t);
  replace(aiToolsService, "generateDecisionEmailDraft", async () => ({
    subject: "Application update",
    body: "Thank you for your interest.",
    recipientEmail: "candidate@example.com",
  }), t);

  return {
    application,
    events,
    get createdEvents() {
      return createdEvents;
    },
  };
}

test("rejection draft requires a recruiter-approved rejection and eligible consented email", async (t) => {
  const state = setupMocks(t);
  const draft = await applicationWorkflowService.generateRejectionEmailDraft(7, 21);

  assert.equal(draft.applicationId, 21);
  assert.equal(draft.recipientEmail, "candidate@example.com");
  assert.equal(draft.subject, "Application update");

  state.application.screening_details.communicationConsent.recruitmentEmail.granted = false;
  await assert.rejects(
    applicationWorkflowService.generateRejectionEmailDraft(7, 21),
    (error) => error.status === 409 && /consented/i.test(error.message)
  );
});

test("approved edited rejection email is queued once with a stable idempotency key", async (t) => {
  const state = setupMocks(t);
  const approvedEmail = {
    subject: "Updated application status",
    body: "Hello Candidate,\n\nThank you for speaking with us.",
  };

  const first = await applicationWorkflowService.queueRejectionEmail(
    7,
    21,
    approvedEmail
  );
  const second = await applicationWorkflowService.queueRejectionEmail(
    7,
    21,
    { subject: "Different subject", body: "Different body" }
  );

  assert.equal(first.status, "queued");
  assert.equal(second.status, "queued");
  assert.equal(state.createdEvents, 1);
  assert.equal(state.events.size, 1);
  assert.equal(state.application.screening_details.rejectionEmailDraft.approved, true);
  assert.equal(
    state.application.screening_details.rejectionEmailDraft.subject,
    approvedEmail.subject
  );
  assert.equal(
    state.application.screening_details.rejectionEmailDraft.body,
    approvedEmail.body
  );
});

test("rejection email cannot cross company boundaries", async (t) => {
  setupMocks(t, { applicationMissing: true });
  await assert.rejects(
    applicationWorkflowService.generateRejectionEmailDraft(7, 21),
    (error) => error.status === 404
  );
});

test("rejection email queueing is blocked when the outbox migration is absent", async (t) => {
  const noOutbox = setupMocks(t, { outboxAvailable: false });
  await assert.rejects(
    applicationWorkflowService.queueRejectionEmail(7, 21, {
      subject: "Application update",
      body: "Thank you for your interest.",
    }),
    (error) => error.status === 503 && /migration/i.test(error.message)
  );
  assert.equal(noOutbox.createdEvents, 0);
});
