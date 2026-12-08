const test = require("node:test");
const assert = require("node:assert/strict");

const User = require("../src/models/User");
const Job = require("../src/models/Job");
const ApplicationEmailEvent = require("../src/models/ApplicationEmailEvent");
const sequelize = require("../src/config/database");
const dashboardService = require("../src/services/dashboardService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function setupDashboardMocks(t) {
  let summaryQuery;
  let emailEventQueryCount = 0;

  replace(User, "findByPk", async () => ({
    id: 7,
    role: "recruiter",
    company_id: 12,
  }), t);
  replace(sequelize, "query", async (sql, options) => {
    summaryQuery = { sql, options };
    return [{
      total_applications: "5",
      ai_screened: "2",
      awaiting_review: "2",
      shortlisted: "1",
      rejected: "1",
      selected: "1",
    }];
  }, t);
  replace(Job, "findAll", async () => [
    { id: 3, title: "Engineer", status: "active" },
  ], t);
  replace(ApplicationEmailEvent, "findAll", async () => {
    emailEventQueryCount += 1;
    throw new Error("Dashboard must not query the email-event table.");
  }, t);

  return {
    get summaryQuery() { return summaryQuery; },
    get emailEventQueryCount() { return emailEventQueryCount; },
  };
}

test("recruiter pipeline returns company-scoped counts without email-event queries", async (t) => {
  const state = setupDashboardMocks(t);
  const result = await dashboardService.getRecruitmentWorkflow(7);

  assert.equal(state.summaryQuery.options.replacements.companyId, 12);
  assert.match(state.summaryQuery.sql, /WHERE company_id = :companyId/);
  assert.deepEqual(result.metrics, {
    totalApplications: 5,
    aiScreened: 2,
    awaitingReview: 2,
    shortlisted: 1,
    rejected: 1,
    selected: 1,
  });
  assert.deepEqual(result.jobs, [
    { id: 3, title: "Engineer", status: "active" },
  ]);
  assert.equal(state.emailEventQueryCount, 0);
});

test("pipeline statistics are filtered by the selected company job", async (t) => {
  const state = setupDashboardMocks(t);
  await dashboardService.getRecruitmentWorkflow(7, { jobId: "3" });

  assert.equal(state.summaryQuery.options.replacements.companyId, 12);
  assert.equal(state.summaryQuery.options.replacements.jobId, 3);
  assert.match(state.summaryQuery.sql, /job_id = :jobId/);
});

test("workflow dashboard rejects non-recruiter accounts", async (t) => {
  replace(User, "findByPk", async () => ({
    id: 8,
    role: "candidate",
    company_id: null,
  }), t);

  await assert.rejects(
    dashboardService.getRecruitmentWorkflow(8),
    (error) => error.status === 403
  );
});
