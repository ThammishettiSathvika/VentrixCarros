
const test = require("node:test");
const assert = require("node:assert/strict");

const User = require("../src/models/User");
const Subscription = require("../src/models/Subscription");
const requireActiveSubscription = require("../src/middleware/requireActiveSubscription");

const originalFindByPk = User.findByPk;
const originalFindOne = Subscription.findOne;
const originalConsoleError = console.error;

test.afterEach(() => {
  User.findByPk = originalFindByPk;
  Subscription.findOne = originalFindOne;
  console.error = originalConsoleError;
});

function createResponse() {
  return {
    statusCode: null,
    body: null,

    status(code) {
      this.statusCode = code;
      return this;
    },

    json(data) {
      this.body = data;
      return this;
    },
  };
}

test("subscription middleware rejects requests without authentication", async () => {
  const req = {};
  const res = createResponse();
  let nextCalled = false;

  await requireActiveSubscription(req, res, () => {
    nextCalled = true;
  });

  assert.equal(res.statusCode, 401);
  assert.equal(nextCalled, false);
});

test("subscription middleware rejects users without a company", async () => {
  User.findByPk = async () => ({
    id: 10,
    company_id: null,
    role: "recruiter",
  });

  const req = { user: { id: 10 } };
  const res = createResponse();
  let nextCalled = false;

  await requireActiveSubscription(req, res, () => {
    nextCalled = true;
  });

  assert.equal(res.statusCode, 403);
  assert.equal(nextCalled, false);
});

test("subscription middleware allows users with an active subscription", async () => {
  const activeSubscription = {
    id: 25,
    status: "active",
  };

  User.findByPk = async () => ({
    id: 10,
    company_id: 5,
    role: "recruiter",
  });

  Subscription.findOne = async (options) => {
    assert.equal(options.where.company_id, 5);
    assert.equal(options.where.status, "active");
    assert.ok(options.where.starts_at);
    assert.ok(options.where.ends_at);

    return activeSubscription;
  };

  const req = { user: { id: 10 } };
  const res = createResponse();
  let nextCalled = false;

  await requireActiveSubscription(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.subscription, activeSubscription);
  assert.equal(res.statusCode, null);
});

test("subscription middleware rejects users without a current active subscription", async () => {
  User.findByPk = async () => ({
    id: 10,
    company_id: 5,
    role: "recruiter",
  });

  Subscription.findOne = async () => null;

  const req = { user: { id: 10 } };
  const res = createResponse();
  let nextCalled = false;

  await requireActiveSubscription(req, res, () => {
    nextCalled = true;
  });

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, "ACTIVE_SUBSCRIPTION_REQUIRED");
  assert.equal(nextCalled, false);
});

test("subscription middleware returns 500 when subscription lookup fails", async () => {
  User.findByPk = async () => {
    throw new Error("Database unavailable");
  };

  console.error = () => {};

  const req = { user: { id: 10 } };
  const res = createResponse();
  let nextCalled = false;

  await requireActiveSubscription(req, res, () => {
    nextCalled = true;
  });

  assert.equal(res.statusCode, 500);
  assert.equal(nextCalled, false);
});
