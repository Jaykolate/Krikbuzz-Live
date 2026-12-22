import { Router } from 'express';
import { handleAskMatch } from '../controllers/ai.controller.js';
import {
  handleGetChatMessages,
  handlePostChatMessage,
} from '../controllers/chat.controller.js';
import {
  handleCreateMatch,
  handleGetMatch,
  handleGetMatchBalls,
  handleListMatches,
  handleRecordBall,
  handleSimulateMatchBall,
} from '../controllers/match.controller.js';
import {
  handleGetLeaderboard,
  handleGetMatchPredictions,
  handleGetMyPredictions,
  handleSubmitPrediction,
} from '../controllers/prediction.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { chatRateLimiter } from '../middleware/rateLimit.middleware.js';

const router = Router();

router.get('/', handleListMatches);
router.get('/:matchId', handleGetMatch);
router.get('/:matchId/balls', handleGetMatchBalls);

router.post('/', authenticate, authorize('admin'), handleCreateMatch);
router.post('/:matchId/balls', authenticate, authorize('admin'), handleRecordBall);
router.post('/:matchId/simulate', authenticate, authorize('admin'), handleSimulateMatchBall);

// Predictions & Leaderboard (Phase 6)
router.get('/:matchId/predictions', handleGetMatchPredictions);
router.get('/:matchId/predictions/me', authenticate, handleGetMyPredictions);
router.post('/:matchId/predictions', authenticate, handleSubmitPrediction);
router.get('/:matchId/leaderboard', handleGetLeaderboard);

// Fan Chat (Phase 7)
router.get('/:matchId/chat', handleGetChatMessages);
router.post('/:matchId/chat', authenticate, chatRateLimiter, handlePostChatMessage);

// AI Ask the Match (Phase 8)
router.post('/:matchId/ask', handleAskMatch);

export default router;
