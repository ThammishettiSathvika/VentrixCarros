
const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

const SupportQuery = sequelize.define(
  "SupportQuery",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    ticket_number: {
  type: DataTypes.STRING(30),
  allowNull: true,
  unique: true,
},
user_id: {
  type: DataTypes.INTEGER,
  allowNull: true,
},
category: {
  type: DataTypes.STRING(100),
  allowNull: true,
},
    customer_name: {
      type: DataTypes.STRING(150),
      allowNull: false,
    },
    phone_number: {
      type: DataTypes.STRING(20),
      allowNull: false,
    },
    email: {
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
    subject: {
      type: DataTypes.STRING(200),
      allowNull: false,
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    priority: {
      type: DataTypes.ENUM("low", "medium", "high"),
      allowNull: false,
      defaultValue: "medium",
    },
    department: {
      type: DataTypes.STRING(100),
      allowNull: false,
      defaultValue: "General Support",
    },
    status: {
      type: DataTypes.ENUM(
        "new",
        "contacted",
        "follow_up",
        "converted",
        "closed"
      ),
      allowNull: false,
      defaultValue: "new",
    },
    call_notes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    follow_up_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    assigned_to: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    support_ticket_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
  },
  {
    tableName: "support_queries",
    timestamps: true,
    underscored: true,
  }
);

module.exports = SupportQuery;
