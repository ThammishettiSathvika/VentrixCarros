const test = require("node:test");
const assert = require("node:assert/strict");

const emailService = require("../src/services/emailService");
const User = require("../src/models/User");
const Job = require("../src/models/Job");
const Candidate = require("../src/models/Candidate");
const Application = require("../src/models/Application");
const Shortlist = require("../src/models/Shortlist");
const Company = require("../src/models/Company");
const shortlistService = require("../src/services/shortlistService");

function replaceGlobalFetch(value, t) {
  const original = global.fetch;
  global.fetch = value;
  t.after(() => {
    global.fetch = original;
  });
}

test("candidate shortlisted email escapes dynamic HTML values", async (t) => {
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.RESEND_FROM_EMAIL = "support@example.com";

  let requestBody;
  replaceGlobalFetch(async (url, options) => {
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

  replaceGlobalFetch(async () => ({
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

test("repeat shortlisting does not send another email", async (t) => {
  const replace = (target, key, value) => {
    const original = target[key];
    target[key] = value;
    t.after(() => {
      target[key] = original;
    });
  };

  replace(User, "findByPk", async () => ({
    id: 7,
    role: "recruiter",
    company_id: 12,
  }));
  replace(Job, "findOne", async () => ({ id: 3, title: "Engineer", company_id: 12 }));
  replace(Candidate, "findByPk", async () => ({
    id: 9,
    name: "Candidate",
    email: "candidate@example.com",
  }));
  replace(Application, "findOne", async () => ({
    id: 21,
    status: "shortlisted",
    shortlist_email_sent_at: new Date("2026-11-28T12:00:00Z"),
    update: async () => {},
  }));
  replace(Shortlist, "findOrCreate", async () => [
    { id: 33, candidate_id: 9, job_id: 3, company_id: 12 },
    false,
  ]);
  replace(Shortlist, "findOne", async () => ({
    id: 33,
    candidate_id: 9,
    job_id: 3,
    company_id: 12,
  }));
  replace(Company, "findByPk", async () => {
    throw new Error("Company lookup should not be needed after successful notification");
  });

  const result = await shortlistService.addToShortlist(7, 3, 9);

  assert.equal(result.emailSent, false);
  assert.equal(result.alreadyNotified, true);
});

test("concurrent shortlisting requests send only one email", async (t) => {
  const replace = (target, key, value) => {
    const original = target[key];
    target[key] = value;
    t.after(() => {
      target[key] = original;
    });
  };

  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.RESEND_FROM_EMAIL = "support@example.com";
  let emailRequests = 0;
  replaceGlobalFetch(async () => {
    emailRequests += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: "email-once" }),
    };
  }, t);

  const application = {
    id: 21,
    status: "submitted",
    shortlist_email_status: "not_sent",
    shortlist_email_sent_at: null,
    update: async (values) => Object.assign(application, values),
  };
  replace(User, "findByPk", async () => ({
    id: 7,
    role: "recruiter",
    company_id: 12,
  }));
  replace(Job, "findOne", async () => ({
    id: 3,
    title: "Engineer",
    company_id: 12,
  }));
  replace(Candidate, "findByPk", async () => ({
    id: 9,
    name: "Candidate",
    email: "candidate@example.com",
  }));
  replace(Application, "findOne", async () => application);
  replace(Application, "update", async (values) => {
    Object.assign(application, values);
    return [1];
  });
  replace(Application, "findByPk", async () => application);
  replace(Shortlist, "findOrCreate", async () => [
    { id: 33, candidate_id: 9, job_id: 3, company_id: 12 },
    false,
  ]);
  replace(Company, "findByPk", async () => ({ name: "Example Co." }));

  const results = await Promise.all([
    shortlistService.addToShortlist(7, 3, 9),
    shortlistService.addToShortlist(7, 3, 9),
  ]);

  assert.equal(emailRequests, 1);
  assert.equal(application.shortlist_email_status, "sent");
  assert.equal(results[0].emailSent, true);
  assert.equal(results[1].emailSent, true);
});
