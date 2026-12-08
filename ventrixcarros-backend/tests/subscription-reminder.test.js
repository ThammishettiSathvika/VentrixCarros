const test = require("node:test");
const assert = require("node:assert/strict");
const { Op } = require("sequelize");

process.env.RESEND_API_KEY = "test_api_key";
process.env.RESEND_FROM_EMAIL = "test@example.com";

const Subscription = require("../src/models/Subscription");
const Company = require("../src/models/Company");
const Plan = require("../src/models/Plan");

const {
  sendUpcomingRenewalReminders,
} = require("../src/services/subscriptionReminderService");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;

  t.after(() => {
    target[key] = original;
  });
}

// Calculate the expected reminder date in IST
function getTargetDate() {
  const offset = 5.5 * 60 * 60 * 1000;
  const now = new Date(Date.now() + offset);

  const target = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 3
    )
  );

  return {
    date: target.toISOString().slice(0, 10),

    start: new Date(target.getTime() - offset),

    end: new Date(
      target.getTime() - offset + 86400000 - 1
    ),
  };
}

// Create a simulated company subscription
function createSubscription(options = {}) {
  const target = getTargetDate();

  const subscription = {
    id: options.id || 12,

    status: "active",

    ends_at: new Date(
      target.start.getTime() + 12 * 60 * 60 * 1000
    ),

    renewal_reminder_sent_for: null,

    company: {
      id: options.companyId || 20,
      name: options.companyName || "ABC Technologies",
      email: options.email || "abc@example.com",
    },

    plan: {
      name: options.planName || "Premium",
    },

    update: async (values) => {
      Object.assign(subscription, values);
      return subscription;
    },
  };

  return subscription;
}

// Mock database queries and email delivery
function setupMocks(t, subscriptions, options = {}) {
  const state = {
    query: null,
    emails: [],
    requests: [],
  };

  replace(
    Subscription,
    "findAll",
    async (query) => {
      state.query = query;

      const targetDate =
        query.where[Op.or][1]
          .renewal_reminder_sent_for[Op.ne];

      return subscriptions.filter((subscription) => {
        const [start, end] =
          query.where.ends_at[Op.between];

        return (
          subscription.status === query.where.status &&
          subscription.ends_at >= start &&
          subscription.ends_at <= end &&
          subscription.renewal_reminder_sent_for !== targetDate
        );
      });
    },
    t
  );

  replace(globalThis, "fetch", async (url, request) => {
    const payload = JSON.parse(request.body);

    state.requests.push({
      url,
      headers: request.headers,
      payload,
    });

    if (options.failEmail) {
      return {
        ok: false,
        status: 500,
        json: async () => ({
          message: "Simulated email provider failure",
        }),
      };
    }

    state.emails.push(payload);

    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: "mock_email_" + state.emails.length,
      }),
    };
  }, t);

  return state;
}

// Test 1: Correct three-day reminder date
test("reminder query selects subscriptions expiring in three days IST", async (t) => {
  const expected = getTargetDate();

  const state = setupMocks(t, []);

  await sendUpcomingRenewalReminders();

  assert.equal(state.query.where.status, "active");

  assert.deepEqual(
    state.query.where.ends_at[Op.between],
    [expected.start, expected.end]
  );

  assert.equal(
    state.query.where[Op.or][1]
      .renewal_reminder_sent_for[Op.ne],
    expected.date
  );
});

// Test 2: Correct company associations
test("reminder query retrieves registered company and plan details", async (t) => {
  const state = setupMocks(t, []);

  await sendUpcomingRenewalReminders();

  const companyInclude = state.query.include.find(
    (item) => item.as === "company"
  );

  const planInclude = state.query.include.find(
    (item) => item.as === "plan"
  );

  assert.equal(companyInclude.model, Company);

  assert.deepEqual(
    companyInclude.attributes,
    ["id", "name", "email"]
  );

  assert.equal(planInclude.model, Plan);

  assert.deepEqual(
    planInclude.attributes,
    ["name"]
  );
});

// Test 3: Correct registered email address
test("reminder is sent to the registered company email", async (t) => {
  const subscription = createSubscription();

  const state = setupMocks(t, [subscription]);

  await sendUpcomingRenewalReminders();

  assert.equal(state.emails.length, 1);

  assert.deepEqual(
    state.emails[0].to,
    ["abc@example.com"]
  );

  assert.ok(
    state.emails[0].subject.includes("ABC Technologies")
  );

  assert.ok(
    state.emails[0].text.includes("Premium")
  );

  assert.ok(
    state.emails[0].html.includes("ABC Technologies")
  );
});

