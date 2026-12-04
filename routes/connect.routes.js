import express from 'express';
import { createConnectAccountLink, getConnectStatus } from '../controllers/connect.controller.js';
import { verifyJWT, checkBlocked, verifyRole } from '../middleware/auth.middleware.js';

const router = express.Router();
router.use(verifyJWT, checkBlocked, verifyRole('vendor'));
router.get('/status', getConnectStatus);
router.post('/account-link', createConnectAccountLink);

export default router;
