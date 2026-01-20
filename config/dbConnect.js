const { Pool } = require("pg");

require("dotenv").config();

const pool = new Pool({
  user: "postgres",
  host: "localhost",
  database: process.env.DBNAME,
  password: process.env.DBPASSWORD,
  port: 5432,
});

pool.query("SELECT 1", (err, result) => {
  if (err) {
    console.error("Error executing query:", err);
  } else {
    console.log("Connected to the PostgreSQL server");
  }
});
module.exports = pool;
