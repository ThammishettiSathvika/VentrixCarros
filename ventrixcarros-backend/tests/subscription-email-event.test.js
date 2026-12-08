const test = require("node:test");
const assert = require("node:assert/strict");

const Company = require("../src/models/Company");
const Plan = require("../src/models/Plan");

const SubscriptionEmailEvent = require(
  "../src/models/SubscriptionEmailEvent"
);

const {
  generateIdempotencyKey,
  createSubscriptionEmailEvent,
  queueSubscriptionExpiredEmail,
  queueSubscriptionRenewedEmail,
} = require(
  "../src/services/subscriptionEmailEventService"
);

// Prepare mocked database records
function setupMocks(t, options = {}) {
  const transaction = {};

  const state = {
    events: new Map(),
    companyLookups: [],
    planLookups: [],
  };

  const subscription = {
    id: 12,
    company_id: 20,
    plan_id: 2,
    status: "expired",
    ends_at: new Date("2026-12-06T10:00:00Z"),
  };

  // Mock registered company lookup
  t.mock.method(
    Company,
    "findByPk",
    async (id, config) => {
      assert.equal(
        config.transaction,
        transaction
      );

      state.companyLookups.push(id);

      if (options.missingCompany) {
        return null;
      }

      if (id === 20) {
        return {
          id: 20,
          name: "ABC Technologies",
          email: options.missingEmail
            ? null
            : "abc@example.com",
        };
      }

      if (id === 30) {
        return {
          id: 30,
          name: "XYZ Solutions",
          email: "xyz@example.com",
        };
      }

      return null;
    }
  );

  // Mock subscription plan lookup
  t.mock.method(
    Plan,
    "findByPk",
    async (id, config) => {
      assert.equal(
        config.transaction,
        transaction
      );

      state.planLookups.push(id);

      if (options.missingPlan) {
        return null;
      }

      return {
        id,
        name: "Premium",
      };
    }
  );

  // Mock notification event creation
  t.mock.method(
    SubscriptionEmailEvent,
    "findOrCreate",
    async (config) => {
      assert.equal(
        config.transaction,
        transaction
      );

      if (options.failCreation) {
        throw new Error(
          "Notification database failure"
        );
      }

      const key =
        config.where.idempotency_key;

      if (state.events.has(key)) {
        return [
          state.events.get(key),
          false,
        ];
      }

      const event = {
        id: state.events.size + 1,

        idempotency_key: key,

        ...config.defaults,
      };

      state.events.set(key, event);

      return [event, true];
    }
  );

  return {
    transaction,
    subscription,
    state,
  };
}

// Test 1: Stable idempotency key
test(
  "generates a stable 64-character notification key",
  () => {
    const first =
      generateIdempotencyKey("subscription-12");

    const second =
      generateIdempotencyKey("subscription-12");

    assert.equal(first, second);

    assert.equal(first.length, 64);

    assert.match(first, /^[a-f0-9]{64}$/);
  }
);

// Test 2: Different keys
test(
  "different notification identifiers produce different keys",
  () => {
    assert.notEqual(
      generateIdempotencyKey("subscription-12"),

      generateIdempotencyKey("subscription-25")
    );
  }
);

// Test 3: Expiry notification creation
test(
  "creates a queued subscription expiry notification",
  async (t) => {
    const {
      subscription,
      transaction,
    } = setupMocks(t);

    const result =
      await queueSubscriptionExpiredEmail(
        subscription,
        transaction
      );

    assert.equal(result.created, true);

    assert.equal(
      result.event.email_type,
      "subscription_expired"
    );

    assert.equal(
      result.event.status,
      "queued"
    );

    assert.equal(
      result.event.payment_id,
      null
    );

    assert.equal(
      result.event.attempt_count,
      0
    );
  }
);

// Test 4: Correct registered company details
test(
  "notification uses the registered company name and email",
  async (t) => {
    const {
      subscription,
      transaction,
      state,
    } = setupMocks(t);

    const { event } =
      await queueSubscriptionExpiredEmail(
        subscription,
        transaction
      );

    assert.equal(event.company_id, 20);

    assert.equal(
      event.company_name,
      "ABC Technologies"
    );

    assert.equal(
      event.recipient_email,
      "abc@example.com"
    );

    assert.deepEqual(
      state.companyLookups,
      [20]
    );
  }
);

