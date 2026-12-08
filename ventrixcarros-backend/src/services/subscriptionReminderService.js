
const { Op } = require("sequelize");

const Subscription = require("../models/Subscription");
const Company = require("../models/Company");
const Plan = require("../models/Plan");
const { sendRenewalReminderEmail } = require("./emailService");

async function sendUpcomingRenewalReminders() {
    // Calculate the date exactly 3 days ahead using India Standard Time.
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const nowInIST = new Date(Date.now() + IST_OFFSET_MS);

  const targetDateInIST = new Date(
    Date.UTC(
      nowInIST.getUTCFullYear(),
      nowInIST.getUTCMonth(),
      nowInIST.getUTCDate() + 3
    )
  );

  const year = targetDateInIST.getUTCFullYear();
  const month = String(targetDateInIST.getUTCMonth() + 1).padStart(2, "0");
  const day = String(targetDateInIST.getUTCDate()).padStart(2, "0");

  const targetDate = `${year}-${month}-${day}`;

  // Convert IST midnight boundaries to UTC for the database query.
  const startOfTargetDay = new Date(
    targetDateInIST.getTime() - IST_OFFSET_MS
  );

  const endOfTargetDay = new Date(
    startOfTargetDay.getTime() + 24 * 60 * 60 * 1000 - 1
  );

  const subscriptions = await Subscription.findAll({
    where: {
      status: "active",
      ends_at: {
        [Op.between]: [startOfTargetDay, endOfTargetDay],
      },
      [Op.or]: [
        { renewal_reminder_sent_for: null },
        {
          renewal_reminder_sent_for: {
            [Op.ne]: targetDate,
          },
        },
      ],
    },
    include: [
      {
        model: Company,
        as: "company",
        attributes: ["id", "name", "email"],
      },
      {
        model: Plan,
        as: "plan",
        attributes: ["name"],
      },
    ],
  });

  for (const subscription of subscriptions) {
    const company = subscription.company;
    const plan = subscription.plan;

    if (!company?.email || !plan) {
      console.warn(
        `Skipping subscription ${subscription.id}: company email or plan is missing.`
      );
      continue;
    }

    try {
      const expiryDate = new Date(subscription.ends_at).toLocaleDateString(
        "en-IN",
        {
          day: "2-digit",
          month: "long",
          year: "numeric",
          timeZone: "Asia/Kolkata",
        }
      );

      // Generate a unique key for this subscription reminder
const idempotencyKey =
  `subscription-reminder-${subscription.id}-${targetDate}`;

// Send the reminder to the registered company email
await sendRenewalReminderEmail(
  company.email,
  company.name,
  plan.name,
  expiryDate,
  idempotencyKey
);

      // Record the expiry date for which the reminder was sent.
      await subscription.update({
        renewal_reminder_sent_for: targetDate,
      });

      console.log(
        `Renewal reminder sent to ${company.email} for subscription ${subscription.id}.`
      );
    } catch (error) {
      console.error(
        `Renewal reminder failed for subscription ${subscription.id}:`,
        error.message
      );
    }
  }

  console.log(
    `Subscription reminder check completed. ${subscriptions.length} subscription(s) found.`
  );
}

module.exports = {
  sendUpcomingRenewalReminders,
};
