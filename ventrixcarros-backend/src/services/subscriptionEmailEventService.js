const crypto = require("crypto");

const Company = require("../models/Company");
const Plan = require("../models/Plan");
const SubscriptionEmailEvent = require(
  "../models/SubscriptionEmailEvent"
);

// Generate a deterministic unique notification key
function generateIdempotencyKey(value) {
  return crypto
    .createHash("sha256")
    .update(value)
    .digest("hex");
}

// Create a subscription notification event
async function createSubscriptionEmailEvent({
  subscription,
  emailType,
  paymentId = null,
  transaction,
}) {
  if (!transaction) {
    throw new Error(
      "A database transaction is required."
    );
  }

  if (
    !subscription ||
    !subscription.id ||
    !subscription.company_id ||
    !subscription.plan_id
  ) {
    throw new Error(
      "Invalid subscription details."
    );
  }

  const allowedEmailTypes = [
    "subscription_expired",
    "renewal_successful",
  ];

  if (!allowedEmailTypes.includes(emailType)) {
    throw new Error(
      "Invalid subscription email type."
    );
  }

  if (
    emailType === "renewal_successful" &&
    !paymentId
  ) {
    throw new Error(
      "Payment ID is required for renewal confirmation."
    );
  }

  if (
    emailType === "subscription_expired" &&
    paymentId !== null
  ) {
    throw new Error(
      "Expiry notifications must not include a payment ID."
    );
  }

  if (
    emailType === "subscription_expired" &&
    subscription.status !== "expired"
  ) {
    throw new Error(
      "Subscription must be expired."
    );
  }

  if (
    emailType === "renewal_successful" &&
    subscription.status !== "active"
  ) {
    throw new Error(
      "Subscription must be active."
    );
  }

  if (!subscription.ends_at) {
    throw new Error(
      "Subscription expiry date is missing."
    );
  }

  const expiryDate = new Date(
    subscription.ends_at
  );

  if (Number.isNaN(expiryDate.getTime())) {
    throw new Error(
      "Invalid subscription expiry date."
    );
  }

  // Retrieve the respective company's registered details
  const company = await Company.findByPk(
    subscription.company_id,
    {
      transaction,
      attributes: [
        "id",
        "name",
        "email",
      ],
    }
  );

  if (!company || !company.email || !company.name) {
    throw new Error(
      "Registered company details are missing."
    );
  }

  // Retrieve the subscription plan
  const plan = await Plan.findByPk(
    subscription.plan_id,
    {
      transaction,
      attributes: [
        "id",
        "name",
      ],
    }
  );

  if (!plan || !plan.name) {
    throw new Error(
      "Subscription plan details are missing."
    );
  }

  // Generate a stable key for each notification
  let keySource;

  if (emailType === "subscription_expired") {
    keySource = [
      "subscription_expired",
      subscription.company_id,
      subscription.id,
      expiryDate.toISOString(),
    ].join(":");
  } else {
    keySource = [
      "renewal_successful",
      subscription.company_id,
      subscription.id,
      paymentId,
    ].join(":");
  }

  const idempotencyKey =
    generateIdempotencyKey(keySource);

  // Create the event only if it does not already exist
  const [event, created] =
    await SubscriptionEmailEvent.findOrCreate({
      where: {
        idempotency_key: idempotencyKey,
      },

      defaults: {
        subscription_id: subscription.id,

        company_id: subscription.company_id,

        payment_id: paymentId,

        email_type: emailType,

        status: "queued",

        recipient_email: company.email,

        company_name: company.name,

        plan_name: plan.name,

        expiry_date: expiryDate,

        attempt_count: 0,

        retryable: false,

        next_attempt_at: null,
      },

      transaction,
    });

  return {
    event,
    created,
  };
}

// Queue an expired subscription notification
async function queueSubscriptionExpiredEmail(
  subscription,
  transaction
) {
  return createSubscriptionEmailEvent({
    subscription,

    emailType: "subscription_expired",

    transaction,
  });
}

// Queue a successful renewal notification
async function queueSubscriptionRenewedEmail(
  subscription,
  paymentId,
  transaction
) {
  return createSubscriptionEmailEvent({
    subscription,

    emailType: "renewal_successful",

    paymentId,

    transaction,
  });
}

module.exports = {
  generateIdempotencyKey,
  createSubscriptionEmailEvent,
  queueSubscriptionExpiredEmail,
  queueSubscriptionRenewedEmail,
};