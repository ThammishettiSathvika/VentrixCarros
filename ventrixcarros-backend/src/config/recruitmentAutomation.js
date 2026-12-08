const allowedModes = new Set(["disabled", "test", "live"]);
const MAX_EMAIL_DELIVERY_ATTEMPTS = 3;

function getRecruitmentAutomationMode() {
  const mode = process.env.RECRUITMENT_AUTOMATION_MODE || "disabled";

  if (!allowedModes.has(mode)) {
    const error = new Error(
      "RECRUITMENT_AUTOMATION_MODE must be disabled, test, or live."
    );
    error.status = 500;
    throw error;
  }

  return mode;
}

function isLiveRecruitmentAutomationEnabled() {
  return (
    getRecruitmentAutomationMode() === "live" &&
    process.env.NODE_ENV !== "test"
  );
}

module.exports = {
  MAX_EMAIL_DELIVERY_ATTEMPTS,
  getRecruitmentAutomationMode,
  isLiveRecruitmentAutomationEnabled,
};
