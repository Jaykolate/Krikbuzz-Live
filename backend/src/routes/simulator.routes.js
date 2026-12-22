import { Router } from 'express';
import {
  handleGetSimulatorStatus,
  handleSimulatorTick,
  handleStartSimulator,
  handleStopSimulator,
} from '../controllers/simulator.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';

const router = Router();

router.get('/status', handleGetSimulatorStatus);
router.post('/start', authenticate, authorize('admin'), handleStartSimulator);
router.post('/stop', authenticate, authorize('admin'), handleStopSimulator);
router.post('/tick', authenticate, authorize('admin'), handleSimulatorTick);

export default router;
