import express from 'express';
import {
  getAllTransactions,
  createCheckoutSession,
  createBillingPortalSession,
  createBookingCheckoutSession,
} from '../controllers/transactions.controller.js';
import {
  verifyJWT,
  checkBlocked,
  verifyRole,
} from '../middleware/auth.middleware.js';

const router = express.Router();

// List transactions — vendors (own) or admin (all); controller enforces the filter
router.get('/', verifyJWT, checkBlocked, verifyRole('vendor', 'admin'), getAllTransactions);

// Stripe webhook is mounted before express.json() in index.js, since Stripe signs raw bytes.
// Checkout identity is always taken from the verified backend JWT.
router.post('/checkout-session', verifyJWT, checkBlocked, verifyRole('vendor'), createCheckoutSession);
router.post('/billing-portal', verifyJWT, checkBlocked, verifyRole('vendor'), createBillingPortalSession);
router.post('/bookings/:id/checkout-session', verifyJWT, checkBlocked, verifyRole('customer'), createBookingCheckoutSession);

export default router;
