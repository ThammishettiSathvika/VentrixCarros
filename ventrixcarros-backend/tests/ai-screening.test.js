const test = require("node:test");
const assert = require("node:assert/strict");

const Application = require("../src/models/Application");
const Job = require("../src/models/Job");
const User = require("../src/models/User");
const aiProviderService = require("../src/services/aiProviderService");
const resumeService = require("../src/services/resumeService");
const shortlistService = require("../src/services/shortlistService");
const aiService = require("../src/services/aiService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function assessment(overrides = {}) {
  return {
    score: 92,
    matchedSkills: ["Node.js"],
    missingSkills: [],
    matchedQualifications: ["BSc Computer Science"],
    missingQualifications: [],
    experienceMatch: "Relevant backend experience is documented.",
    strengths: ["Documented API project"],
    weaknesses: [],
    summary: "Strong evidence for the stated job requirements.",
    evidenceComplete: true,
    ...overrides,
  };
}

function applicationWithCandidate(overrides = {}) {
  const application = {
    id: 21,
    job_id: 3,
    candidate_id: 9,
    company_id: 12,
    status: "submitted",
    screening_details: null,
    candidate: {
      id: 9,
      name: "Sensitive Candidate Name",
      email: "private@example.com",
      skills: ["JavaScript"],
      experience: "3 years",
      current_role: "Backend Developer",
    },
    update: async (values) => Object.assign(application, values),
    ...overrides,
  };
  return application;
}

function setRecruiterAndJob(t, application) {
  replace(User, "findByPk", async () => ({
    id: 7,
    role: "recruiter",
    company_id: 12,
  }), t);
  replace(Job, "findOne", async () => ({
    id: 3,
    company_id: 12,
    title: "Backend Developer",
    description: "Build reliable services.",
    skills: ["Node.js"],
    experience_required: "3 years",
    qualification: "BSc Computer Science",
    screening_criteria: null,
  }), t);
  replace(Application, "findAll", async () => [application], t);
}

test("screening records an advisory recommendation without changing status or sending email", async (t) => {
  const application = applicationWithCandidate({
    screening_details: {
      resumeProcessing: {
        status: "processed",
        extractedData: {
          email: "private@example.com",
          phone: "555 0100",
          skills: ["Node.js"],
          education: ["BSc Computer Science"],
          projects: ["Built a REST API"],
          experience: ["Backend Developer, 2022–2025"],
        },
      },
    },
  });
  setRecruiterAndJob(t, application);

  let aiInput;
  replace(aiProviderService, "generateJSON", async (_instructions, input) => {
    aiInput = input;
    return { results: [{ candidateRef: 1, ...assessment() }] };
  }, t);
  let shortlistCalls = 0;
  replace(shortlistService, "addToShortlist", async () => {
    shortlistCalls += 1;
  }, t);

  const [result] = await aiService.screenCandidates(7, 3, 9);

  assert.equal(result.decision, "SELECTED");
  assert.equal(result.emailStatus, "awaiting_recruiter_approval");
  assert.equal(result.emailSent, false);
  assert.equal(application.status, "submitted");
  assert.equal(shortlistCalls, 0);
  assert.equal(aiInput.candidates[0].qualifications[0], "BSc Computer Science");
  assert.equal(aiInput.candidates[0].projects[0], "Built a REST API");
  assert.equal(
    JSON.stringify(aiInput).includes("private@example.com"),
    false
  );
  assert.equal(
    JSON.stringify(aiInput).includes("Sensitive Candidate Name"),
    false
  );
});

test("incomplete resume evidence forces recruiter review despite a high score", async (t) => {
  const application = applicationWithCandidate();
  setRecruiterAndJob(t, application);
  replace(aiProviderService, "generateJSON", async () => ({
    results: [{ candidateRef: 1, ...assessment() }],
  }), t);

  const [result] = await aiService.screenCandidates(7, 3, 9);

  assert.equal(result.score, 92);
  assert.equal(result.evidenceComplete, false);
  assert.equal(result.decision, "REVIEW REQUIRED");
  assert.equal(application.status, "submitted");
});

test("manual resume screening redacts direct identifiers before AI and stays advisory", async (t) => {
  const application = applicationWithCandidate();
  setRecruiterAndJob(t, application);
  replace(Application, "findOne", async () => application, t);
  replace(resumeService, "extractResumeText", async () =>
    [
      "Sensitive Candidate Name",
      "private@example.com",
      "Phone: +1 (555) 010-9999",
      "Date of Birth: 01/01/1990",
      "Node.js and backend APIs",
    ].join("\n")
  , t);

  let aiInput;
  replace(aiProviderService, "generateJSON", async (_instructions, input) => {
    aiInput = input;
    return assessment();
  }, t);
  let shortlistCalls = 0;
  replace(shortlistService, "addToShortlist", async () => {
    shortlistCalls += 1;
  }, t);

  const result = await aiService.screenCandidateResume(7, 3, 9, {
    originalname: "candidate.txt",
    mimetype: "text/plain",
    buffer: Buffer.from("resume"),
    size: 6,
  });

  assert.match(aiInput.resumeText, /\[NAME REDACTED\]/);
  assert.match(aiInput.resumeText, /\[EMAIL REDACTED\]/);
  assert.match(aiInput.resumeText, /\[PHONE REDACTED\]/);
  assert.match(aiInput.resumeText, /\[PERSONAL DETAILS REDACTED\]/);
  assert.equal(aiInput.resumeText.includes("private@example.com"), false);
  assert.equal(result.decision, "SELECTED");
  assert.equal(application.status, "submitted");
  assert.equal(shortlistCalls, 0);
});
