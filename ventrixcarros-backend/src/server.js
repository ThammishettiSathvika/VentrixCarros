require("dotenv").config();
const cron = require("node-cron");
const {
  sendUpcomingRenewalReminders,
} = require("./services/subscriptionReminderService");
const {
  expireSubscriptions,
} = require("./services/subscriptionService");
const {
  dispatchPendingApplicationEmails,
} = require("./services/applicationEmailDispatcher");
const {
  dispatchPendingSubscriptionEmails,
  isSubscriptionEmailEnabled,
} = require("./services/subscriptionEmailDispatcher");

const app = require("./app");
const sequelize = require("./config/database");
const User = require("./models/User");
const EmailChangeOtp = require("./models/EmailChangeOtp");
const Company = require("./models/Company");
const Job = require("./models/Job");
const Candidate = require("./models/Candidate");
const Application = require("./models/Application");
const Interview = require("./models/Interview");
const Shortlist = require("./models/Shortlist");
const Plan = require("./models/Plan");
const Subscription = require("./models/Subscription");
const Payment = require("./models/Payment");
const Invoice = require("./models/Invoice");
const LoginOtp = require("./models/LoginOtp");
const Message = require("./models/Message"); 
const SupportTicket = require("./models/SupportTicket");
const SupportQuery = require("./models/SupportQuery");
const CompanyInvitation = require("./models/CompanyInvitation");
const ActivityLog = require("./models/ActivityLog");
const PlatformSetting = require("./models/PlatformSetting");

User.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
});

Company.hasMany(User, {
  foreignKey: "company_id",
  as: "users",
});
User.hasMany(EmailChangeOtp, {
  foreignKey: "user_id",
  as: "emailChangeOtps",
});

EmailChangeOtp.belongsTo(User, {
  foreignKey: "user_id",
  as: "user",
});
Company.hasMany(Job, {
  foreignKey: "company_id",
  as: "jobs",
});

Job.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
});
User.hasOne(Candidate, {
  foreignKey: "user_id",
  as: "candidateProfile",
});
Company.hasMany(CompanyInvitation, {
  foreignKey: "company_id",
  as: "invitations",
});

CompanyInvitation.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
});

User.hasMany(CompanyInvitation, {
  foreignKey: "invited_by",
  as: "sentCompanyInvitations",
});

CompanyInvitation.belongsTo(User, {
  foreignKey: "invited_by",
  as: "inviter",
});

Candidate.belongsTo(User, {
  foreignKey: "user_id",
  as: "user",
});
Job.hasMany(Application, {
  foreignKey: "job_id",
  as: "applications",
});

Application.belongsTo(Job, {
  foreignKey: "job_id",
  as: "job",
});

Candidate.hasMany(Application, {
  foreignKey: "candidate_id",
  as: "applications",
});

Application.belongsTo(Candidate, {
  foreignKey: "candidate_id",
  as: "candidate",
});

Company.hasMany(Application, {
  foreignKey: "company_id",
  as: "applications",
});

Application.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
});
Application.hasMany(Interview, {
  foreignKey: "application_id",
  as: "interviews",
});

Interview.belongsTo(Application, {
  foreignKey: "application_id",
  as: "application",
});

Candidate.hasMany(Interview, {
  foreignKey: "candidate_id",
  as: "interviews",
});

Interview.belongsTo(Candidate, {
  foreignKey: "candidate_id",
  as: "candidate",
});

Company.hasMany(Interview, {
  foreignKey: "company_id",
  as: "interviews",
});

Interview.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
});
Candidate.hasMany(Shortlist, {
  foreignKey: "candidate_id",
  as: "shortlistEntries",
});

Shortlist.belongsTo(Candidate, {
  foreignKey: "candidate_id",
  as: "candidate",
});

Job.hasMany(Shortlist, {
  foreignKey: "job_id",
  as: "shortlistEntries",
});

Shortlist.belongsTo(Job, {
  foreignKey: "job_id",
  as: "job",
});

Company.hasMany(Shortlist, {
  foreignKey: "company_id",
  as: "shortlistEntries",
});

Shortlist.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
});

User.hasMany(Shortlist, {
  foreignKey: "added_by",
  as: "shortlistAdditions",
});
Company.hasMany(Message, {
  foreignKey: "company_id",
  as: "messages",
});

Message.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
});

Candidate.hasMany(Message, {
  foreignKey: "candidate_id",
  as: "messages",
});

Message.belongsTo(Candidate, {
  foreignKey: "candidate_id",
  as: "candidate",
});

User.hasMany(Message, {
  foreignKey: "sender_user_id",
  as: "sentMessages",
});
User.hasMany(ActivityLog, {
  foreignKey: "admin_id",
  as: "activityLogs",
});

