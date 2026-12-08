const test = require("node:test");
const assert = require("node:assert/strict");

const User = require("../src/models/User");
const Job = require("../src/models/Job");
const Application = require("../src/models/Application");
const aiProviderService = require("../src/services/aiProviderService");
const aiService = require("../src/services/aiService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

test("job screening batches eligible applications and coalesces duplicate requests", async (t) => {
  const applications = Array.from({ length: 21 }, (_, index) => ({
    id: index + 1,
    ai_score: null,
    screening_details: {
      resumeProcessing: { status: "processed" },
    },
    candidate_id: index + 101,
    candidate: {
      id: index + 101,
      name: `Candidate ${index + 1}`,
      skills: ["JavaScript"],
      experience: "Three years",
      current_role: "Developer",
    },
    update: async function update(values) {
      Object.assign(this, values);
      this.updateCount = (this.updateCount || 0) + 1;
      return this;
    },
  }));
  let aiCalls = 0;
  let applicationQueries = 0;
  replace(User, "findByPk", async () => ({
    id: 7,
    role: "recruiter",
    company_id: 12,
  }), t);
  replace(Job, "findOne", async () => ({
    id: 42,
    company_id: 12,
    title: "Engineer",
    description: "Build software",
    skills: ["JavaScript"],
    screening_criteria: { selectThreshold: 80, rejectThreshold: 50 },
  }), t);
  replace(Application, "findAll", async () => {
    applicationQueries += 1;
    return applications;
  }, t);
  replace(aiProviderService, "generateJSON", async (_instructions, input) => {
    aiCalls += 1;
    return {
      results: input.candidates.map((candidate) => ({
        candidateRef: candidate.candidateRef,
        score: 70,
        matchedSkills: ["JavaScript"],
        missingSkills: [],
        matchedQualifications: [],
        missingQualifications: [],
        experienceMatch: "Relevant experience",
        strengths: ["Relevant skills"],
        weaknesses: [],
        summary: "Evidence supports further review.",
        evidenceComplete: true,
      })),
    };
  }, t);

  const [first, duplicate] = await Promise.all([
    aiService.screenCandidates(7, 42),
    aiService.screenCandidates(7, 42),
  ]);

  assert.equal(applicationQueries, 1);
  assert.equal(aiCalls, 2);
  assert.equal(first.length, applications.length);
  assert.deepEqual(duplicate, first);
  assert.ok(applications.every((application) => application.updateCount === 1));
  assert.ok(first.every((result) => result.decision === "REVIEW REQUIRED"));
});

test("in-flight screening results are not shared with a different recruiter", async (t) => {
  const application = {
    id: 1,
    ai_score: null,
    screening_details: { resumeProcessing: { status: "processed" } },
    candidate_id: 101,
    candidate: {
      id: 101,
      name: "Candidate",
      skills: ["JavaScript"],
      experience: "Three years",
      current_role: "Developer",
    },
    update: async function update(values) {
      Object.assign(this, values);
      return this;
    },
  };
  let aiCalls = 0;
  replace(User, "findByPk", async (userId) => ({
    id: userId,
    role: "recruiter",
    company_id: userId === 7 ? 12 : 99,
  }), t);
  replace(Job, "findOne", async ({ where }) => (
    where.company_id === 12
      ? {
          id: 43,
          company_id: 12,
          title: "Engineer",
          skills: ["JavaScript"],
          screening_criteria: { selectThreshold: 80, rejectThreshold: 50 },
        }
      : null
  ), t);
  replace(Application, "findAll", async () => [application], t);
  replace(aiProviderService, "generateJSON", async (_instructions, input) => {
    aiCalls += 1;
    return {
      results: input.candidates.map((candidate) => ({
        candidateRef: candidate.candidateRef,
        score: 70,
        matchedSkills: ["JavaScript"],
        missingSkills: [],
        matchedQualifications: [],
        missingQualifications: [],
        experienceMatch: "Relevant experience",
        strengths: ["Relevant skills"],
        weaknesses: [],
        summary: "Evidence supports further review.",
        evidenceComplete: true,
      })),
    };
  }, t);

  const [authorizedResult, otherCompanyResult] = await Promise.allSettled([
    aiService.screenCandidates(7, 43),
    aiService.screenCandidates(8, 43),
  ]);

  assert.equal(authorizedResult.status, "fulfilled");
  assert.equal(otherCompanyResult.status, "rejected");
  assert.equal(otherCompanyResult.reason.status, 404);
  assert.equal(aiCalls, 1);
});
