function toList(value) {
  if (Array.isArray(value)) {
    return value
      .filter((item) => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  if (typeof value === "string") {
    return value
      .split(/[,\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  return [];
}

function configuredThreshold(value, envName, fallback) {
  const configured = value ?? process.env[envName];
  if (configured === undefined || configured === "") return fallback;

  const threshold = Number(configured);
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 100) {
    const error = new Error(`${envName} must be a whole number from 0 to 100.`);
    error.status = 500;
    throw error;
  }

  return threshold;
}

function normalizeScreeningCriteria(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    const error = new Error("Screening criteria must be an object.");
    error.status = 400;
    throw error;
  }

  const criteria = {
    selectThreshold: configuredThreshold(
      value.selectThreshold,
      "AI_SCREENING_SELECT_THRESHOLD",
      75
    ),
    rejectThreshold: configuredThreshold(
      value.rejectThreshold,
      "AI_SCREENING_REJECT_THRESHOLD",
      40
    ),
    mandatorySkills: toList(value.mandatorySkills),
    mandatoryQualifications: toList(value.mandatoryQualifications),
  };

  if (criteria.rejectThreshold >= criteria.selectThreshold) {
    const error = new Error(
      "The reject threshold must be lower than the select threshold."
    );
    error.status = 400;
    throw error;
  }

  if (criteria.mandatorySkills.length > 30 ||
      criteria.mandatoryQualifications.length > 30) {
    const error = new Error(
      "Screening criteria can contain at most 30 mandatory skills and qualifications each."
    );
    error.status = 400;
    throw error;
  }

  return criteria;
}

function decideScreeningOutcome(assessment, criteria) {
  if (
    !Number.isInteger(assessment.score) ||
    assessment.score < 0 ||
    assessment.score > 100 ||
    typeof assessment.evidenceComplete !== "boolean"
  ) {
    const error = new Error("AI screening returned an invalid assessment.");
    error.status = 502;
    throw error;
  }

  const normalized = (items) =>
    new Set(items.map((item) => item.trim().toLocaleLowerCase()));
  const matchedSkills = normalized(assessment.matchedSkills || []);
  const matchedQualifications = normalized(
    assessment.matchedQualifications || []
  );
  const missingMandatorySkills = criteria.mandatorySkills.filter(
    (skill) => !matchedSkills.has(skill.toLocaleLowerCase())
  );
  const missingMandatoryQualifications =
    criteria.mandatoryQualifications.filter(
      (qualification) =>
        !matchedQualifications.has(qualification.toLocaleLowerCase())
    );
  const missingMandatoryRequirements = [
    ...missingMandatorySkills,
    ...missingMandatoryQualifications,
  ];

  let decision;
  let decisionReason;

  if (!assessment.evidenceComplete) {
    decision = "REVIEW REQUIRED";
    decisionReason =
      "The available resume/profile evidence is incomplete for a reliable decision. Recruiter review is required.";
  } else if (missingMandatoryRequirements.length) {
    decision = "REJECTED";
    decisionReason =
      "The assessment did not find evidence for these mandatory job requirements: " +
      missingMandatoryRequirements.join(", ") +
      ".";
  } else if (assessment.score >= criteria.selectThreshold) {
    decision = "SELECTED";
    decisionReason =
      `The score of ${assessment.score}/100 meets the job's selection threshold of ${criteria.selectThreshold}.`;
  } else if (assessment.score <= criteria.rejectThreshold) {
    decision = "REJECTED";
    decisionReason =
      `The score of ${assessment.score}/100 is at or below the job's rejection threshold of ${criteria.rejectThreshold}, based on complete evidence.`;
  } else {
    decision = "REVIEW REQUIRED";
    decisionReason =
      `The score of ${assessment.score}/100 is between the rejection threshold of ${criteria.rejectThreshold} and selection threshold of ${criteria.selectThreshold}. Recruiter review is required.`;
  }

  return {
    decision,
    decisionReason,
    missingMandatoryRequirements,
  };
}

module.exports = {
  normalizeScreeningCriteria,
  decideScreeningOutcome,
};
