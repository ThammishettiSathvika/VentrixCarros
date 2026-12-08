const test = require("node:test");
const assert = require("node:assert/strict");

const Application = require("../src/models/Application");
const Candidate = require("../src/models/Candidate");
const Job = require("../src/models/Job");
const User = require("../src/models/User");
const aiProviderService = require("../src/services/aiProviderService");
const applicationService = require("../src/services/applicationService");
const resumeService = require("../src/services/resumeService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function setEnvironment(name, value, t) {
  const original = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (original === undefined) delete process.env[name];
    else process.env[name] = original;
  });
}

function textResume(contents = "Candidate skills and employment history.") {
  const buffer = Buffer.from(contents, "utf8");
  return {
    originalname: "candidate.txt",
    mimetype: "text/plain",
    size: buffer.length,
    buffer,
  };
}

test("resume intake rejects a file whose content does not match its extension", () => {
  const resume = textResume();
  resume.originalname = "candidate.pdf";
  resume.mimetype = "application/pdf";
  resume.buffer = Buffer.from("Not a PDF file");

  assert.throws(
    () => resumeService.validateResumeFile(resume),
    (error) => error.status === 400 && /does not match/.test(error.message)
  );
});

test("safe mode flags resume for review without calling OpenAI", async (t) => {
  setEnvironment("RECRUITMENT_AUTOMATION_MODE", "test", t);
  let aiCalls = 0;
  replace(aiProviderService, "generateJSON", async () => {
    aiCalls += 1;
    throw new Error("OpenAI must not be called in safe test mode.");
  }, t);

  const result = await resumeService.processResumeFile(
    textResume("Full Stack Developer with JavaScript and Node.js experience."),
    "candidate@example.com"
  );

  assert.equal(result.status, "manual_review");
  assert.match(result.reviewReasons[0], /disabled/);
  assert.equal(aiCalls, 0);
});

test("resume extraction validates email and flags an account mismatch", async (t) => {
  setEnvironment("RECRUITMENT_AUTOMATION_MODE", "test", t);
  let aiInput;
  const result = await resumeService.processResumeFile(
    textResume("Full Stack Developer with JavaScript and Node.js experience."),
    "account@example.com",
    {
      generateJSON: async (_instructions, input, schemaName) => {
        assert.equal(schemaName, "candidate_resume_extraction");
        aiInput = input;
        return {
          candidateName: "Candidate Name",
          email: "Resume@Example.com",
          phone: "+1 555 0100",
          education: ["BSc Computer Science"],
          skills: ["JavaScript", "Node.js"],
          projects: ["Built an application API"],
          experience: ["Software developer, 2022–2025"],
        };
      },
    }
  );

  assert.match(aiInput.resumeText, /Full Stack Developer/);
  assert.equal(result.status, "manual_review");
  assert.equal(result.extractedData.email, "resume@example.com");
  assert.ok(result.reviewReasons.some((reason) => /does not match/.test(reason)));
  assert.deepEqual(result.extractedData.skills, ["JavaScript", "Node.js"]);
});

test("candidate application stores resume extraction and explicit email consent", async (t) => {
  const application = {
    id: 21,
    update: async (values) => Object.assign(application, values),
  };
  replace(User, "findByPk", async () => ({
    id: 4,
    role: "candidate",
    email: "candidate@example.com",
  }), t);
  replace(Candidate, "findOne", async () => ({ id: 9, user_id: 4 }), t);
  replace(Job, "findByPk", async () => ({
    id: 3,
    company_id: 12,
    status: "active",
  }), t);
  replace(Application, "findOne", async () => null, t);
  replace(Application, "create", async (values) => {
    Object.assign(application, values);
    return application;
  }, t);
  replace(resumeService, "processResumeFile", async () => ({
    status: "processed",
    extractedData: { email: "candidate@example.com", skills: ["JavaScript"] },
    reviewReasons: [],
  }), t);

  const result = await applicationService.applyToJob(4, 3, {
    resumeFile: textResume(),
    communicationConsent: "true",
  });

  assert.equal(result.job_id, 3);
  assert.equal(result.candidate_id, 9);
  assert.equal(result.company_id, 12);
  assert.equal(result.screening_details.resumeProcessing.status, "processed");
  assert.equal(
    result.screening_details.communicationConsent.recruitmentEmail.granted,
    true
  );
});

test("application without a resume is retained for manual review and has no email consent", async (t) => {
  const application = { id: 22 };
  replace(User, "findByPk", async () => ({
    id: 4,
    role: "candidate",
    email: "candidate@example.com",
  }), t);
  replace(Candidate, "findOne", async () => ({ id: 9, user_id: 4 }), t);
  replace(Job, "findByPk", async () => ({
    id: 3,
    company_id: 12,
    status: "active",
  }), t);
  replace(Application, "findOne", async () => null, t);
  replace(Application, "create", async (values) => {
    Object.assign(application, values);
    return application;
  }, t);

  const result = await applicationService.applyToJob(4, 3);

  assert.equal(result.screening_details.resumeProcessing.status, "manual_review");
  assert.equal(
    result.screening_details.communicationConsent.recruitmentEmail.granted,
    false
  );
});

test("duplicate applications do not trigger another resume processing run", async (t) => {
  replace(User, "findByPk", async () => ({
    id: 4,
    role: "candidate",
    email: "candidate@example.com",
  }), t);
  replace(Candidate, "findOne", async () => ({ id: 9, user_id: 4 }), t);
  replace(Job, "findByPk", async () => ({
    id: 3,
    company_id: 12,
    status: "active",
  }), t);
  replace(Application, "findOne", async () => ({ id: 21 }), t);
  let processingCalls = 0;
  replace(resumeService, "processResumeFile", async () => {
    processingCalls += 1;
  }, t);

  await assert.rejects(
    applicationService.applyToJob(4, 3, { resumeFile: textResume() }),
    (error) => error.status === 409
  );
  assert.equal(processingCalls, 0);
});
