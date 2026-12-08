const test = require("node:test");
const assert = require("node:assert/strict");
const { Op } = require("sequelize");

const Company = require("../src/models/Company");
const Subscription = require("../src/models/Subscription");
const Payment = require("../src/models/Payment");

const SubscriptionEmailEvent = require(
  "../src/models/SubscriptionEmailEvent"
);

const emailService = require(
  "../src/services/emailService"
);

const {
  dispatchPendingSubscriptionEmails,
  isSubscriptionEmailEnabled,
  formatExpiryDate,
} = require(
  "../src/services/subscriptionEmailDispatcher"
);

// Configure dispatcher only inside the test process
function configureEnvironment(t, enabled = true) {
  const originalNodeEnv = process.env.NODE_ENV;

  const originalEnabled =
    process.env.ENABLE_SUBSCRIPTION_EMAILS;

  process.env.NODE_ENV = "development";

  process.env.ENABLE_SUBSCRIPTION_EMAILS =
    enabled ? "true" : "false";

  t.after(() => {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }

    if (originalEnabled === undefined) {
      delete process.env.ENABLE_SUBSCRIPTION_EMAILS;
    } else {
      process.env.ENABLE_SUBSCRIPTION_EMAILS =
        originalEnabled;
    }
  });
}

// Match mocked records against Sequelize conditions
function matchesWhere(record, where) {
  return Reflect.ownKeys(where).every((key) => {
    const expected = where[key];

    if (key === Op.or) {
      return expected.some((condition) =>
        matchesWhere(record, condition)
      );
    }

    const actual = record[key];

    if (
      expected &&
      typeof expected === "object" &&
      !(expected instanceof Date)
    ) {
      return Reflect.ownKeys(expected).every(
        (operator) => {
          if (actual === null || actual === undefined) {
            return false;
          }

          if (operator === Op.lt) {
            return actual < expected[operator];
          }

          if (operator === Op.lte) {
            return actual <= expected[operator];
          }

          if (operator === Op.gt) {
            return actual > expected[operator];
          }

          return false;
        }
      );
    }

    return actual === expected;
  });
}

