import express from "express";
import mongoose from "mongoose";
import dotenv from "dotenv";
import cors from "cors";

import serviceRoutes from "./routes/services.routes.js";
import bookingRoutes from "./routes/bookings.routes.js";
import userRoutes from "./routes/users.routes.js";
import transactionRoutes from "./routes/transactions.routes.js";
import connectRoutes from "./routes/connect.routes.js";
import { seedDatabase } from "./controllers/users.controller.js";
import { verifyJWT, checkBlocked, verifyRole } from "./middleware/auth.middleware.js";
import { handleStripeWebhook } from "./controllers/transactions.controller.js";

dotenv.config();

const app = express();
let databasePromise;

// Enable CORS
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// Preflight requests finish in CORS above, even when Atlas is unavailable.
// All other requests, including Stripe webhooks, await a shared connection.
app.use(async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      const uri = process.env.MONGODB_DIRECT_URI || process.env.MONGODB_URI;
      if (!uri) throw new Error("MONGODB_URI is not configured");

      if (!databasePromise) {
        databasePromise = mongoose.connect(uri, {
          dbName: "wedplan",
          serverSelectionTimeoutMS: 10000,
          connectTimeoutMS: 10000,
        }).finally(() => {
          // Permit a fresh attempt after a failure or a later disconnection.
          databasePromise = undefined;
        });
      }
      await databasePromise;
    }
    return next();
  } catch (error) {
    console.error("MongoDB connection failed:", error.message);
    return res.status(503).json({ message: "Database unavailable" });
  }
});

// Stripe needs the exact request bytes for signature verification.
app.post(["/api/transactions/webhook", "/transactions/webhook"], express.raw({ type: "application/json" }), handleStripeWebhook);
app.use(express.json());

// Health check endpoints
app.get(["/health", "/api/health"], (req, res) => {
  const databaseConnected = mongoose.connection.readyState === 1;
  return res.status(200).json({
    status: "ok",
    database: databaseConnected ? "connected" : "connecting/disconnected",
    timestamp: new Date().toISOString(),
  });
});

// Seeding can replace data and requires an active administrator account.
app.post(["/seed", "/api/seed"], verifyJWT, checkBlocked, verifyRole("admin"), seedDatabase);

// Resource routes (both prefixed and non-prefixed for maximum compatibility)
app.use("/services", serviceRoutes);
app.use("/api/services", serviceRoutes);

app.use("/bookings", bookingRoutes);
app.use("/api/bookings", bookingRoutes);

app.use("/users", userRoutes);
app.use("/api/users", userRoutes);

app.use("/transactions", transactionRoutes);
app.use("/api/transactions", transactionRoutes);
app.use("/connect", connectRoutes);
app.use("/api/connect", connectRoutes);

const db = mongoose.connection;
db.on("error", (err) => {
  console.error("MongoDB runtime error:", err.message);
});

const PORT = process.env.PORT || 8000;
app.listen(PORT, () => {
  console.log(`WedPlan Express API server listening on http://localhost:${PORT}`);
});

export default app;
