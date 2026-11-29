import express from 'express';
import {
  getAllServices,
  getServiceById,
  createService,
  updateService,
  deleteService,
  toggleServiceActive,
  updateServiceStatus,
} from '../controllers/services.controller.js';
import {
  verifyJWT,
  optionalAuth,
  checkBlocked,
  verifyRole,
} from '../middleware/auth.middleware.js';

const router = express.Router();

// Public browse — authenticated users see more (vendors see own+approved, admins see all)
router.get('/', optionalAuth, getAllServices);

// Get single service — public (details page, no auth required)
router.get('/:id', optionalAuth, getServiceById);

// Create service — vendors only (blocked vendors cannot create)
router.post('/', verifyJWT, checkBlocked, verifyRole('vendor'), createService);

// Update service details — vendor (own service) or admin
router.put('/:id', verifyJWT, checkBlocked, verifyRole('vendor', 'admin'), updateService);
router.patch('/:id', verifyJWT, checkBlocked, verifyRole('vendor', 'admin'), updateService);

// Toggle active status — vendor (own) or admin
router.patch('/:id/toggle-active', verifyJWT, checkBlocked, verifyRole('vendor', 'admin'), toggleServiceActive);

// Approve / reject service — admin only
router.patch('/:id/status', verifyJWT, checkBlocked, verifyRole('admin'), updateServiceStatus);

// Delete service — vendor (own) or admin
router.delete('/:id', verifyJWT, checkBlocked, verifyRole('vendor', 'admin'), deleteService);

export default router;
