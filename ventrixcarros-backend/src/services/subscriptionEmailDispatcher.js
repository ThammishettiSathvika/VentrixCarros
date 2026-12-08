const { Op, literal } = require("sequelize");

const Company = require("../models/Company");
const Subscription = require("../models/Subscription");
const Payment = require("../models/Payment");

const SubscriptionEmailEvent = require(
  "../models/SubscriptionEmailEvent"
);

const emailService = require("./emailService");

// Dispatcher configuration
const BATCH_LIMIT = 25;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 60 * 1000;
const STALE_SEND_MINUTES = 15;
const RETRY_WINDOW_MS = 60 * 60 * 1000;

let isDispatcherRunning = false;

// Enable only when explicitly configured
function isSubscriptionEmailEnabled() {
  return (
    process.env.NODE_ENV !== "test" &&
    process.env.ENABLE_SUBSCRIPTION_EMAILS === "true"
  );
}

// Format expiry date in India Standard Time
function formatExpiryDate(value) {
  const date = new Date(value);

  if (!value || Number.isNaN(date.getTime())) {
    throw new Error("Invalid subscription expiry date.");
  }

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

// Limit stored error messages
function errorMessage(error) {
  return String(
    error?.message || "Subscription email could not be sent."
  ).slice(0, 1000);
}

// Check whether another retry is permitted
function isWithinRetryWindow(event, now) {
  const createdAt = new Date(event.created_at).getTime();

  return (
    Number.isFinite(createdAt) &&
    now.getTime() - createdAt < RETRY_WINDOW_MS
  );
}

// Recover interrupted sending events
async function recoverStaleEvents(now) {
  const staleBefore = new Date(
    now.getTime() - STALE_SEND_MINUTES * 60 * 1000
  );

  const retryWindowStart = new Date(
    now.getTime() - RETRY_WINDOW_MS
  );

  // Recover recent interrupted sends using the same key
  await SubscriptionEmailEvent.update(
    {
      status: "failed",
      retryable: true,
      next_attempt_at: now,
      last_error:
        "Interrupted send recovered. Retry uses the same idempotency key.",
    },
    {
      where: {
        status: "sending",

        last_attempt_at: {
          [Op.lt]: staleBefore,
        },

        attempt_count: {
          [Op.lt]: MAX_ATTEMPTS,
        },

        created_at: {
          [Op.gt]: retryWindowStart,
        },
      },
    }
  );

  // Stop automatic retries for remaining interrupted sends
  await SubscriptionEmailEvent.update(
    {
      status: "failed",
      retryable: false,
      next_attempt_at: null,
      last_error:
        "Interrupted send requires manual review before another attempt.",
    },
    {
      where: {
        status: "sending",

        last_attempt_at: {
          [Op.lt]: staleBefore,
        },
      },
    }
  );
}

// Update only the currently claimed attempt
async function finishEvent(event, values) {
  const [updated] = await SubscriptionEmailEvent.update(
    values,
    {
      where: {
        id: event.id,
        status: "sending",
        attempt_count: event.attempt_count,
      },
    }
  );

  return updated > 0;
}

// Block invalid or outdated notifications
async function setEventBlocked(event, reason) {
  const updated = await finishEvent(event, {
    status: "blocked",
    retryable: false,
    next_attempt_at: null,
    last_error: reason,
  });

  return {
    id: event.id,
    status: updated ? "blocked" : "skipped",
    reason,
  };
}

// Verify company and subscription ownership
async function validateEvent(event) {
  const company = await Company.findByPk(
    event.company_id,
    {
      attributes: ["id", "name", "email"],
    }
  );

  if (!company || !company.email) {
    return "Registered company email is unavailable.";
  }

  // Never send to an outdated registered email address
  if (
    company.email.trim() !==
    event.recipient_email.trim()
  ) {
    return "Registered company email changed after notification creation.";
  }

  const subscription = await Subscription.findOne({
    where: {
      id: event.subscription_id,
      company_id: event.company_id,
    },
  });

  if (!subscription) {
    return "Company subscription is unavailable.";
  }

  const now = new Date();

  // Validate expiry notifications
  if (event.email_type === "subscription_expired") {
    if (subscription.status !== "expired") {
      return "Subscription is no longer expired.";
    }

    const currentExpiry = new Date(
      subscription.ends_at
    ).getTime();

    const eventExpiry = new Date(
      event.expiry_date
    ).getTime();

    if (
      !subscription.ends_at ||
      !Number.isFinite(currentExpiry) ||
      currentExpiry !== eventExpiry ||
      currentExpiry > now.getTime()
    ) {
      return "Subscription expiry details have changed.";
    }

    // Check whether the company has another active plan
    const activeSubscription =
      await Subscription.findOne({
        where: {
          company_id: event.company_id,

          status: "active",

          starts_at: {
            [Op.lte]: now,
          },

          ends_at: {
            [Op.gt]: now,
          },
        },
      });

    if (activeSubscription) {
      return "Company already has an active subscription.";
    }

    return null;
  }

  // Validate successful renewal notifications
  if (event.email_type === "renewal_successful") {
    if (!event.payment_id) {
      return "Renewal payment ID is missing.";
    }

    const payment = await Payment.findOne({
      where: {
        id: event.payment_id,

        company_id: event.company_id,

        subscription_id: event.subscription_id,

        status: "paid",
      },
    });

    if (!payment) {
      return "Verified company payment is unavailable.";
    }

    // Avoid outdated confirmation emails
    if (
      subscription.status !== "active" ||
      !subscription.ends_at ||
      new Date(subscription.ends_at) <= now
    ) {
      return "Subscription is no longer active.";
    }

    if (
      new Date(subscription.ends_at).getTime() !==
      new Date(event.expiry_date).getTime()
    ) {
      return "Subscription details changed after this payment.";
    }

    return null;
  }

  return "Unsupported subscription email type.";
}

// Process an individual queued event
async function dispatchEvent(queuedEvent) {
  const now = new Date();

  const retrying = queuedEvent.status === "failed";

  // Stop retries outside the configured retry window
  if (
    retrying &&
    !isWithinRetryWindow(queuedEvent, now)
  ) {
    await SubscriptionEmailEvent.update(
      {
        retryable: false,
        next_attempt_at: null,
        last_error:
          "Automatic retry window expired. Manual review required.",
      },
      {
        where: {
          id: queuedEvent.id,
          status: "failed",
          attempt_count: queuedEvent.attempt_count,
        },
      }
    );

    return {
      id: queuedEvent.id,
      status: "skipped",
    };
  }

  // Atomically claim the event
  const claimWhere = {
    id: queuedEvent.id,

    status: queuedEvent.status,

    attempt_count: {
      [Op.lt]: MAX_ATTEMPTS,
    },

    ...(retrying
      ? {
          retryable: true,

          next_attempt_at: {
            [Op.lte]: now,
          },
        }
      : {}),
  };

  const [claimed] =
    await SubscriptionEmailEvent.update(
      {
        status: "sending",

        attempt_count: literal(
          "attempt_count + 1"
        ),

        last_attempt_at: now,

        next_attempt_at: null,

        last_error: null,
      },
      {
        where: claimWhere,
      }
    );

  // Another dispatcher may have claimed this event
  if (!claimed) {
    return {
      id: queuedEvent.id,
      status: "skipped",
    };
  }

  const event =
    await SubscriptionEmailEvent.findByPk(
      queuedEvent.id
    );

  if (!event || event.status !== "sending") {
    return {
      id: queuedEvent.id,
      status: "skipped",
    };
  }

  let providerResult;

  try {
    // Verify company, subscription and payment
    const blockedReason = await validateEvent(event);

    if (blockedReason) {
      return await setEventBlocked(
        event,
        blockedReason
      );
    }

    const expiryDate = formatExpiryDate(
      event.expiry_date
    );

    // Send expiry notification
    if (
      event.email_type === "subscription_expired"
    ) {
      providerResult =
        await emailService.sendSubscriptionExpiredEmail(
          event.recipient_email,
          event.company_name,
          event.plan_name,
          expiryDate,
          event.idempotency_key
        );
    }

    // Send successful renewal notification
    if (
      event.email_type === "renewal_successful"
    ) {
      providerResult =
        await emailService.sendSubscriptionRenewedEmail(
          event.recipient_email,
          event.company_name,
          event.plan_name,
          expiryDate,
          event.idempotency_key
        );
    }

    if (providerResult?.accepted !== true) {
      const error = new Error(
        "Email provider did not confirm acceptance."
      );

      error.retryable = false;

      throw error;
    }
  } catch (error) {
    const attempts =
      Number(event.attempt_count) || 1;

    const retryable =
      error.retryable === true &&
      attempts < MAX_ATTEMPTS &&
      isWithinRetryWindow(event, new Date());

    const delay =
      RETRY_DELAY_MS *
      2 ** Math.max(0, attempts - 1);

    const updated = await finishEvent(event, {
      status: "failed",

      retryable,

      next_attempt_at: retryable
        ? new Date(Date.now() + delay)
        : null,

      last_error: errorMessage(error),
    });

    console.error(
      `Subscription email failed for event ${event.id} (attempt ${attempts}).`
    );

    return {
      id: event.id,

      status: updated ? "failed" : "skipped",

      retryable,
    };
  }

  // Record successful provider acceptance
  const updated = await finishEvent(event, {
    status: "sent",

    provider_message_id:
      providerResult.providerMessageId || null,

    accepted_at: new Date(),

    retryable: false,

    next_attempt_at: null,

    last_error: null,
  });

  if (updated) {
    console.log(
      `Subscription email accepted for event ${event.id}.`
    );
  }

  return {
    id: event.id,
    status: updated ? "sent" : "skipped",
  };
}

// Process pending subscription notifications
async function dispatchPendingSubscriptionEmails() {
  if (!isSubscriptionEmailEnabled()) {
    return {
      processed: 0,
      skipped: true,
      reason: "subscription_emails_disabled",
    };
  }

  // Prevent overlapping runs in the same process
  if (isDispatcherRunning) {
    return {
      processed: 0,
      skipped: true,
      reason: "dispatcher_already_running",
    };
  }

  isDispatcherRunning = true;

  try {
    const now = new Date();

    await recoverStaleEvents(now);

    const events =
      await SubscriptionEmailEvent.findAll({
        where: {
          [Op.or]: [
            {
              status: "queued",

              attempt_count: {
                [Op.lt]: MAX_ATTEMPTS,
              },
            },

            {
              status: "failed",

              retryable: true,

              attempt_count: {
                [Op.lt]: MAX_ATTEMPTS,
              },

              next_attempt_at: {
                [Op.lte]: now,
              },
            },
          ],
        },

        order: [["created_at", "ASC"]],

        limit: BATCH_LIMIT,
      });

    const results = [];

    for (const event of events) {
      try {
        results.push(
          await dispatchEvent(event)
        );
      } catch (error) {
        console.error(
          `Subscription dispatcher error for event ${event.id}:`,
          errorMessage(error)
        );

        results.push({
          id: event.id,
          status: "error",
        });
      }
    }

    return {
      processed: results.length,

      sent: results.filter(
        (result) => result.status === "sent"
      ).length,

      failed: results.filter(
        (result) => result.status === "failed"
      ).length,

      blocked: results.filter(
        (result) => result.status === "blocked"
      ).length,

      skipped: results.filter(
        (result) => result.status === "skipped"
      ).length,

      errors: results.filter(
        (result) => result.status === "error"
      ).length,
    };
  } finally {
    isDispatcherRunning = false;
  }
}

module.exports = {
  dispatchPendingSubscriptionEmails,
  isSubscriptionEmailEnabled,
  formatExpiryDate,
};