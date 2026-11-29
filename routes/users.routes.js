import express from 'express';
import {
  getAllUsers,
  getUserById,
  createOrUpdateUser,
  updateProfile,
  toggleUserBlock,
  seedDatabase,
} from '../controllers/users.controller.js';
import {
  verifyJWT,
  checkBlocked,
  verifyRole,
} from '../middleware/auth.middleware.js';
import { issueToken } from '../controllers/token.controller.js';

const router = express.Router();

// Token exchange — called after Better Auth sign-in to get a backend JWT
// Body: { email, betterAuthUserId }
router.post('/token', issueToken);

// List all users — admin only
router.get('/', verifyJWT, checkBlocked, verifyRole('admin'), getAllUsers);

// Seed endpoint — admin only (or disable in production)
router.post('/seed', verifyJWT, checkBlocked, verifyRole('admin'), seedDatabase);

// Get a user by ID — any authenticated user (profile view)
router.get('/:id', verifyJWT, checkBlocked, getUserById);

// Sync / create user on sign-up or social login — open (called server-side during registration)
router.post('/', createOrUpdateUser);

// Update own profile — authenticated user (controller enforces own record only unless admin)
router.patch('/:id', verifyJWT, checkBlocked, updateProfile);

// Block / unblock a user — admin only, cannot self-block
router.patch('/:id/block', verifyJWT, checkBlocked, verifyRole('admin'), toggleUserBlock);

export default router;
