const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeScreeningCriteria,
  decideScreeningOutcome,
} = require("../src/services/screeningCriteria");

const assessment = (overrides = {}) => ({
  score: 60,
  matchedSkills: ["JavaScript"],
  matchedQualifications: [],
  evidenceComplete: true,
  ...overrides,
});

test("scores between configured thresholds require recruiter review", () => {
  const criteria = normalizeScreeningCriteria({
    selectThreshold: 82,
    rejectThreshold: 38,
  });

  assert.equal(
    decideScreeningOutcome(assessment(), criteria).decision,
    "REVIEW REQUIRED"
  );
});

test("incomplete evidence is never automatically rejected", () => {
  const criteria = normalizeScreeningCriteria({
    selectThreshold: 82,
    rejectThreshold: 38,
    mandatorySkills: ["JavaScript"],
  });

  const outcome = decideScreeningOutcome(
    assessment({ score: 10, evidenceComplete: false, matchedSkills: [] }),
    criteria
  );

  assert.equal(outcome.decision, "REVIEW REQUIRED");
});

test("complete evidence missing an explicit mandatory skill is rejected", () => {
  const criteria = normalizeScreeningCriteria({
    selectThreshold: 82,
    rejectThreshold: 38,
    mandatorySkills: ["JavaScript"],
  });

  const outcome = decideScreeningOutcome(
    assessment({ score: 92, matchedSkills: [] }),
    criteria
  );

  assert.equal(outcome.decision, "REJECTED");
  assert.deepEqual(outcome.missingMandatoryRequirements, ["JavaScript"]);
});

test("invalid per-job threshold ordering is rejected", () => {
  assert.throws(
    () =>
      normalizeScreeningCriteria({
        selectThreshold: 40,
        rejectThreshold: 40,
      }),
    /must be lower/
  );
});