// Test 5: Correct plan and expiry date
test(
  "notification contains the correct plan and expiry date",
  async (t) => {
    const {
      subscription,
      transaction,
      state,
    } = setupMocks(t);

    const { event } =
      await queueSubscriptionExpiredEmail(
        subscription,
        transaction
      );

    assert.equal(
      event.plan_name,
      "Premium"
    );

    assert.deepEqual(
      event.expiry_date,
      subscription.ends_at
    );

    assert.deepEqual(
      state.planLookups,
      [2]
    );
  }
);

// Test 6: Separate company notifications
test(
  "different companies receive separate personalized events",
  async (t) => {
    const {
      subscription,
      transaction,
      state,
    } = setupMocks(t);

    const first =
      await queueSubscriptionExpiredEmail(
        subscription,
        transaction
      );

    const second =
      await queueSubscriptionExpiredEmail(
        {
          ...subscription,
          id: 25,
          company_id: 30,
        },
        transaction
      );

    assert.equal(
      first.event.recipient_email,
      "abc@example.com"
    );

    assert.equal(
      second.event.recipient_email,
      "xyz@example.com"
    );

    assert.equal(
      second.event.company_name,
      "XYZ Solutions"
    );

    assert.notEqual(
      first.event.idempotency_key,
      second.event.idempotency_key
    );

    assert.equal(state.events.size, 2);
  }
);

// Test 7: Duplicate expiry notification
test(
  "duplicate expiry notification is not created twice",
  async (t) => {
    const {
      subscription,
      transaction,
      state,
    } = setupMocks(t);

    const first =
      await queueSubscriptionExpiredEmail(
        subscription,
        transaction
      );

    const second =
      await queueSubscriptionExpiredEmail(
        subscription,
        transaction
      );

    assert.equal(first.created, true);

    assert.equal(second.created, false);

    assert.equal(
      first.event.id,
      second.event.id
    );

    assert.equal(state.events.size, 1);
  }
);

// Test 8: New expiry cycle
test(
  "a different expiry date creates a new notification",
  async (t) => {
    const {
      subscription,
      transaction,
      state,
    } = setupMocks(t);

    await queueSubscriptionExpiredEmail(
      subscription,
      transaction
    );

    await queueSubscriptionExpiredEmail(
      {
        ...subscription,

        ends_at: new Date(
          "2027-01-06T10:00:00Z"
        ),
      },
      transaction
    );

    assert.equal(state.events.size, 2);
  }
);

// Test 9: Successful renewal notification
test(
  "creates a successful renewal notification linked to payment",
  async (t) => {
    const {
      subscription,
      transaction,
    } = setupMocks(t);

    subscription.status = "active";

    subscription.ends_at = new Date(
      "2027-01-06T10:00:00Z"
    );

    const { event } =
      await queueSubscriptionRenewedEmail(
        subscription,
        55,
        transaction
      );

    assert.equal(
      event.email_type,
      "renewal_successful"
    );

    assert.equal(event.payment_id, 55);

    assert.equal(event.company_id, 20);

    assert.equal(event.subscription_id, 12);

    assert.deepEqual(
      event.expiry_date,
      subscription.ends_at
    );
  }
);

// Test 10: Duplicate renewal notification
test(
  "same payment cannot create duplicate renewal notifications",
  async (t) => {
    const {
      subscription,
      transaction,
      state,
    } = setupMocks(t);

    subscription.status = "active";

    const first =
      await queueSubscriptionRenewedEmail(
        subscription,
        55,
        transaction
      );

    const second =
      await queueSubscriptionRenewedEmail(
        subscription,
        55,
        transaction
      );

    assert.equal(first.created, true);

    assert.equal(second.created, false);

    assert.equal(state.events.size, 1);
  }
);

