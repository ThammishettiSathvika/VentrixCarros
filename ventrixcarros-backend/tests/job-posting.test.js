const test = require("node:test");
const assert = require("node:assert/strict");

const User = require("../src/models/User");
const Job = require("../src/models/Job");
const Subscription = require("../src/models/Subscription");
const jobService = require("../src/services/jobService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

test("job drafts store the complete posting details", async (t) => {
  replace(User, "findByPk", async () => ({
    id: 8,
    role: "recruiter",
    company_id: 23,
  }), t);

  let createdValues;
  replace(Job, "create", async (values) => {
    createdValues = values;
    return { id: 45, ...values };
  }, t);

  const job = await jobService.createJob(8, {
    title: "Senior Designer",
    department: "Product",
    description: "Design accessible product experiences for our customers.",
    location: "Bengaluru",
    job_type: "full_time",
    experience_required: "5+ years",
    salary_range: "₹18–24 LPA",
    number_of_vacancies: 2,
    skills: ["Figma", "Accessibility"],
    qualification: "Bachelor’s degree in design or equivalent experience.",
  });

  assert.equal(job.status, "draft");
  assert.deepEqual(createdValues, {
    company_id: 23,
    title: "Senior Designer",
    department: "Product",
    description: "Design accessible product experiences for our customers.",
    location: "Bengaluru",
    job_type: "full_time",
    experience_required: "5+ years",
    salary_range: "₹18–24 LPA",
    number_of_vacancies: 2,
    skills: ["Figma", "Accessibility"],
    qualification: "Bachelor’s degree in design or equivalent experience.",
    status: "draft",
  });
});

test("posting a job enforces the existing active subscription limit", async (t) => {
  replace(User, "findByPk", async () => ({
    id: 8,
    role: "recruiter",
    company_id: 23,
  }), t);
  replace(Subscription, "findOne", async () => ({
    plan: { max_active_jobs: 3 },
  }), t);
  replace(Job, "count", async () => 2, t);

  let createdValues;
  replace(Job, "create", async (values) => {
    createdValues = values;
    return { id: 46, ...values };
  }, t);

  const job = await jobService.createJob(8, {
    title: "Product Designer",
    description: "Design and improve product workflows.",
    status: "active",
  });

  assert.equal(createdValues.status, "active");
  assert.equal(job.status, "active");
});

test("posting is rejected when the subscription has reached its active job limit", async (t) => {
  replace(User, "findByPk", async () => ({
    id: 8,
    role: "recruiter",
    company_id: 23,
  }), t);
  replace(Subscription, "findOne", async () => ({
    plan: { max_active_jobs: 1 },
  }), t);
  replace(Job, "count", async () => 1, t);

  let createCalled = false;
  replace(Job, "create", async () => {
    createCalled = true;
  }, t);

  await assert.rejects(
    jobService.createJob(8, {
      title: "Product Designer",
      description: "Design and improve product workflows.",
      status: "active",
    }),
    (error) => error.status === 403 && /allows up to 1 active jobs/.test(error.message)
  );
  assert.equal(createCalled, false);
});
