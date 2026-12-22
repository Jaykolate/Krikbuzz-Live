import { Router } from 'express';
import {
  getAdminStatus,
  getCurrentUser,
  login,
  signup,
  updateUserRole,
} from '../controllers/auth.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';

const router = Router();

router.post('/signup', signup);
router.post('/login', login);
router.get('/me', authenticate, getCurrentUser);
router.get('/admin/status', authenticate, authorize('admin'), getAdminStatus);
router.patch('/users/:id/role', authenticate, authorize('admin'), updateUserRole);

export default router;
