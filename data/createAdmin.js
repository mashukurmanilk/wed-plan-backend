import { setServers } from 'node:dns/promises';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(here, '..', '.env') });
try { setServers(['1.1.1.1', '8.8.8.8']); } catch {}

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
const name = process.env.ADMIN_NAME || 'WedPlan Administrator';
const frontendUrl = process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
const frontendOrigin = new URL(frontendUrl).origin;

const authRequestHeaders = {
  'Content-Type': 'application/json',
  // Better Auth validates browser origins on sign-up/sign-in requests.
  Origin: frontendOrigin,
};

async function run() {
  if (!process.env.MONGODB_URI || !email || !password) {
    throw new Error('Set MONGODB_URI, ADMIN_EMAIL, and ADMIN_PASSWORD in the backend .env before provisioning.');
  }
  if (password.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters.');
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'wedplan' });
  try {
    const User = (await import('../models/User.js')).default;
    const signup = await fetch(`${frontendUrl}/api/auth/sign-up/email`, {
      method: 'POST', headers: authRequestHeaders,
      body: JSON.stringify({ email, password, name }),
    });
    const body = await signup.json().catch(() => ({}));
    const alreadyExists = signup.status === 409 || signup.status === 422 || body.code === 'USER_ALREADY_EXISTS' || /already|exists/i.test(body.message || '');
    if (!signup.ok && !alreadyExists) {
      const reason = body.message || body.error || signup.statusText;
      throw new Error(`Better Auth signup failed (${signup.status}): ${reason || 'check the frontend server logs and auth origin configuration.'}`);
    }

    const authUsers = mongoose.connection.collection('user');
    const authUser = await authUsers.findOne({ email });
    if (!authUser) throw new Error('Better Auth user was not found after signup.');
    if (alreadyExists) {
      const verified = await fetch(`${frontendUrl}/api/auth/sign-in/email`, {
        method: 'POST', headers: authRequestHeaders,
        body: JSON.stringify({ email, password }),
      });
      if (!verified.ok) throw new Error('This email already exists; the supplied admin password did not authenticate that account.');
    }
    await authUsers.updateOne({ _id: authUser._id }, { $set: { role: 'admin' } });
    await User.findOneAndUpdate(
      { email },
      { $set: { name, email, role: 'admin', isBlocked: false, subscriptionPlan: 'free', updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } },
      { upsert: true, new: true }
    );
    console.log(`Admin account ready for ${email}. Sign in at ${frontendUrl}/auth/signin.`);
  } finally {
    await mongoose.disconnect();
  }
}

run().catch((error) => { console.error('Admin provisioning failed:', error.message); process.exitCode = 1; });
