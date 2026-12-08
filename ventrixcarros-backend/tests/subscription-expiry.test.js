const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Op } = require("sequelize");

const sequelize = require("../src/config/database");

const Subscription = require(
  "../src/models/Subscription"
);

const eventService = require(
  "../src/services/subscriptionEmailEventService"
);

const {
  expireSubscriptions,
} = require("../src/services/subscriptionService");

// Prepare simulated database transactions
function setupMocks(t, options = {}) {
  const state = {
    query: null,
    updates: [],
    events: [],
    commits: 0,
    rollbacks: 0,
  };

  const subscription = {
    id: 12,
    company_id: 20,
    plan_id: 2,
    status: "active",
    ends_at: new Date(Date.now() - 86400000),

    update: async (values, config) => {
      assert.equal(config.transaction, transaction);

      if (options.failUpdate) {
        throw new Error("Database update failed");
      }

      state.updates.push(values);

      Object.assign(subscription, values);

      return subscription;
    },
  };

  const transaction = {
    LOCK: {
      UPDATE: "UPDATE",
    },
  };

  t.mock.method(
    sequelize,
    "transaction",
    async (callback) => {
      const previousStatus = subscription.status;
      const previousEvents = state.events.length;

      try {
        const result = await callback(transaction);

        state.commits++;

        return result;
      } catch (error) {
        subscription.status = previousStatus;

        state.events.length = previousEvents;

        state.rollbacks++;

        throw error;
      }
    }
  );

  t.mock.method(
    Subscription,
    "findAll",
    async (query) => {
      state.query = query;

      if (options.failLookup) {
        throw new Error("Database lookup failed");
      }

      return options.noSubscriptions
        ? []
        : [{ id: subscription.id }];
    }
  );

  t.mock.method(
    Subscription,
    "findOne",
    async (query) => {
      assert.equal(query.where.id, subscription.id);

      assert.equal(query.where.status, "active");

      assert.ok(
        query.where.ends_at[Op.lte] instanceof Date
      );

      assert.equal(query.transaction, transaction);

      assert.equal(query.lock, transaction.LOCK.UPDATE);

      if (options.alreadyRenewed) {
        return null;
      }

      return subscription.status === "active"
        ? subscription
        : null;
    }
  );

  t.mock.method(
    eventService,
    "queueSubscriptionExpiredEmail",
    async (record, receivedTransaction) => {
      assert.equal(receivedTransaction, transaction);

      assert.equal(record.status, "expired");

      if (options.failNotification) {
        throw new Error("Notification creation failed");
      }

      state.events.push({
        subscriptionId: record.id,
        companyId: record.company_id,
        planId: record.plan_id,
      });

      return {
        created: true,
      };
    }
  );

  return {
    state,
    subscription,
  };
}

// Test 1: Correct expiry query
test("selects only active subscriptions past expiry", async (t) => {
  const before = Date.now();

  const { state } = setupMocks(t);

  await expireSubscriptions();

  assert.equal(state.query.where.status, "active");

  const expiryDate =
    state.query.where.ends_at[Op.lte];

  assert.ok(expiryDate instanceof Date);

  assert.ok(expiryDate.getTime() >= before);

  assert.ok(expiryDate.getTime() <= Date.now());
});

// Test 2: Expiry status update
test("updates subscription status to expired", async (t) => {
  const { state, subscription } = setupMocks(t);

  const result = await expireSubscriptions();

  assert.equal(result, 1);

  assert.equal(subscription.status, "expired");

  assert.deepEqual(state.updates[0], {
    status: "expired",
  });

  assert.equal(state.commits, 1);
});

// Test 3: Correct company notification
test("queues expiry notification for the correct company", async (t) => {
  const { state } = setupMocks(t);

  await expireSubscriptions();

  assert.equal(state.events.length, 1);

  assert.deepEqual(state.events[0], {
    subscriptionId: 12,
    companyId: 20,
    planId: 2,
  });
});

// Test 4: No subscriptions to expire
test("returns zero when no subscriptions need expiry", async (t) => {
  const { state } = setupMocks(t, {
    noSubscriptions: true,
  });

  const result = await expireSubscriptions();

  assert.equal(result, 0);

  assert.equal(state.events.length, 0);

  assert.equal(state.commits, 0);
});

// Test 5: Subscription renewed before expiry update
test("skips subscriptions renewed before acquiring lock", async (t) => {
  const { state } = setupMocks(t, {
    alreadyRenewed: true,
  });

  const result = await expireSubscriptions();

  assert.equal(result, 0);

  assert.equal(state.updates.length, 0);

  assert.equal(state.events.length, 0);
});

// Test 6: Database update failure
test("rolls back when subscription update fails", async (t) => {
  const { state, subscription } = setupMocks(t, {
    failUpdate: true,
  });

  await assert.rejects(
    expireSubscriptions(),
    /subscription expiry operations failed/
  );

  assert.equal(subscription.status, "active");

  assert.equal(state.rollbacks, 1);

  assert.equal(state.events.length, 0);
});

// Test 7: Notification creation failure
test("rolls back expiry when notification creation fails", async (t) => {
  const { state, subscription } = setupMocks(t, {
    failNotification: true,
  });

  await assert.rejects(
    expireSubscriptions(),
    /subscription expiry operations failed/
  );

  assert.equal(subscription.status, "active");

  assert.equal(state.rollbacks, 1);

  assert.equal(state.commits, 0);

  assert.equal(state.events.length, 0);
});

// Test 8: Database lookup failure
test("reports subscription lookup failure", async (t) => {
  setupMocks(t, {
    failLookup: true,
  });

  await assert.rejects(
    expireSubscriptions(),
    /Database lookup failed/
  );
});

// Test 9: Repeated expiry processing
test("repeated expiry checks do not queue duplicate notifications", async (t) => {
  const { state } = setupMocks(t);

  const first = await expireSubscriptions();

  const second = await expireSubscriptions();

  assert.equal(first, 1);

  assert.equal(second, 0);

  assert.equal(state.events.length, 1);
});