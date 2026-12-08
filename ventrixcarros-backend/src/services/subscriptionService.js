const { Op } = require("sequelize");

const sequelize = require("../config/database");

const Plan = require("../models/Plan");
const Subscription = require("../models/Subscription");
const User = require("../models/User");

const subscriptionEmailEventService = require(
  "./subscriptionEmailEventService"
);

// Retrieve the company's current active subscription
async function getCurrentSubscription(userId) {
  const user = await User.findByPk(userId);

  if (!user || !user.company_id) {
    const error = new Error(
      "Your account is not linked to a company."
    );

    error.status = 403;

    throw error;
  }

  const now = new Date();

  return Subscription.findOne({
    where: {
      company_id: user.company_id,

      status: "active",

      starts_at: {
        [Op.lte]: now,
      },

      ends_at: {
        [Op.gt]: now,
      },
    },

    include: [
      {
        model: Plan,

        as: "plan",

        attributes: [
          "id",
          "name",
          "slug",
          "price",
          "currency",
          "billing_cycle",
        ],
      },
    ],

    order: [["ends_at", "DESC"]],
  });
}

// Automatically expire subscriptions and queue notifications
async function expireSubscriptions() {
  const now = new Date();

  // Find subscriptions that have reached their expiry date
  const subscriptions = await Subscription.findAll({
    where: {
      status: "active",

      ends_at: {
        [Op.lte]: now,
      },
    },

    attributes: ["id"],

    order: [["id", "ASC"]],
  });

  let expiredCount = 0;

  const failures = [];

  for (const candidate of subscriptions) {
    try {
      const expired = await sequelize.transaction(
        async (transaction) => {
          // Lock and recheck the subscription before updating
          const subscription = await Subscription.findOne({
            where: {
              id: candidate.id,

              status: "active",

              ends_at: {
                [Op.lte]: now,
              },
            },

            transaction,

            lock: transaction.LOCK.UPDATE,
          });

          // Subscription may have been renewed already
          if (!subscription) {
            return false;
          }

          // Mark the subscription as expired
          await subscription.update(
            {
              status: "expired",
            },
            {
              transaction,
            }
          );

          // Queue the expiry notification in the same transaction
          await subscriptionEmailEventService
            .queueSubscriptionExpiredEmail(
              subscription,
              transaction
            );

          return true;
        }
      );

      if (expired) {
        expiredCount++;
      }
    } catch (error) {
      failures.push(candidate.id);

      console.error(
        `Subscription expiry failed for subscription ${candidate.id}:`,
        error.message
      );
    }
  }

  if (expiredCount > 0) {
    console.log(
      `${expiredCount} subscription(s) automatically expired.`
    );
  }

  if (failures.length > 0) {
    console.error(
      `${failures.length} subscription expiry operation(s) failed.`
    );

    const error = new Error(
      "One or more subscription expiry operations failed."
    );

    error.expiredCount = expiredCount;
    error.failedSubscriptionIds = failures;

    throw error;
  }

  return expiredCount;
}

module.exports = {
  getCurrentSubscription,
  expireSubscriptions,
};