// Test 4: Different companies receive their own details
test("multiple companies receive separate personalized reminders", async (t) => {
  const first = createSubscription({
    id: 12,
    companyId: 20,
    companyName: "ABC Technologies",
    email: "abc@example.com",
    planName: "Premium",
  });

  const second = createSubscription({
    id: 25,
    companyId: 30,
    companyName: "XYZ Solutions",
    email: "xyz@example.com",
    planName: "Basic",
  });

  const state = setupMocks(t, [first, second]);

  await sendUpcomingRenewalReminders();

  assert.equal(state.emails.length, 2);

  assert.deepEqual(
    state.emails[0].to,
    ["abc@example.com"]
  );

  assert.deepEqual(
    state.emails[1].to,
    ["xyz@example.com"]
  );

  assert.ok(
    state.emails[0].subject.includes("ABC Technologies")
  );

  assert.ok(
    state.emails[1].subject.includes("XYZ Solutions")
  );

  assert.ok(
    state.emails[0].text.includes("Premium")
  );

  assert.ok(
    state.emails[1].text.includes("Basic")
  );

  assert.ok(
    !state.emails[0].text.includes("XYZ Solutions")
  );

  assert.ok(
    !state.emails[1].text.includes("ABC Technologies")
  );
});

// Test 5: Unique idempotency key
test("reminder uses subscription-specific idempotency key", async (t) => {
  const subscription = createSubscription({
    id: 12,
  });

  const state = setupMocks(t, [subscription]);

  await sendUpcomingRenewalReminders();

  const targetDate = getTargetDate().date;

  assert.equal(
    state.requests[0].headers["Idempotency-Key"],
    `subscription-reminder-12-${targetDate}`
  );
});

// Test 6: Successful reminder updates tracking date
test("successful reminder records the expiry date", async (t) => {
  const subscription = createSubscription();

  setupMocks(t, [subscription]);

  await sendUpcomingRenewalReminders();

  assert.equal(
    subscription.renewal_reminder_sent_for,
    getTargetDate().date
  );
});

// Test 7: Prevent repeated reminder delivery
test("running the reminder twice does not send another email", async (t) => {
  const subscription = createSubscription();

  const state = setupMocks(t, [subscription]);

  await sendUpcomingRenewalReminders();
  await sendUpcomingRenewalReminders();

  assert.equal(state.emails.length, 1);
});

// Test 8: Missing company email
test("subscription without company email is skipped", async (t) => {
  const subscription = createSubscription();

  subscription.company.email = null;

  const state = setupMocks(t, [subscription]);

  await sendUpcomingRenewalReminders();

  assert.equal(state.requests.length, 0);

  assert.equal(
    subscription.renewal_reminder_sent_for,
    null
  );
});

// Test 9: Missing subscription plan
test("subscription without a plan is skipped", async (t) => {
  const subscription = createSubscription();

  subscription.plan = null;

  const state = setupMocks(t, [subscription]);

  await sendUpcomingRenewalReminders();

  assert.equal(state.requests.length, 0);
});

// Test 10: Email provider failure
test("failed email does not mark reminder as sent", async (t) => {
  const subscription = createSubscription();

  const state = setupMocks(t, [subscription], {
    failEmail: true,
  });

  await sendUpcomingRenewalReminders();

  assert.equal(state.requests.length, 1);
  assert.equal(state.emails.length, 0);

  assert.equal(
    subscription.renewal_reminder_sent_for,
    null
  );
});

// Test 11: Expired subscriptions are excluded
test("expired subscriptions do not receive upcoming renewal reminders", async (t) => {
  const subscription = createSubscription();

  subscription.status = "expired";

  const state = setupMocks(t, [subscription]);

  await sendUpcomingRenewalReminders();

  assert.equal(state.requests.length, 0);
});

// Test 12: Subscriptions outside reminder date are excluded
test("subscriptions outside the three-day window are skipped", async (t) => {
  const subscription = createSubscription();

  subscription.ends_at = new Date(
    getTargetDate().start.getTime() + 86400000
  );

  const state = setupMocks(t, [subscription]);

  await sendUpcomingRenewalReminders();

  assert.equal(state.requests.length, 0);
});