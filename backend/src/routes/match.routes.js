import { Router } from 'express';
import {
  handleCreateMatch,
  handleGetMatch,
  handleGetMatchBalls,
  handleListMatches,
  handleRecordBall,
} from '../controllers/match.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';

const router = Router();

router.get('/', handleListMatches);
router.get('/:matchId', handleGetMatch);
router.get('/:matchId/balls', handleGetMatchBalls);

router.post('/', authenticate, authorize('admin'), handleCreateMatch);
router.post('/:matchId/balls', authenticate, authorize('admin'), handleRecordBall);

export default router;
