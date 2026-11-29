import crypto from 'node:crypto';
import User from '../models/User.js';

const getJwtSecret = () => {
  if (!process.env.BETTER_AUTH_SECRET) throw new Error('BETTER_AUTH_SECRET is not configured');
  return process.env.BETTER_AUTH_SECRET;
};

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function verifyHS256Token(token, secret) {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const data = `${headerB64}.${payloadB64}`;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(data)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const sigBuf = Buffer.from(signatureB64);
  const expectedBuf = Buffer.from(expectedSig);

  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    throw new Error('Invalid JWT signature');
  }

  const payload = JSON.parse(base64UrlDecode(payloadB64));
  if (payload.exp && Date.now() >= payload.exp * 1000) {
    throw new Error('JWT expired');
  }

  return payload;
}

async function resolveUserFromToken(token) {
  const payload = verifyHS256Token(token, getJwtSecret());
  const userId = payload.sub || payload.id;
  const email = payload.email?.toLowerCase();

  let dbUser = null;
  if (userId) {
    dbUser = await User.findById(userId);
  }
  if (!dbUser && email) {
    dbUser = await User.findOne({ email });
  }

  if (dbUser) {
    return {
      _id: dbUser._id,
      id: dbUser._id,
      email: dbUser.email,
      name: dbUser.name,
      role: dbUser.role,
      isBlocked: Boolean(dbUser.isBlocked),
      subscriptionPlan: dbUser.subscriptionPlan || 'free',
    };
  }
  throw new Error('User account no longer exists');
}

export const verifyJWT = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Unauthorized: Missing or invalid token' });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({ message: 'Unauthorized: Empty token' });
    }

    req.user = await resolveUserFromToken(token);
    return next();
  } catch (err) {
    return res.status(401).json({ message: 'Unauthorized: Invalid or expired token', error: err.message });
  }
};

export const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        req.user = await resolveUserFromToken(token);
      }
    }
  } catch {
    // Ignore invalid optional token and proceed as guest
  }
  return next();
};

export const checkBlocked = (req, res, next) => {
  if (req.user?.isBlocked) {
    return res.status(403).json({
      message: 'Forbidden: Your account has been blocked by an administrator.',
    });
  }
  return next();
};

export const verifyRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Unauthorized: Authentication required' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        message: `Forbidden: Requires ${allowedRoles.join(' or ')} role.`,
      });
    }
    return next();
  };
};
