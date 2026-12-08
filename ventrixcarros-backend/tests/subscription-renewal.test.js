const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

// Dummy credentials for mocked unit tests
process.env.RAZORPAY_KEY_ID =
  "test_key_for_unit_tests";

process.env.RAZORPAY_KEY_SECRET =
  "test_secret_for_unit_tests";

const sequelize = require("../src/config/database");
const razorpay = require("../src/config/payment");

const User = require("../src/models/User");
const Payment = require("../src/models/Payment");
const Subscription = require("../src/models/Subscription");
const Plan = require("../src/models/Plan");
const Invoice = require("../src/models/Invoice");

const eventService = require(
  "../src/services/subscriptionEmailEventService"
);

const {
  verifySubscriptionPayment,
  calculateSubscriptionExpiry,
} = require("../src/services/paymentService");

// Replace methods temporarily during tests
function replace(target, key, value, t) {
  const original = target[key];

  target[key] = value;

  t.after(() => {
    target[key] = original;
  });
}

// Prepare mocked database and payment records
function setupMocks(t, options = {}) {
  const now = new Date();

  const state = {
    commits: 0,
    rollbacks: 0,
    subscriptionUpdates: 0,
    invoices: [],
    emailEvents: [],
    savedSubscription: null,
  };

  const transaction = {
    LOCK: {
      UPDATE: "UPDATE",
    },

    commit: async () => {
      state.commits++;
    },

    rollback: async () => {
      state.rollbacks++;
    },
  };

  const subscription = {
    id: 9,

    company_id: 20,

    plan_id: 2,

    status: options.status || "pending",

    starts_at: options.startsAt || null,

    ends_at: options.endsAt || null,

    renewal_reminder_sent_for: "2026-12-03",

    update: async (values) => {
      state.subscriptionUpdates++;

      state.savedSubscription = {
        ...values,
      };

      Object.assign(subscription, values);

      return subscription;
    },
  };

  const payment = {
    id: 3,

    company_id: 20,

    subscription_id: 9,

    provider_order_id: "order_test_123",

    provider_payment_id: null,

    amount: "499.00",

    currency: "INR",

    status: "pending",

    update: async (values) => {
      Object.assign(payment, values);

      return payment;
    },
  };

  // Mock recruiter
  replace(
    User,
    "findByPk",
    async () => ({
      id: 4,
      company_id: 20,
      role: "recruiter",
    }),
    t
  );

  // Mock payment records
  replace(
    Payment,
    "findOne",
    async () => payment,
    t
  );

  replace(
    Payment,
    "findByPk",
    async () => payment,
    t
  );

  // Mock subscription records
  replace(
    Subscription,
    "findByPk",
    async () => subscription,
    t
  );

  replace(
    Subscription,
    "findAll",
    async () => [subscription],
    t
  );

  // Mock purchased plan
  replace(
    Plan,
    "findByPk",
    async () => {
      if (options.failPlanLookup) {
        throw new Error(
          "Database lookup failed"
        );
      }

      return {
        id: 2,

        billing_cycle:
          options.billingCycle || "monthly",
      };
    },
    t
  );

  // Mock database transaction
  replace(
    sequelize,
    "transaction",
    async () => transaction,
    t
  );

  // Mock invoice lookup
  replace(
    Invoice,
    "findOne",
    async () => {
      return state.invoices[0] || null;
    },
    t
  );

  // Mock invoice creation
  replace(
    Invoice,
    "create",
    async (values) => {
      const invoice = {
        id: 1,
        ...values,
      };

      state.invoices.push(invoice);

      return invoice;
    },
    t
  );

  // Mock Razorpay captured payment
  replace(
    razorpay.payments,
    "fetch",
    async () => ({
      id: "pay_test_123",

      order_id: "order_test_123",

      status: "captured",

      amount: 49900,

      currency: "INR",

      method: "card",
    }),
    t
  );

  // Mock subscription notification creation
  replace(
    eventService,
    "queueSubscriptionRenewedEmail",
    async (
      record,
      paymentId,
      receivedTransaction
    ) => {
      assert.equal(
        receivedTransaction,
        transaction
      );

      assert.equal(
        record.status,
        "active"
      );

      if (options.failNotification) {
        throw new Error(
          "Notification creation failed"
        );
      }

      state.emailEvents.push({
        subscriptionId: record.id,

        companyId: record.company_id,

        planId: record.plan_id,

        paymentId,

        expiryDate: record.ends_at,
      });

      return {
        created: true,
      };
    },
    t
  );

  // Generate valid signature using dummy secret
  const signature = crypto
    .createHmac(
      "sha256",
      process.env.RAZORPAY_KEY_SECRET
    )
    .update("order_test_123|pay_test_123")
    .digest("hex");

  const details = {
    razorpay_order_id: "order_test_123",

    razorpay_payment_id: "pay_test_123",

    razorpay_signature: signature,
  };

  return {
    now,
    state,
    subscription,
    payment,
    details,
  };
}

