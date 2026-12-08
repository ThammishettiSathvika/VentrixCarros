const test = require("node:test");
const assert = require("node:assert/strict");

const User = require("../src/models/User");
const aiProviderService = require("../src/services/aiProviderService");
const aiToolsService = require("../src/services/aiToolsService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

test("job description generation rejects a missing title before calling AI", async (t) => {
  replace(User, "findByPk", async () => ({
    id: 8,
    role: "recruiter",
    company_id: 23,
  }), t);

  let aiCalled = false;
  replace(aiProviderService, "generateJSON", async () => {
    aiCalled = true;
    throw new Error("AI should not be called for invalid input.");
  }, t);

  await assert.rejects(
    aiToolsService.generateJobDescription(8, { jobTitle: " " }),
    (error) => error.status === 400 && /Enter a job title/.test(error.message)
  );
  assert.equal(aiCalled, false);
});

test("job description generation requires a recruiter linked to a company", async (t) => {
  replace(User, "findByPk", async () => ({
    id: 8,
    role: "candidate",
    company_id: null,
  }), t);

  let aiCalled = false;
  replace(aiProviderService, "generateJSON", async () => {
    aiCalled = true;
    throw new Error("AI should not be called for an unauthorized user.");
  }, t);

  await assert.rejects(
    aiToolsService.generateJobDescription(8, {
      jobTitle: "Full Stack Developer",
    }),
    (error) =>
      error.status === 403 &&
      /Recruiter account must be linked to a company/.test(error.message)
  );
  assert.equal(aiCalled, false);
});
