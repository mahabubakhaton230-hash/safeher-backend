
const mysql = require("mysql2/promise");
const fs = require("fs");
const path = require("path");

const required = ["DB_HOST", "DB_USER", "DB_NAME"];

for (const key of required) {
  if (!process.env[key]) {
    throw new Error(`${key} is missing in backend/.env`);
  }
}

const caPath = path.resolve(__dirname, process.env.DB_SSL_CA || "./isrgrootx1.pem");

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 4000),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: {
    ca: fs.readFileSync(caPath),
    rejectUnauthorized: true,
  },
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_CONNECTION_LIMIT || 10),
  queueLimit: 0,
  timezone: "Z",
  decimalNumbers: true,
  charset: "utf8mb4",
});

async function testConnection() {
  const connection = await pool.getConnection();
  try {
    await connection.query("SELECT 1");
  } finally {
    connection.release();
  }
}

module.exports = { pool, testConnection };