// Prepare mocked database and email provider
function setupMocks(t, options = {}) {
  configureEnvironment(
    t,
    options.enabled !== false
  );

  const now = Date.now();

  const emailType =
    options.emailType || "subscription_expired";

  const isRenewal =
    emailType === "renewal_successful";

  const expiryDate = new Date(
    isRenewal
      ? now + 86400000 * 30
      : now - 86400000
  );

  const event = {
    id: 1,

    subscription_id: 12,

    company_id: 20,

    payment_id: isRenewal ? 55 : null,

    email_type: emailType,

    status: "queued",

    recipient_email: "abc@example.com",

    company_name: "ABC Technologies",

    plan_name: "Premium",

    expiry_date: expiryDate,

    idempotency_key: "a".repeat(64),

    attempt_count: 0,

    retryable: false,

    next_attempt_at: null,

    last_attempt_at: null,

    last_error: null,

    provider_message_id: null,

    accepted_at: null,

    created_at: new Date(now - 60000),

    ...options.event,
  };

  const subscription = {
    id: 12,

    company_id: 20,

    status: isRenewal ? "active" : "expired",

    starts_at: new Date(now - 86400000 * 30),

    ends_at: expiryDate,

    ...options.subscription,
  };

  const state = {
    events: [event],

    emails: [],

    updates: [],

    paymentQueries: [],

    subscriptionQueries: [],

    databaseReads: 0,
  };

  // Mock registered company lookup
  t.mock.method(
    Company,
    "findByPk",
    async (id) => {
      if (options.missingCompany || id !== 20) {
        return null;
      }

      return {
        id: 20,

        name: "ABC Technologies",

        email: options.changedEmail
          ? "updated@example.com"
          : "abc@example.com",
      };
    }
  );

  // Mock subscription lookup
  t.mock.method(
    Subscription,
    "findOne",
    async ({ where }) => {
      state.subscriptionQueries.push(where);

      if (where.id !== undefined) {
        if (options.missingSubscription) {
          return null;
        }

        return matchesWhere(subscription, where)
          ? subscription
          : null;
      }

      if (options.otherActiveSubscription) {
        return {
          id: 99,
          company_id: 20,
          status: "active",
        };
      }

      return null;
    }
  );

  // Mock verified payment lookup
  t.mock.method(
    Payment,
    "findOne",
    async ({ where }) => {
      state.paymentQueries.push(where);

      if (options.missingPayment) {
        return null;
      }

      const payment = {
        id: 55,

        company_id: 20,

        subscription_id: 12,

        status: "paid",

        ...options.payment,
      };

      return matchesWhere(payment, where)
        ? payment
        : null;
    }
  );

  // Mock notification lookup
  t.mock.method(
    SubscriptionEmailEvent,
    "findAll",
    async ({ where, limit }) => {
      state.databaseReads++;

      return state.events
        .filter((record) =>
          matchesWhere(record, where)
        )
        .sort(
          (a, b) =>
            a.created_at - b.created_at
        )
        .slice(0, limit);
    }
  );

  t.mock.method(
    SubscriptionEmailEvent,
    "findByPk",
    async (id) => {
      return (
        state.events.find(
          (record) => record.id === id
        ) || null
      );
    }
  );

  // Mock conditional database updates
  t.mock.method(
    SubscriptionEmailEvent,
    "update",
    async (values, { where }) => {
      state.updates.push({
        values,
        where,
      });

      if (
        options.claimLost &&
        values.status === "sending"
      ) {
        return [0];
      }

      let updated = 0;

      for (const record of state.events) {
        if (!matchesWhere(record, where)) {
          continue;
        }

        for (const [key, value] of Object.entries(
          values
        )) {
          if (
            key === "attempt_count" &&
            typeof value === "object"
          ) {
            record.attempt_count++;
          } else {
            record[key] = value;
          }
        }

        updated++;
      }

      return [updated];
    }
  );

  // Mock both email functions
  async function mockSend(type, args) {
    state.emails.push({
      type,
      args,
    });

    if (options.providerError) {
      const error = new Error(
        "Simulated email provider failure"
      );

      error.retryable =
        options.retryableError === true;

      throw error;
    }

    if (options.notAccepted) {
      return {
        accepted: false,
      };
    }

    return {
      accepted: true,

      providerMessageId: "email_test_123",
    };
  }

  t.mock.method(
    emailService,
    "sendSubscriptionExpiredEmail",
    async (...args) => {
      return mockSend("expired", args);
    }
  );

  t.mock.method(
    emailService,
    "sendSubscriptionRenewedEmail",
    async (...args) => {
      return mockSend("renewed", args);
    }
  );

  return {
    event,
    subscription,
    state,
  };
}

// Test 1: Disabled automation
test(
  "disabled automation does not process emails",
  async (t) => {
    const { state } = setupMocks(t, {
      enabled: false,
    });

    const result =
      await dispatchPendingSubscriptionEmails();

    assert.equal(result.skipped, true);

    assert.equal(result.processed, 0);

    assert.equal(state.emails.length, 0);

    assert.equal(state.databaseReads, 0);

    assert.equal(state.updates.length, 0);
  }
);

// Test 2: Test environment protection
test(
  "email automation is disabled in test environment",
  (t) => {
    configureEnvironment(t);

    process.env.NODE_ENV = "test";

    assert.equal(
      isSubscriptionEmailEnabled(),
      false
    );
  }
);

// Test 3: Expiry email
test(
  "sends subscription expiry email",
  async (t) => {
    const { event, state } = setupMocks(t);

    const result =
      await dispatchPendingSubscriptionEmails();

    assert.equal(result.sent, 1);

    assert.equal(event.status, "sent");

    assert.equal(state.emails.length, 1);

    assert.equal(
      state.emails[0].type,
      "expired"
    );
  }
);

// Test 4: Correct registered company details
test(
  "sends email to the correct registered company",
  async (t) => {
    const { event, state } = setupMocks(t);

    await dispatchPendingSubscriptionEmails();

    const args = state.emails[0].args;

    assert.equal(args[0], "abc@example.com");

    assert.equal(args[1], "ABC Technologies");

    assert.equal(args[2], "Premium");

    assert.equal(
      args[3],
      formatExpiryDate(event.expiry_date)
    );

    assert.equal(
      args[4],
      event.idempotency_key
    );
  }
);

