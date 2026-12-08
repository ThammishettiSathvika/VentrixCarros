
const { Op } = require("sequelize");

const User = require("../models/User");
const Subscription = require("../models/Subscription");

async function requireActiveSubscription(req, res, next) {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({
        success: false,
        message: "Authentication is required.",
      });
    }

    const user = await User.findByPk(req.user.id, {
      attributes: ["id", "company_id", "role"],
    });

    if (!user || !user.company_id) {
      return res.status(403).json({
        success: false,
        message: "A valid company account is required.",
      });
    }

    const now = new Date();

    const subscription = await Subscription.findOne({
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
      order: [["ends_at", "DESC"]],
    });

    if (!subscription) {
      return res.status(403).json({
        success: false,
        code: "ACTIVE_SUBSCRIPTION_REQUIRED",
        message:
          "Your subscription is inactive or expired. Please renew your plan to continue this operation.",
      });
    }

    req.subscription = subscription;
    next();
  } catch (error) {
    console.error("Subscription access check failed:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify your subscription access.",
    });
  }
}

module.exports = requireActiveSubscription;
