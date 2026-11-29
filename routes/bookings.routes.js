import express from 'express';
import {
  getAllBookings,
  getBookingById,
  createBooking,
  updateBookingStatus,
  cancelBooking,
  deleteBooking,
} from '../controllers/bookings.controller.js';
import {
  verifyJWT,
  checkBlocked,
  verifyRole,
} from '../middleware/auth.middleware.js';

const router = express.Router();

// List bookings — any authenticated user (controller filters by role)
router.get('/', verifyJWT, checkBlocked, getAllBookings);

// Get single booking — any authenticated user (controller enforces ownership)
router.get('/:id', verifyJWT, checkBlocked, getBookingById);

// Create booking — customers only (blocked customers cannot book)
router.post('/', verifyJWT, checkBlocked, verifyRole('customer'), createBooking);

// Accept / reject a booking request — vendors only
router.patch('/:id/status', verifyJWT, checkBlocked, verifyRole('vendor'), updateBookingStatus);

// Cancel a booking — customer (own booking)
router.patch('/:id/cancel', verifyJWT, checkBlocked, verifyRole('customer'), cancelBooking);

// Hard-delete a booking — admin only
router.delete('/:id', verifyJWT, checkBlocked, verifyRole('admin'), deleteBooking);

export default router;