// Test 1: New monthly subscription
test(
  "new monthly subscription activates for one month",
  async (t) => {
    const {
      subscription,
      payment,
      details,
      state,
    } = setupMocks(t);

    const result =
      await verifySubscriptionPayment(
        4,
        details
      );

    assert.equal(result.status, "active");

    assert.equal(
      subscription.status,
      "active"
    );

    assert.equal(payment.status, "paid");

    assert.deepEqual(
      subscription.ends_at,
      calculateSubscriptionExpiry(
        subscription.starts_at,
        "monthly"
      )
    );

    assert.deepEqual(
      result.startsAt,
      subscription.starts_at
    );

    assert.deepEqual(
      result.endsAt,
      subscription.ends_at
    );

    assert.equal(state.commits, 1);
  }
);

// Test 2: New yearly subscription
test(
  "new yearly subscription activates for twelve months",
  async (t) => {
    const {
      subscription,
      details,
    } = setupMocks(t, {
      billingCycle: "yearly",
    });

    await verifySubscriptionPayment(
      4,
      details
    );

    assert.equal(
      subscription.status,
      "active"
    );

    assert.deepEqual(
      subscription.ends_at,
      calculateSubscriptionExpiry(
        subscription.starts_at,
        "yearly"
      )
    );
  }
);

// Test 3: Early subscription renewal
test(
  "early renewal extends from existing expiry date",
  async (t) => {
    const originalStart = new Date(
      Date.now() - 86400000 * 10
    );

    const originalExpiry = new Date(
      Date.now() + 86400000 * 20
    );

    const {
      subscription,
      details,
    } = setupMocks(t, {
      status: "active",

      startsAt: originalStart,

      endsAt: originalExpiry,
    });

    const result =
      await verifySubscriptionPayment(
        4,
        details
      );

    assert.deepEqual(
      subscription.starts_at,
      originalStart
    );

    assert.deepEqual(
      result.startsAt,
      originalStart
    );

    assert.deepEqual(
      subscription.ends_at,
      calculateSubscriptionExpiry(
        originalExpiry,
        "monthly"
      )
    );
  }
);

// Test 4: Expired subscription renewal
test(
  "expired subscription restarts from new payment date",
  async (t) => {
    const originalStart = new Date(
      Date.now() - 86400000 * 40
    );

    const originalExpiry = new Date(
      Date.now() - 86400000 * 10
    );

    const {
      subscription,
      details,
    } = setupMocks(t, {
      status: "expired",

      startsAt: originalStart,

      endsAt: originalExpiry,
    });

    const before = Date.now();

    const result =
      await verifySubscriptionPayment(
        4,
        details
      );

    assert.equal(
      subscription.status,
      "active"
    );

    assert.ok(
      subscription.starts_at.getTime() >=
        before
    );

    assert.ok(
      subscription.starts_at.getTime() <=
        Date.now()
    );

    assert.deepEqual(
      result.startsAt,
      subscription.starts_at
    );

    assert.deepEqual(
      subscription.ends_at,
      calculateSubscriptionExpiry(
        subscription.starts_at,
        "monthly"
      )
    );
  }
);

// Test 5: Past-due active subscription
test(
  "past-due active subscription resets its start date",
  async (t) => {
    const {
      subscription,
      details,
    } = setupMocks(t, {
      status: "active",

      startsAt: new Date(
        Date.now() - 86400000 * 40
      ),

      endsAt: new Date(
        Date.now() - 86400000 * 10
      ),
    });

    const before = Date.now();

    await verifySubscriptionPayment(
      4,
      details
    );

    assert.equal(
      subscription.status,
      "active"
    );

    assert.ok(
      subscription.starts_at.getTime() >=
        before
    );

    assert.ok(
      subscription.starts_at.getTime() <=
        Date.now()
    );
  }
);

