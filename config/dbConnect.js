// const { Pool } = require("pg");

// require("dotenv").config();

// const pool = new Pool({
//   user: "postgres",
//   host: "localhost",
//   database: process.env.DBNAME,
//   password: process.env.DBPASSWORD,
//   port: 5432,
// });

// pool.query("SELECT 1", (err, result) => {
//   if (err) {
//     console.error("Error executing query:", err);
//   } else {
//     console.log("Connected to the PostgreSQL server");
//   }
// });
// module.exports = pool;

// PRODUCTION
const { Pool } = require("pg");
require("dotenv").config();

let pool;

if (process.env.NODE_ENV === "production") {
  // Render PostgreSQL
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
      rejectUnauthorized: false,
    },
  });
} else {
  // Local PostgreSQL
  pool = new Pool({
    user: process.env.DBUSER || "postgres",
    host: process.env.DBHOST || "localhost",
    database: process.env.DBNAME,
    password: process.env.DBPASSWORD,
    port: process.env.DBPORT || 5432,
  });
}

pool.query("SELECT 1", (err, result) => {
  if (err) {
    console.error("PostgreSQL connection error:", err);
  } else {
    console.log("Connected to PostgreSQL");
  }
});

module.exports = pool;
