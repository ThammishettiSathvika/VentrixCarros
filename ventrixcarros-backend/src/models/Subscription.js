const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

const Subscription = sequelize.define(
  "Subscription",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    company_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: "companies",
        key: "id",
      },
    },
    plan_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: "plans",
        key: "id",
      },
    },
    status: {
      type: DataTypes.ENUM("pending", "active", "cancelled", "expired"),
      allowNull: false,
      defaultValue: "pending",
    },
    starts_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    ends_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
        renewal_reminder_sent_for: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },
  },
  {
    tableName: "subscriptions",
    timestamps: true,
    underscored: true,
  }
);

module.exports = Subscription;