// Test 6: Duplicate payment protection
test(
  "duplicate payment verification does not extend subscription twice",
  async (t) => {
    const {
      subscription,
      details,
      state,
    } = setupMocks(t);

    await verifySubscriptionPayment(
      4,
      details
    );

    const firstExpiry = new Date(
      subscription.ends_at
    );

    await verifySubscriptionPayment(
      4,
      details
    );

    assert.deepEqual(
      subscription.ends_at,
      firstExpiry
    );

    assert.equal(
      state.subscriptionUpdates,
      1
    );

    assert.equal(
      state.invoices.length,
      1
    );
  }
);

// Test 7: Reset renewal reminder
test(
  "successful renewal resets reminder tracking date",
  async (t) => {
    const {
      subscription,
      details,
    } = setupMocks(t);

    await verifySubscriptionPayment(
      4,
      details
    );

    assert.equal(
      subscription.renewal_reminder_sent_for,
      null
    );
  }
);

// Test 8: Company-specific invoice
test(
  "successful payment creates a company-specific invoice",
  async (t) => {
    const {
      details,
      state,
    } = setupMocks(t);

    await verifySubscriptionPayment(
      4,
      details
    );

    assert.equal(
      state.invoices.length,
      1
    );

    const invoice = state.invoices[0];

    assert.equal(invoice.company_id, 20);

    assert.equal(invoice.subscription_id, 9);

    assert.equal(invoice.payment_id, 3);

    assert.equal(invoice.status, "paid");

    assert.equal(invoice.amount, "499.00");

    assert.equal(invoice.currency, "INR");
  }
);

// Test 9: Database failure
test(
  "database failure rolls back the transaction",
  async (t) => {
    const {
      details,
      state,
    } = setupMocks(t, {
      failPlanLookup: true,
    });

    await assert.rejects(
      verifySubscriptionPayment(
        4,
        details
      ),
      /Database lookup failed/
    );

    assert.equal(state.rollbacks, 1);

    assert.equal(state.commits, 0);

    assert.equal(
      state.subscriptionUpdates,
      0
    );

    assert.equal(
      state.invoices.length,
      0
    );

    assert.equal(
      state.emailEvents.length,
      0
    );
  }
);

// Test 10: Company-specific notification
test(
  "successful payment queues a company-specific renewal email",
  async (t) => {
    const {
      details,
      state,
    } = setupMocks(t);

    await verifySubscriptionPayment(
      4,
      details
    );

    assert.equal(
      state.emailEvents.length,
      1
    );

    const event = state.emailEvents[0];

    assert.equal(event.companyId, 20);

    assert.equal(event.subscriptionId, 9);

    assert.equal(event.planId, 2);

    assert.equal(event.paymentId, 3);
  }
);

// Test 11: Correct notification expiry date
test(
  "renewal notification contains the updated expiry date",
  async (t) => {
    const {
      details,
      state,
      subscription,
    } = setupMocks(t);

    await verifySubscriptionPayment(
      4,
      details
    );

    assert.deepEqual(
      state.emailEvents[0].expiryDate,
      subscription.ends_at
    );
  }
);

// Test 12: Duplicate email protection
test(
  "duplicate payment verification does not queue another email",
  async (t) => {
    const {
      details,
      state,
    } = setupMocks(t);

    await verifySubscriptionPayment(
      4,
      details
    );

    await verifySubscriptionPayment(
      4,
      details
    );

    assert.equal(
      state.emailEvents.length,
      1
    );

    assert.equal(
      state.subscriptionUpdates,
      1
    );

    assert.equal(
      state.invoices.length,
      1
    );
  }
);

// Test 13: Notification creation failure
test(
  "notification creation failure triggers transaction rollback",
  async (t) => {
    const {
      details,
      state,
    } = setupMocks(t, {
      failNotification: true,
    });

    await assert.rejects(
      verifySubscriptionPayment(
        4,
        details
      ),
      /Notification creation failed/
    );

    assert.equal(state.commits, 0);

    assert.equal(state.rollbacks, 1);

    assert.equal(
      state.emailEvents.length,
      0
    );
  }
);

// Test 14: Company ownership mismatch
test(
  "rejects payments linked to another company's subscription",
  async (t) => {
    const {
      details,
      state,
      subscription,
    } = setupMocks(t);

    subscription.company_id = 99;

    await assert.rejects(
      verifySubscriptionPayment(
        4,
        details
      ),
      /company ownership do not match/
    );

    assert.equal(state.commits, 0);

    assert.equal(state.rollbacks, 1);

    assert.equal(
      state.subscriptionUpdates,
      0
    );

    assert.equal(
      state.emailEvents.length,
      0
    );

    assert.equal(
      state.invoices.length,
      0
    );
  }
);