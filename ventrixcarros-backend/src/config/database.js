const { Sequelize } = require("sequelize");
const fs = require("fs");

const useTls = String(process.env.DB_SSL).toLowerCase() === "true";

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST,
<<<<<<< HEAD
    port: Number(process.env.DB_PORT || 24946),
=======
    port: Number(process.env.DB_PORT || 3306),
>>>>>>> 2a3a652 (Update company app)
    dialect: "mysql",
    logging: false,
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
