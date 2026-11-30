const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

const Job = sequelize.define(
  "Job",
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
    title: {
      type: DataTypes.STRING(150),
      allowNull: false,
    },
    department: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    location: {
      type: DataTypes.STRING(150),
      allowNull: true,
    },
    job_type: {
      type: DataTypes.ENUM("full_time", "part_time", "contract", "internship"),
      allowNull: false,
      defaultValue: "full_time",
    },
    experience_required: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    salary_range: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    number_of_vacancies: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
      validate: {
        min: 1,
      },
    },
    skills: {
      type: DataTypes.JSON,
      allowNull: false,
      defaultValue: [],
    },
    qualification: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    screening_criteria: {
      type: DataTypes.JSON,
      allowNull: true,
    },
    status: {
      type: DataTypes.ENUM("draft", "active", "closed"),
      allowNull: false,
      defaultValue: "draft",
    },
  },
  {
    tableName: "jobs",
    timestamps: true,
    underscored: true,
  }
);

module.exports = Job;