// Test 11: Different renewal payments
test(
  "different payments create separate renewal notifications",
  async (t) => {
    const {
      subscription,
      transaction,
      state,
    } = setupMocks(t);

    subscription.status = "active";

    await queueSubscriptionRenewedEmail(
      subscription,
      55,
      transaction
    );

    await queueSubscriptionRenewedEmail(
      subscription,
      56,
      transaction
    );

    assert.equal(state.events.size, 2);
  }
);

// Test 12: Missing company
test(
  "rejects notification when company is missing",
  async (t) => {
    const {
      subscription,
      transaction,
      state,
    } = setupMocks(t, {
      missingCompany: true,
    });

    await assert.rejects(
      queueSubscriptionExpiredEmail(
        subscription,
        transaction
      ),
      /Registered company details are missing/
    );

    assert.equal(state.events.size, 0);
  }
);

// Test 13: Missing registered email
test(
  "rejects notification when registered company email is missing",
  async (t) => {
    const {
      subscription,
      transaction,
      state,
    } = setupMocks(t, {
      missingEmail: true,
    });

    await assert.rejects(
      queueSubscriptionExpiredEmail(
        subscription,
        transaction
      ),
      /Registered company details are missing/
    );

    assert.equal(state.events.size, 0);
  }
);

// Test 14: Missing plan
test(
  "rejects notification when subscription plan is missing",
  async (t) => {
    const {
      subscription,
      transaction,
    } = setupMocks(t, {
      missingPlan: true,
    });

    await assert.rejects(
      queueSubscriptionExpiredEmail(
        subscription,
        transaction
      ),
      /Subscription plan details are missing/
    );
  }
);

// Test 15: Missing transaction
test(
  "rejects notification creation without a transaction",
  async (t) => {
    const { subscription } =
      setupMocks(t);

    await assert.rejects(
      queueSubscriptionExpiredEmail(
        subscription
      ),
      /A database transaction is required/
    );
  }
);

// Test 16: Invalid expiry date
test(
  "rejects notification with invalid expiry date",
  async (t) => {
    const {
      subscription,
      transaction,
    } = setupMocks(t);

    subscription.ends_at = "invalid-date";

    await assert.rejects(
      queueSubscriptionExpiredEmail(
        subscription,
        transaction
      ),
      /Invalid subscription expiry date/
    );
  }
);

// Test 17: Invalid expiry status
test(
  "rejects expiry notification for an active subscription",
  async (t) => {
    const {
      subscription,
      transaction,
    } = setupMocks(t);

    subscription.status = "active";

    await assert.rejects(
      queueSubscriptionExpiredEmail(
        subscription,
        transaction
      ),
      /Subscription must be expired/
    );
  }
);

// Test 18: Invalid renewal status
test(
  "rejects renewal notification for an expired subscription",
  async (t) => {
    const {
      subscription,
      transaction,
    } = setupMocks(t);

    await assert.rejects(
      queueSubscriptionRenewedEmail(
        subscription,
        55,
        transaction
      ),
      /Subscription must be active/
    );
  }
);

// Test 19: Missing payment ID
test(
  "rejects renewal notification without payment ID",
  async (t) => {
    const {
      subscription,
      transaction,
    } = setupMocks(t);

    subscription.status = "active";

    await assert.rejects(
      queueSubscriptionRenewedEmail(
        subscription,
        null,
        transaction
      ),
      /Payment ID is required/
    );
  }
);

// Test 20: Invalid email type
test(
  "rejects unsupported notification types",
  async (t) => {
    const {
      subscription,
      transaction,
    } = setupMocks(t);

    await assert.rejects(
      createSubscriptionEmailEvent({
        subscription,
        emailType: "invalid_type",
        transaction,
      }),
      /Invalid subscription email type/
    );
  }
);

// Test 21: Database creation failure
test(
  "reports notification database creation failure",
  async (t) => {
    const {
      subscription,
      transaction,
      state,
    } = setupMocks(t, {
      failCreation: true,
    });

    await assert.rejects(
      queueSubscriptionExpiredEmail(
        subscription,
        transaction
      ),
      /Notification database failure/
    );

    assert.equal(state.events.size, 0);
  }
);