ActivityLog.belongsTo(User, {
  foreignKey: "admin_id",
  as: "admin",
});

Message.belongsTo(User, {
  foreignKey: "sender_user_id",
  as: "sender",
});

Shortlist.belongsTo(User, {
  foreignKey: "added_by",
  as: "addedBy",
});
Plan.hasMany(Subscription, {
  foreignKey: "plan_id",
  as: "subscriptions",
});
Subscription.belongsTo(Plan, {
  foreignKey: "plan_id",
  as: "plan",
});

Company.hasMany(Subscription, {
  foreignKey: "company_id",
  as: "subscriptions",
});
Subscription.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
});

Company.hasMany(Payment, {
  foreignKey: "company_id",
  as: "payments",
});
Payment.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
});

Subscription.hasMany(Payment, {
  foreignKey: "subscription_id",
  as: "payments",
});
Payment.belongsTo(Subscription, {
  foreignKey: "subscription_id",
  as: "subscription",
});

Company.hasMany(Invoice, {
  foreignKey: "company_id",
  as: "invoices",
});
Invoice.belongsTo(Company, {
  foreignKey: "company_id",
  as: "company",
});

Subscription.hasMany(Invoice, {
  foreignKey: "subscription_id",
  as: "invoices",
});
Invoice.belongsTo(Subscription, {
  foreignKey: "subscription_id",
  as: "subscription",
});

Payment.hasMany(Invoice, {
  foreignKey: "payment_id",
  as: "invoices",
});
Invoice.belongsTo(Payment, {
  foreignKey: "payment_id",
  as: "payment",
});
User.hasMany(LoginOtp, {
  foreignKey: "user_id",
  as: "loginOtps",
});

LoginOtp.belongsTo(User, {
  foreignKey: "user_id",
  as: "user",
});

const port = Number(process.env.PORT || 5000);

// Prevent overlapping subscription expiry checks
let isExpiryCheckRunning = false;

// Run automatic subscription expiry check
async function runSubscriptionExpiryCheck() {
  if (isExpiryCheckRunning) {
    return;
  }

  isExpiryCheckRunning = true;

  try {
    await expireSubscriptions();
  } catch (error) {
    console.error(
      "Subscription expiry scheduler error:",
      error
    );
  } finally {
    isExpiryCheckRunning = false;
  }
}
async function start() {
  try {
    await sequelize.authenticate();
    await sequelize.sync();
    console.log("MySQL connection established.");
    // Enable automatic expiry only when explicitly configured
if (process.env.ENABLE_SUBSCRIPTION_EXPIRY === "true") {
  // Check expired subscriptions when the server starts
  await runSubscriptionExpiryCheck();

  // Check expired subscriptions every minute
  cron.schedule("* * * * *", async () => {
    await runSubscriptionExpiryCheck();
  });

  console.log("Automatic subscription expiry scheduler started.");
}

    cron.schedule(
      "0 9 * * *",
      async () => {
        console.log("Starting daily subscription reminder check...");

        try {
          await sendUpcomingRenewalReminders();
        } catch (error) {
          console.error("Subscription reminder scheduler error:", error);
        }
      },
      {
        timezone: "Asia/Kolkata",
      }
    );

    cron.schedule("* * * * *", async () => {
      try {
        const result = await dispatchPendingApplicationEmails();
        if (result.processed) {
          console.log(
            `Automated application email batch processed: ${result.processed}.`
          );
        }
      } catch (error) {
        console.error("Automated application email scheduler error:", error);
      }
    });

    // Automatic subscription email notification scheduler
if (isSubscriptionEmailEnabled()) {
  cron.schedule(
    "* * * * *",
    async () => {
      try {
        const result =
          await dispatchPendingSubscriptionEmails();

        if (result.processed) {
          console.log(
            `Subscription email batch processed: ${result.processed}.`
          );

          console.log(
            `Sent: ${result.sent}, Failed: ${result.failed}, Blocked: ${result.blocked}, Skipped: ${result.skipped}, Errors: ${result.errors}`
          );
        }
      } catch (error) {
        console.error(
          "Subscription email scheduler error:",
          error
        );
      }
    },
    {
      timezone: "Asia/Kolkata",
    }
  );

  console.log(
    "Automatic subscription email scheduler started."
  );
} else {
  console.log(
    "Automatic subscription email scheduler is disabled."
  );
}

    console.log("Subscription and application email schedulers started.");

    app.listen(port, () => {
      console.log(`API listening at http://localhost:${port}`);
    });
  } catch (error) {
    console.error("Unable to start the API:", error);
    process.exit(1);
  }
}

start();