// Test 5: Provider acceptance
test(
  "records successful email provider acceptance",
  async (t) => {
    const { event } = setupMocks(t);

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "sent");

    assert.equal(
      event.provider_message_id,
      "email_test_123"
    );

    assert.ok(
      event.accepted_at instanceof Date
    );

    assert.equal(event.retryable, false);

    assert.equal(event.attempt_count, 1);
  }
);

// Test 6: Renewal email
test(
  "sends successful renewal confirmation",
  async (t) => {
    const { event, state } = setupMocks(t, {
      emailType: "renewal_successful",
    });

    const result =
      await dispatchPendingSubscriptionEmails();

    assert.equal(result.sent, 1);

    assert.equal(event.status, "sent");

    assert.equal(
      state.emails[0].type,
      "renewed"
    );

    assert.deepEqual(
      state.paymentQueries[0],
      {
        id: 55,
        company_id: 20,
        subscription_id: 12,
        status: "paid",
      }
    );
  }
);

// Test 7: Duplicate email prevention
test(
  "sent notification is not sent again",
  async (t) => {
    const { state } = setupMocks(t);

    await dispatchPendingSubscriptionEmails();

    const second =
      await dispatchPendingSubscriptionEmails();

    assert.equal(second.processed, 0);

    assert.equal(state.emails.length, 1);
  }
);

// Test 8: Missing company
test(
  "blocks notification when company is missing",
  async (t) => {
    const { event, state } = setupMocks(t, {
      missingCompany: true,
    });

    const result =
      await dispatchPendingSubscriptionEmails();

    assert.equal(result.blocked, 1);

    assert.equal(event.status, "blocked");

    assert.equal(state.emails.length, 0);
  }
);

