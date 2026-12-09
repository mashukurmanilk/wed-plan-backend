/**
 * token.controller.js
 *
 * Issues a signed HS256 JWT for the requesting user so the browser can include
 * it in subsequent Express API requests as `Authorization: Bearer <token>`.
 *
 * Called from POST /users/token right after a successful Better Auth sign-in.
 * We trust the email provided because Better Auth already authenticated the
 * user; we look up the Mongoose record to embed the correct role and ID.
 */

import crypto from 'node:crypto';
import mongoose from 'mongoose';
import User from '../models/User.js';

const JWT_EXPIRY_SECONDS = 60 * 60 * 24 * 7; // 7 days

function base64UrlEncode(str) {
  return Buffer.from(str)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function signHS256(payload, secret) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = crypto
    .createHmac('sha256', secret)
    .update(data)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${data}.${sig}`;
}

/**
 * POST /users/token
 * Body: { email: string, betterAuthUserId?: string, sessionToken: string }
 * Returns: { token: string, user: { _id, email, name, role, subscriptionPlan } }
 */
export const issueToken = async (req, res) => {
  try {
    const { email, betterAuthUserId, sessionToken } = req.body ?? {};

    if (!email || !betterAuthUserId || !sessionToken) {
      return res.status(400).json({ message: 'A valid Better Auth session is required' });
    }

    const authUser = await mongoose.connection.collection('user').findOne({ email: email.toLowerCase() });
    if (!authUser || String(authUser._id) !== betterAuthUserId) {
      return res.status(401).json({ message: 'Better Auth session does not match this account' });
    }
    // Better Auth's Mongo adapter stores userId as ObjectId by default but
    // returns a string to the browser. Support existing string IDs as well.
    const authSession = await mongoose.connection.collection('session').findOne({
      token: sessionToken,
      userId: { $in: [authUser._id, betterAuthUserId] },
      expiresAt: { $gt: new Date() },
    });
    if (!authSession) return res.status(401).json({ message: 'Better Auth session is invalid or expired' });
    if (!authUser || String(authUser._id) !== String(authSession.userId) || authUser.email?.toLowerCase() !== email.toLowerCase()) {
      return res.status(401).json({ message: 'Better Auth session does not match this account' });
    }

    const dbUser = await User.findOne({ email: email.toLowerCase() });
    if (!dbUser) {
      return res.status(404).json({ message: 'User not found. Please register first.' });
    }

    // A seeded business record alone must never grant administrative access.
    // Admin status must also be granted to the authenticated Better Auth identity.
    if (dbUser.role === 'admin' && authUser.role !== 'admin') {
      return res.status(403).json({ message: 'Administrator access has not been provisioned for this account.' });
    }
    const activePlan = dbUser.subscriptionPlan === 'premium' && dbUser.stripeSubscriptionId
      ? 'premium'
      : 'free';

    if (dbUser.isBlocked) {
      return res.status(403).json({ message: 'Account is blocked by administrator.' });
    }

    const secret = process.env.BETTER_AUTH_SECRET;
    if (!secret) return res.status(500).json({ message: 'Authentication is not configured' });
    const now = Math.floor(Date.now() / 1000);

    const payload = {
      sub: String(dbUser._id),
      id: String(dbUser._id),
      email: dbUser.email,
      name: dbUser.name,
      role: dbUser.role,
      subscriptionPlan: activePlan,
      isBlocked: Boolean(dbUser.isBlocked),
      betterAuthUserId: betterAuthUserId || null,
      iat: now,
      exp: now + JWT_EXPIRY_SECONDS,
    };

    const token = signHS256(payload, secret);

    return res.status(200).json({
      token,
      user: {
        _id: String(dbUser._id),
        email: dbUser.email,
        name: dbUser.name,
        role: dbUser.role,
        subscriptionPlan: activePlan,
        isBlocked: Boolean(dbUser.isBlocked),
        businessName: dbUser.businessName || null,
        image: dbUser.image || null,
        stripeCustomerId: dbUser.stripeCustomerId || null,
        phone: dbUser.phone || null,
        bio: dbUser.bio || null,
        createdAt: dbUser.createdAt,
        updatedAt: dbUser.updatedAt,
      },
    });
  } catch (err) {
    console.error('[token.controller] issueToken error:', err);
    return res.status(500).json({ message: 'Internal server error', error: err.message });
  }
};
