require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { testConnection, pool } = require("./config/db");

const app = express();
const allowedOrigins = (process.env.CLIENT_URL || "").split(",").map(v => v.trim()).filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin not allowed by CORS"));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
}));
app.use(express.json({ limit: "2mb" }));
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.url}`);
  next();
});

app.get("/", (req, res) => res.json({ success: true, message: "Women Safety System Backend is running with MySQL" }));
app.get("/api/health", async (req, res) => {
  try {
    await testConnection();
    res.json({ success: true, status: "OK", database: "MySQL connected" });
  } catch (error) {
    res.status(503).json({ success: false, status: "ERROR", database: "MySQL disconnected", message: error.message });
  }
});

app.use("/api/auth", require("./routes/auth"));
app.use("/api/emergency", require("./routes/emergency"));
app.use("/api/contacts", require("./routes/contacts"));

app.use((req, res) => res.status(404).json({ message: "API route not found" }));
app.use((err, req, res, next) => {
  console.error("Unhandled server error:", err);
  res.status(500).json({ message: "Internal server error" });
});

async function startServer() {
  try {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      throw new Error("JWT_SECRET must be set to a random string of at least 32 characters");
    }
    await testConnection();
    console.log("MySQL connected successfully!");
    const port = Number(process.env.PORT || 5000);
    const host = process.env.HOST || "0.0.0.0";
    const server = app.listen(port, host, () => {
      console.log(`SafeHer backend listening on ${host}:${port}`);
      console.log(`Health check: http://localhost:${port}/api/health`);
    });
    const shutdown = async () => {
      console.log("Shutting down SafeHer backend...");
      server.close(async () => {
        await pool.end();
        process.exit(0);
      });
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  } catch (error) {
    console.error("Backend startup failed:", error.message);
    process.exit(1);
  }
}

startServer();
