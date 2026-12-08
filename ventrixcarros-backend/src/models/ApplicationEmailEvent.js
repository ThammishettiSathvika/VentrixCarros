const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

const ApplicationEmailEvent = sequelize.define(
  "ApplicationEmailEvent",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    application_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    company_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    job_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    requested_by: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    email_type: {
      type: DataTypes.ENUM("shortlisted", "rejected", "selected"),
      allowNull: false,
    },
    status: {
      type: DataTypes.ENUM("queued", "sending", "sent", "failed", "blocked"),
      allowNull: false,
      defaultValue: "queued",
    },
    idempotency_key: {
      type: DataTypes.CHAR(64),
      allowNull: false,
      unique: true,
    },
    recipient_email: {
      type: DataTypes.STRING(254),
      allowNull: true,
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
    delivery_status: {
      type: DataTypes.ENUM(
        "pending",
        "delivered",
        "bounced",
        "complained",
        "failed",
        "unknown"
      ),
      allowNull: false,
      defaultValue: "pending",
    },
    delivery_event_id: {
      type: DataTypes.STRING(255),
      allowNull: true,
      unique: true,
    },
    delivery_event_type: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    delivery_received_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    tableName: "application_email_events",
    timestamps: true,
    underscored: true,
    indexes: [
      { fields: ["company_id", "status", "next_attempt_at"] },
      { fields: ["application_id", "email_type"] },
    ],
  }
);

module.exports = ApplicationEmailEvent;