// Test 9: Changed registered email
test(
  "blocks notification when registered email changes",
  async (t) => {
    const { event, state } = setupMocks(t, {
      changedEmail: true,
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "blocked");

    assert.match(
      event.last_error,
      /email changed/
    );

    assert.equal(state.emails.length, 0);
  }
);

// Test 10: Missing subscription
test(
  "blocks notification when subscription is missing",
  async (t) => {
    const { event, state } = setupMocks(t, {
      missingSubscription: true,
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "blocked");

    assert.equal(state.emails.length, 0);
  }
);

// Test 11: Subscription ownership mismatch
test(
  "blocks subscription belonging to another company",
  async (t) => {
    const { event, state } = setupMocks(t, {
      subscription: {
        company_id: 99,
      },
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "blocked");

    assert.equal(state.emails.length, 0);
  }
);

// Test 12: Already renewed subscription
test(
  "blocks expiry email after subscription renewal",
  async (t) => {
    const { event, state } = setupMocks(t, {
      subscription: {
        status: "active",
      },
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "blocked");

    assert.equal(state.emails.length, 0);
  }
);

// Test 13: Another active subscription
test(
  "blocks expiry email when company has another active plan",
  async (t) => {
    const { event, state } = setupMocks(t, {
      otherActiveSubscription: true,
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "blocked");

    assert.match(
      event.last_error,
      /already has an active subscription/
    );

    assert.equal(state.emails.length, 0);
  }
);

// Test 14: Missing verified payment
test(
  "blocks renewal confirmation without verified payment",
  async (t) => {
    const { event, state } = setupMocks(t, {
      emailType: "renewal_successful",

      missingPayment: true,
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "blocked");

    assert.equal(state.emails.length, 0);
  }
);

// Test 15: Payment ownership mismatch
test(
  "blocks renewal confirmation for another company's payment",
  async (t) => {
    const { event, state } = setupMocks(t, {
      emailType: "renewal_successful",

      payment: {
        company_id: 99,
      },
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "blocked");

    assert.equal(state.emails.length, 0);
  }
);

// Test 16: Outdated renewal confirmation
test(
  "blocks renewal email when expiry details have changed",
  async (t) => {
    const { event, state } = setupMocks(t, {
      emailType: "renewal_successful",

      subscription: {
        ends_at: new Date(
          Date.now() + 86400000 * 60
        ),
      },
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "blocked");

    assert.equal(state.emails.length, 0);
  }
);

// Test 17: Temporary provider failure
test(
  "schedules retry after temporary provider failure",
  async (t) => {
    const { event } = setupMocks(t, {
      providerError: true,

      retryableError: true,
    });

    const result =
      await dispatchPendingSubscriptionEmails();

    assert.equal(result.failed, 1);

    assert.equal(event.status, "failed");

    assert.equal(event.retryable, true);

    assert.ok(
      event.next_attempt_at > new Date()
    );

    assert.equal(event.attempt_count, 1);
  }
);

// Test 18: Permanent provider failure
test(
  "does not retry permanent provider failure",
  async (t) => {
    const { event } = setupMocks(t, {
      providerError: true,

      retryableError: false,
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "failed");

    assert.equal(event.retryable, false);

    assert.equal(event.next_attempt_at, null);
  }
);

// Test 19: Maximum retry attempts
test(
  "stops retrying after three attempts",
  async (t) => {
    const { event } = setupMocks(t, {
      providerError: true,

      retryableError: true,

      event: {
        status: "failed",

        retryable: true,

        attempt_count: 2,

        next_attempt_at: new Date(
          Date.now() - 1000
        ),
      },
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.attempt_count, 3);

    assert.equal(event.retryable, false);

    assert.equal(event.next_attempt_at, null);
  }
);

// Test 20: Retry not yet due
test(
  "does not process retry before scheduled time",
  async (t) => {
    const { state } = setupMocks(t, {
      event: {
        status: "failed",

        retryable: true,

        attempt_count: 1,

        next_attempt_at: new Date(
          Date.now() + 60000
        ),
      },
    });

    const result =
      await dispatchPendingSubscriptionEmails();

    assert.equal(result.processed, 0);

    assert.equal(state.emails.length, 0);
  }
);

// Test 21: Expired retry window
test(
  "stops automatic retries outside retry window",
  async (t) => {
    const { event, state } = setupMocks(t, {
      event: {
        status: "failed",

        retryable: true,

        attempt_count: 1,

        created_at: new Date(
          Date.now() - 7200000
        ),

        next_attempt_at: new Date(
          Date.now() - 1000
        ),
      },
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.retryable, false);

    assert.equal(event.next_attempt_at, null);

    assert.equal(state.emails.length, 0);
  }
);

// Test 22: Provider did not accept email
test(
  "does not mark unaccepted email as sent",
  async (t) => {
    const { event } = setupMocks(t, {
      notAccepted: true,
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "failed");

    assert.equal(event.accepted_at, null);

    assert.equal(event.retryable, false);
  }
);

// Test 23: Atomic claim protection
test(
  "does not send when another dispatcher claims event",
  async (t) => {
    const { state } = setupMocks(t, {
      claimLost: true,
    });

    const result =
      await dispatchPendingSubscriptionEmails();

    assert.equal(result.skipped, 1);

    assert.equal(state.emails.length, 0);
  }
);

// Test 24: Recover interrupted send
test(
  "recovers interrupted sending event using same key",
  async (t) => {
    const { event, state } = setupMocks(t, {
      event: {
        status: "sending",

        attempt_count: 1,

        created_at: new Date(
          Date.now() - 1800000
        ),

        last_attempt_at: new Date(
          Date.now() - 1200000
        ),
      },
    });

    const originalKey = event.idempotency_key;

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "sent");

    assert.equal(event.attempt_count, 2);

    assert.equal(
      state.emails[0].args[4],
      originalKey
    );
  }
);

// Test 25: Old interrupted event
test(
  "old interrupted send requires manual review",
  async (t) => {
    const { event, state } = setupMocks(t, {
      event: {
        status: "sending",

        attempt_count: 1,

        created_at: new Date(
          Date.now() - 7200000
        ),

        last_attempt_at: new Date(
          Date.now() - 3600000
        ),
      },
    });

    await dispatchPendingSubscriptionEmails();

    assert.equal(event.status, "failed");

    assert.equal(event.retryable, false);

    assert.equal(state.emails.length, 0);
  }
);

// Test 26: India Standard Time date formatting
test(
  "formats subscription expiry date in IST",
  () => {
    const date = new Date(
      "2026-12-06T20:00:00Z"
    );

    assert.equal(
      formatExpiryDate(date),
      "07 December 2026"
    );
  }
);

// Test 27: Invalid expiry date
test(
  "rejects invalid expiry date formatting",
  () => {
    assert.throws(
      () => formatExpiryDate("invalid-date"),
      /Invalid subscription expiry date/
    );
  }
);