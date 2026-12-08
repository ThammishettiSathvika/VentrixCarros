const test = require("node:test");
const assert = require("node:assert/strict");

const {
  calculateSubscriptionExpiry,
} = require("../src/services/paymentService");

test("monthly subscription adds one month", () => {
  const start = new Date(2026, 11, 6);
  const expiry = calculateSubscriptionExpiry(
    start,
    "monthly"
  );

  assert.deepEqual(expiry, new Date(2027, 0, 6));
});

test("yearly subscription adds twelve months", () => {
  const start = new Date(2026, 11, 6);
  const expiry = calculateSubscriptionExpiry(
    start,
    "yearly"
  );

  assert.deepEqual(expiry, new Date(2027, 11, 6));
});

test("monthly subscription handles month-end dates", () => {
  const start = new Date(2027, 0, 31);
  const expiry = calculateSubscriptionExpiry(
    start,
    "monthly"
  );

  assert.deepEqual(expiry, new Date(2027, 1, 28));
});

test("yearly subscription handles leap-year dates", () => {
  const start = new Date(2028, 1, 29);
  const expiry = calculateSubscriptionExpiry(
    start,
    "yearly"
  );

  assert.deepEqual(expiry, new Date(2029, 1, 28));
});

test("rejects unsupported billing cycles", () => {
  assert.throws(
    () => calculateSubscriptionExpiry(
      new Date(),
      "weekly"
    ),
    /Unsupported subscription billing cycle/
  );
});

test("rejects invalid subscription dates", () => {
  assert.throws(
    () => calculateSubscriptionExpiry(
      "invalid-date",
      "monthly"
    ),
    /Invalid subscription start date/
  );
});

test("does not modify the original start date", () => {
  const start = new Date(2026, 11, 6);

  calculateSubscriptionExpiry(start, "yearly");

  assert.deepEqual(start, new Date(2026, 11, 6));
});