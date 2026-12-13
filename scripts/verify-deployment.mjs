// Exercises the Express app with a mocked database; no Atlas data is changed.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import express from "express";
import mongoose from "mongoose";
import User from "../models/User.js";
import Service from "../models/Services.js";

const originalListen = express.application.listen;
const originalConnect = mongoose.connect;
const originalFindById = User.findById;
const originalUserCount = User.countDocuments;
const originalServiceCount = Service.countDocuments;
const originalReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, "readyState");
const originalEnv = { ...process.env };
let readyState = 0;
let connectionAttempts = 0;
let failConnection = false;
let userRole = "customer";
let userBlocked = false;
let server;

try {
  process.env.MONGODB_URI = "mongodb://mock.invalid/wedplan";
  process.env.MONGODB_DIRECT_URI = "";
  process.env.BETTER_AUTH_SECRET = "deployment-test-secret-only";
  Object.defineProperty(mongoose.connection, "readyState", { configurable: true, get: () => readyState });
  mongoose.connect = async (uri, options) => {
    connectionAttempts++;
    assert.equal(uri, process.env.MONGODB_URI);
    assert.equal(options.dbName, "wedplan");
    assert.equal(options.serverSelectionTimeoutMS, 10000);
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (failConnection) throw new Error("Simulated database outage");
    readyState = 1;
    return mongoose;
  };
  User.findById = async () => ({ _id: "test-user", email: "test@example.test", role: userRole, isBlocked: userBlocked });
  User.countDocuments = async () => 1;
  Service.countDocuments = async () => 1;

  // Import the Vercel entry point without opening its normal local port.
  express.application.listen = () => undefined;
  const { default: app } = await import("../index.js");
  express.application.listen = originalListen;
  server = originalListen.call(app, 0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (path, options) => fetch(`${origin}${path}`, options);

  const preflight = await request("/services", { method: "OPTIONS", headers: {
    Origin: "https://wed-plan-frontend-two.vercel.app",
    "Access-Control-Request-Method": "GET",
    "Access-Control-Request-Headers": "authorization,content-type",
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  assert.equal(connectionAttempts, 0);

  const health = await Promise.all([request("/health"), request("/api/health")]);
  for (const response of health) {
    assert.equal(response.status, 200);
    assert.equal((await response.json()).database, "connected");
  }
  assert.equal(connectionAttempts, 1, "Cold requests must share one connection attempt");
  readyState = 0;
  assert.equal((await request("/health")).status, 200);
  assert.equal(connectionAttempts, 2, "A dropped connection must be retried");
  readyState = 0;
  failConnection = true;
  assert.equal((await request("/health")).status, 503);
  failConnection = false;
  assert.equal((await request("/health")).status, 200);
  assert.equal(connectionAttempts, 4, "Failed connections must allow another attempt");

  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const payload = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: "test-user", exp: Math.floor(Date.now() / 1000) + 60 })}`;
  const token = `${payload}.${createHmac("sha256", process.env.BETTER_AUTH_SECRET).update(payload).digest("base64url")}`;
  for (const path of ["/seed", "/api/seed"]) {
    assert.equal((await request(path, { method: "POST" })).status, 401);
    const options = { method: "POST", headers: { Authorization: `Bearer ${token}` } };
    userRole = "customer";
    assert.equal((await request(path, options)).status, 403);
    userRole = "admin";
    userBlocked = true;
    assert.equal((await request(path, options)).status, 403);
    userBlocked = false;
    const admin = await request(path, options);
    assert.equal(admin.status, 200);
    assert.match((await admin.json()).message, /already has data/);
  }
  console.log("Passed: CORS preflight, shared cold connection, reconnect, failure recovery, and seed authorization.");
} finally {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
  express.application.listen = originalListen;
  mongoose.connect = originalConnect;
  User.findById = originalFindById;
  User.countDocuments = originalUserCount;
  Service.countDocuments = originalServiceCount;
  if (originalReadyState) Object.defineProperty(mongoose.connection, "readyState", originalReadyState);
  else delete mongoose.connection.readyState;
  for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
  Object.assign(process.env, originalEnv);
}
