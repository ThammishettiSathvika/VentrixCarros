const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

const SubscriptionEmailEvent = sequelize.define(
  "SubscriptionEmailEvent",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    subscription_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: "subscriptions",
        key: "id",
      },
    },

    company_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: "companies",
        key: "id",
      },
    },

    payment_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: {
        model: "payments",
        key: "id",
      },
    },

    email_type: {
      type: DataTypes.ENUM(
        "subscription_expired",
        "renewal_successful"
      ),
      allowNull: false,
    },

    status: {
      type: DataTypes.ENUM(
        "queued",
        "sending",
        "sent",
        "failed",
        "blocked"
      ),
      allowNull: false,
      defaultValue: "queued",
    },

    idempotency_key: {
      type: DataTypes.CHAR(64),
      allowNull: false,
      unique: true,
    },

    recipient_email: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        isEmail: true,
      },
    },

    company_name: {
      type: DataTypes.STRING(150),
      allowNull: false,
    },

    plan_name: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },

    expiry_date: {
      type: DataTypes.DATE,
      allowNull: false,
    },

    provider_message_id: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },

    attempt_count: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },

    retryable: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },

    next_attempt_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    last_attempt_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    last_error: {
      type: DataTypes.STRING(1000),
      allowNull: true,
    },

    accepted_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },

  {
    tableName: "subscription_email_events",

    timestamps: true,

    underscored: true,

    indexes: [
      {
        fields: [
          "status",
          "next_attempt_at",
        ],
      },
      {
        fields: [
          "company_id",
          "status",
        ],
      },
      {
        fields: [
          "subscription_id",
          "email_type",
        ],
      },
    ],
  }
);

module.exports = SubscriptionEmailEvent;