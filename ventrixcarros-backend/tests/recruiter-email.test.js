const test = require("node:test");
const assert = require("node:assert/strict");

const aiProviderService = require("../src/services/aiProviderService");
const User = require("../src/models/User");
const Application = require("../src/models/Application");
const emailService = require("../src/services/emailService");
const aiToolsService = require("../src/services/aiToolsService");
const interviewService = require("../src/services/interviewService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function setRecruiter(t, companyId = 12) {
  replace(User, "findByPk", async () => ({
    id: 7,
    role: "recruiter",
    company_id: companyId,
  }), t);
}

test("email draft uses company-owned candidate and job context", async (t) => {
  setRecruiter(t);
  let applicationQuery;
  replace(Application, "findOne", async (query) => {
    applicationQuery = query;
    return {
      id: 21,
      candidate: { id: 9, name: "Riya Candidate", email: "riya@example.com" },
      job: { id: 3, title: "Software Developer" },
    };
  }, t);
  replace(aiProviderService, "generateJSON", async (_instructions, input, name) => {
    assert.equal(name, "recruiter_email_draft");
    assert.deepEqual(input.candidate, {
      name: "Riya Candidate",
      jobTitle: "Software Developer",
    });
    return { subject: "Interview update", body: "Hello Riya." };
  }, t);

  const draft = await aiToolsService.generateEmailDraft(7, {
    prompt: "Inform the candidate about next steps.",
    applicationId: 21,
  });

  assert.deepEqual(applicationQuery.where, { id: 21, company_id: 12 });
  assert.equal(draft.recipientEmail, "riya@example.com");
  assert.equal(draft.applicationId, 21);
  assert.equal(draft.subject, "Interview update");
});

test("email draft reports OpenAI quota failures clearly", async (t) => {
  setRecruiter(t);
  replace(aiProviderService, "generateJSON", async () => {
    const error = new Error("quota unavailable");
    error.status = 429;
    error.code = "insufficient_quota";
    throw error;
  }, t);

  await assert.rejects(
    aiToolsService.generateEmailDraft(7, { prompt: "Write a follow-up." }),
    (error) =>
      error.status === 503 &&
      /out of quota or credits/i.test(error.message)
  );
});

test("email sending requires a selected candidate's registered address", async (t) => {
  setRecruiter(t);
  replace(Application, "findOne", async () => ({
    candidate: { email: "riya@example.com" },
  }), t);

  let fetchCalls = 0;
  const originalFetch = global.fetch;
  global.fetch = async () => {
    fetchCalls += 1;
    return { ok: true, status: 200, json: async () => ({ id: "email-id" }) };
  };
  const originalKey = process.env.RESEND_API_KEY;
  const originalFrom = process.env.RESEND_FROM_EMAIL;
  process.env.RESEND_API_KEY = "test-key";
  process.env.RESEND_FROM_EMAIL = "recruiting@example.com";
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;
    if (originalFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = originalFrom;
  });

  await assert.rejects(
    interviewService.sendRecruiterEmail(7, {
      applicationId: 21,
      email: "other@example.com",
      subject: "Next steps",
      body: "Hello.",
    }),
    (error) => error.status === 400
  );
  assert.equal(fetchCalls, 0);
});

test("composed email is sent through the existing provider with escaped HTML", async (t) => {
  setRecruiter(t);
  replace(Application, "findOne", async () => ({
    candidate: { email: "riya@example.com" },
  }), t);

  const originalFetch = global.fetch;
  const originalKey = process.env.RESEND_API_KEY;
  const originalFrom = process.env.RESEND_FROM_EMAIL;
  let request;
  global.fetch = async (url, options) => {
    request = { url, options, body: JSON.parse(options.body) };
    return { ok: true, status: 200, json: async () => ({ id: "email-id" }) };
  };
  process.env.RESEND_API_KEY = "test-key";
  process.env.RESEND_FROM_EMAIL = "recruiting@example.com";
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;
    if (originalFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = originalFrom;
  });

  await interviewService.sendRecruiterEmail(7, {
    applicationId: 21,
    email: "riya@example.com",
    subject: "Your next step",
    body: "Hello <Riya>.\nThank you.",
  });

  assert.equal(request.url, "https://api.resend.com/emails");
  assert.equal(request.body.to[0], "riya@example.com");
  assert.equal(request.body.subject, "Your next step");
  assert.match(request.body.html, /&lt;Riya&gt;/);
  assert.match(request.body.html, /<br>/);
});

test("provider delivery errors are surfaced as a useful service error", async (t) => {
  setRecruiter(t);
  replace(Application, "findOne", async () => ({
    candidate: { email: "riya@example.com" },
  }), t);
  const originalFetch = global.fetch;
  const originalKey = process.env.RESEND_API_KEY;
  const originalFrom = process.env.RESEND_FROM_EMAIL;
  global.fetch = async () => ({
    ok: false,
    status: 503,
    json: async () => ({ message: "provider unavailable" }),
  });
  process.env.RESEND_API_KEY = "test-key";
  process.env.RESEND_FROM_EMAIL = "recruiting@example.com";
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;
    if (originalFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = originalFrom;
  });

  await assert.rejects(
    interviewService.sendRecruiterEmail(7, {
      applicationId: 21,
      email: "riya@example.com",
      subject: "Your next step",
      body: "Hello Riya.",
    }),
    (error) =>
      error.status === 502 &&
      /Email delivery failed/.test(error.message)
  );
});
