const { Sequelize } = require("sequelize");
const fs = require("fs");

const useTls = String(process.env.DB_SSL).toLowerCase() === "true";

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    dialect: "mysql",
    logging: false,
    pool: {
      max: 20,
      min: 2,
      acquire: 30000,
      idle: 10000,
    },
    dialectOptions: useTls
      ? {
          ssl: {
            minVersion: "TLSv1.2",
            ca: fs.readFileSync(process.env.DB_SSL_CA, "utf8"),
            rejectUnauthorized: true,
          },
        }
      : {},
  }
);

module.exports = sequelize;