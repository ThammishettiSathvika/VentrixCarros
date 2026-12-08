const test = require("node:test");
const assert = require("node:assert/strict");

const emailService = require("../src/services/emailService");
const User = require("../src/models/User");
const shortlistService = require("../src/services/shortlistService");
const applicationWorkflowService = require("../src/services/applicationWorkflowService");
const sequelize = require("../src/config/database");
const Application = require("../src/models/Application");
const ApplicationEmailEvent = require("../src/models/ApplicationEmailEvent");
const Shortlist = require("../src/models/Shortlist");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

test("candidate shortlisted email escapes dynamic HTML values", async (t) => {
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.RESEND_FROM_EMAIL = "support@example.com";

  let requestBody;
  replace(global, "fetch", async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: "email-test" }),
    };
  }, t);

  await emailService.sendCandidateShortlistedEmail({
    candidateName: "A&B <Candidate>",
    candidateEmail: "candidate@example.com",
    companyName: "Example & Co.",
    jobTitle: 'Engineer <"Senior">',
  });

  assert.equal(
    requestBody.subject,
    "Congratulations! You Have Been Shortlisted – Example & Co."
  );
  assert.match(requestBody.text, /A&B <Candidate>/);
  assert.match(requestBody.html, /A&amp;B &lt;Candidate&gt;/);
  assert.match(requestBody.html, /Example &amp; Co\./);
  assert.match(requestBody.html, /Engineer &lt;&quot;Senior&quot;&gt;/);
});

test("candidate shortlisted email reports Resend delivery failure", async (t) => {
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.RESEND_FROM_EMAIL = "support@example.com";

  replace(global, "fetch", async () => ({
    ok: false,
    status: 422,
    json: async () => ({ message: "recipient rejected" }),
  }), t);

  await assert.rejects(
    emailService.sendCandidateShortlistedEmail({
      candidateName: "Candidate",
      candidateEmail: "candidate@example.com",
      companyName: "Example Co.",
      jobTitle: "Engineer",
    }),
    /recipient rejected/
  );
});

test("recruiter composed email uses provider idempotency and reports acceptance", async (t) => {
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.RESEND_FROM_EMAIL = "support@example.com";
  let requestOptions;
  replace(global, "fetch", async (url, options) => {
    requestOptions = { url, options };
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: "provider-id" }),
    };
  }, t);

  const result = await emailService.sendRecruiterComposedEmail({
    email: "candidate@example.com",
    subject: "Next steps",
    body: "Hello <Candidate>",
    idempotencyKey: "stable-key",
  });

  assert.equal(requestOptions.url, "https://api.resend.com/emails");
  assert.equal(requestOptions.options.headers["Idempotency-Key"], "stable-key");
  assert.equal(JSON.parse(requestOptions.options.body).html, "<div>Hello &lt;Candidate&gt;</div>");
  assert.deepEqual(result, {
    accepted: true,
    providerMessageId: "provider-id",
  });
});

test("recruiter approval queues one idempotent email without sending it inline", async (t) => {
  const state = setupWorkflowMocks(t, true);
  let fetchCalls = 0;
  replace(global, "fetch", async () => {
    fetchCalls += 1;
    throw new Error("Automated email must not be sent in the approval request.");
  }, t);

  const first = await shortlistService.addToShortlist(7, 3, 9);
  const second = await shortlistService.addToShortlist(7, 3, 9);

  assert.equal(fetchCalls, 0);
  assert.equal(state.events.size, 1);
  assert.equal(state.application.status, "shortlisted");
  assert.equal(state.application.screening_details.reviewerDecisions.length, 2);
  assert.equal(state.emailEvent.status, "queued");
  assert.equal(state.emailEvent.recipient_email, "candidate@example.com");
  assert.equal(first.emailStatus, "queued");
  assert.equal(second.emailStatus, "queued");
});

test("rejection approval records the recruiter decision without queueing email", async (t) => {
  const state = setupWorkflowMocks(t, false);
  const [result] = await applicationWorkflowService.updateApplicationDecisions(7, [
    { applicationId: 21, status: "rejected" },
  ]);

  assert.equal(result.application.status, "rejected");
  assert.equal(result.application.screening_details.reviewerDecisions[0].recruiterId, 7);
  assert.equal(result.emailEvent, null);
  assert.equal(state.events.size, 0);
});

test("manual retry requeues a failed email only for the owning company", async (t) => {
  const state = setupWorkflowMocks(t, true);
  await shortlistService.addToShortlist(7, 3, 9);
  state.emailEvent.status = "failed";
  state.emailEvent.attempt_count = 1;
  state.emailEvent.retryable = true;
  state.emailEvent.last_error = "Temporary provider failure";

  replace(ApplicationEmailEvent, "findOne", async (options) => {
    assert.deepEqual(options.where, { id: 55, company_id: 12 });
    return state.emailEvent;
  }, t);
  const queued = await applicationWorkflowService.retryApplicationEmailEvent(7, 55);

  assert.equal(queued.status, "queued");
  assert.equal(state.emailEvent.attempt_count, 1);
  assert.equal(state.emailEvent.last_error, null);
});

test("manual retry rejects failed events marked non-retryable", async (t) => {
  const state = setupWorkflowMocks(t, true);
  await shortlistService.addToShortlist(7, 3, 9);
  state.emailEvent.status = "failed";
  state.emailEvent.attempt_count = 1;
  state.emailEvent.retryable = false;

  replace(ApplicationEmailEvent, "findOne", async () => state.emailEvent, t);
  await assert.rejects(
    applicationWorkflowService.retryApplicationEmailEvent(7, 55),
    (error) => error.status === 409 && /not eligible for retry/i.test(error.message)
  );
  assert.equal(state.emailEvent.status, "failed");
});

function setupWorkflowMocks(t, consent) {
  const application = {
    id: 21,
    job_id: 3,
    candidate_id: 9,
    company_id: 12,
    status: "submitted",
    screening_details: {
      communicationConsent: {
        recruitmentEmail: { granted: consent },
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
  const emailEvent = {
    id: 55,
    application_id: 21,
    company_id: 12,
    job_id: 3,
    requested_by: 7,
    email_type: "shortlisted",
    status: "queued",
    recipient_email: "candidate@example.com",
    provider_message_id: null,
    last_error: null,
    get: () => emailEvent,
    update: async function update(values) {
      Object.assign(this, values);
      return this;
    },
  };
  const recruiter = { id: 7, role: "recruiter", company_id: 12 };

  replace(User, "findByPk", async () => recruiter, t);
  replace(Application, "findAll", async () => [application], t);
  replace(Application, "findOne", async () => application, t);
  replace(Shortlist, "findOrCreate", async () => [
    { id: 33, candidate_id: 9, job_id: 3, company_id: 12 },
    true,
  ], t);
  replace(ApplicationEmailEvent, "findOrCreate", async ({ defaults }) => {
    const key = defaults.idempotency_key;
    if (events.has(key)) return [events.get(key), false];
    Object.assign(emailEvent, defaults);
    events.set(key, emailEvent);
    return [emailEvent, true];
  }, t);
  replace(sequelize, "transaction", async (callback) =>
    callback({ LOCK: { UPDATE: "UPDATE" } }), t);
  replace(sequelize, "query", async () => [{ table_count: 1 }], t);

  return { application, emailEvent, events };
}
