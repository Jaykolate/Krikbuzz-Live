import { Router } from 'express';
import {
  handleCreateMatch,
  handleGetMatch,
  handleGetMatchBalls,
  handleListMatches,
  handleRecordBall,
} from '../controllers/match.controller.js';
import {
  handleGetLeaderboard,
  handleGetMatchPredictions,
  handleGetMyPredictions,
  handleSubmitPrediction,
} from '../controllers/prediction.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';

const router = Router();

router.get('/', handleListMatches);
router.get('/:matchId', handleGetMatch);
router.get('/:matchId/balls', handleGetMatchBalls);

router.post('/', authenticate, authorize('admin'), handleCreateMatch);
router.post('/:matchId/balls', authenticate, authorize('admin'), handleRecordBall);

// Predictions & Leaderboard (Phase 6)
router.get('/:matchId/predictions', handleGetMatchPredictions);
router.get('/:matchId/predictions/me', authenticate, handleGetMyPredictions);
router.post('/:matchId/predictions', authenticate, handleSubmitPrediction);
router.get('/:matchId/leaderboard', handleGetLeaderboard);

export default router;
