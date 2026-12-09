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

import User from "./models/User.js";
import Service from "./models/Services.js";
import Booking from "./models/Bookings.js";
import Transaction from "./models/Transaction.js";
import { handleStripeWebhook } from "./controllers/transactions.controller.js";
import {
  INITIAL_USERS,
  INITIAL_SERVICES,
  INITIAL_BOOKINGS,
  INITIAL_TRANSACTIONS,
} from "./data/seedData.js";

dotenv.config();

const app = express();

// Enable CORS
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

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

// Do not let Mongoose buffer requests for several seconds while Atlas is
// unreachable. Clients get an explicit database-unavailable response instead.
const requireDatabase = (req, res, next) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      message: "Database unavailable",
      error: "MongoDB connection is not ready",
    });
  }
  return next();
};

app.use(
  [
    "/services",
    "/api/services",
    "/bookings",
    "/api/bookings",
    "/users",
    "/api/users",
    "/transactions",
    "/api/transactions",
    "/connect",
    "/api/connect",
    "/seed",
    "/api/seed",
  ],
  requireDatabase
);

// Seed endpoint
app.post(["/seed", "/api/seed"], seedDatabase);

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

// Auto-seed helper when DB connects
const autoSeedIfEmpty = async () => {
  try {
    const userCount = await User.countDocuments();
    const serviceCount = await Service.countDocuments();

    if (userCount === 0) {
      await User.insertMany(INITIAL_USERS);
      console.log("Auto-seeded initial users into MongoDB");
    }
    if (serviceCount === 0) {
      await Service.insertMany(INITIAL_SERVICES);
      console.log("Auto-seeded initial services into MongoDB");
    }
    const bookingCount = await Booking.countDocuments();
    if (bookingCount === 0) {
      await Booking.insertMany(INITIAL_BOOKINGS);
      console.log("Auto-seeded initial bookings into MongoDB");
    }
    const txnCount = await Transaction.countDocuments();
    if (txnCount === 0) {
      await Transaction.insertMany(INITIAL_TRANSACTIONS);
      console.log("Auto-seeded initial transactions into MongoDB");
    }
  } catch (err) {
    console.warn("Notice auto-seeding database:", err.message);
  }
};

const MONGO_URI = process.env.MONGODB_DIRECT_URI || process.env.MONGODB_URI;

if (!MONGO_URI) {
  console.error("MONGODB_URI is not configured. Database-backed routes will be unavailable.");
}

if (MONGO_URI) {
  mongoose
    .connect(MONGO_URI, {
      dbName: "wedplan",
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
    })
    .then(async () => {
      console.log("Connected to MongoDB Atlas (wedplan database)");
      await autoSeedIfEmpty();
    })
    .catch((err) => {
      console.error("MongoDB connection error:", err.message);
    });
}

const db = mongoose.connection;
db.on("error", (err) => {
  console.error("MongoDB runtime error:", err.message);
});

const PORT = process.env.PORT || 8000;
app.listen(PORT, () => {
  console.log(`WedPlan Express API server listening on http://localhost:${PORT}`);
});

export default app;
