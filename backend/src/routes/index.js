import { Router } from 'express';
import authRoutes from './auth.routes.js';
import healthRoutes from './health.routes.js';
import matchRoutes from './match.routes.js';
import simulatorRoutes from './simulator.routes.js';

const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/matches', matchRoutes);
router.use('/simulator', simulatorRoutes);

export default router;
