import { Ball } from '../models/ball.model.js';
import { Innings } from '../models/innings.model.js';
import { LeaderboardEntry } from '../models/leaderboard.model.js';
import { Match } from '../models/match.model.js';
import { Prediction } from '../models/prediction.model.js';
import { matchEvents } from './matchEvents.js';

const createHttpError = (statusCode, name, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.name = name;
  return err;
};

/**
 * Computes points earned for a single over prediction.
 * Runs accuracy: exact=10, off by 1=6, off by 2=4, off by 3..4=2, else=0.
 * Wicket bonus: +3 if predictedWicket matches whether any wicket fell in the over.
 */
export const calculatePredictionPoints = ({
  predictedRuns,
  predictedWicket,
  actualRuns,
  actualWickets,
}) => {
  const diff = Math.abs(predictedRuns - actualRuns);
  let runPoints = 0;

  if (diff === 0) runPoints = 10;
  else if (diff === 1) runPoints = 6;
  else if (diff === 2) runPoints = 4;
  else if (diff <= 4) runPoints = 2;

  const actualHadWicket = actualWickets > 0;
  const wicketHit = Boolean(predictedWicket) === actualHadWicket;
  const wicketPoints = wicketHit ? 3 : 0;

  return {
    points: runPoints + wicketPoints,
    exactHit: diff === 0,
    wicketHit,
  };
};

export const getLeaderboard = async (matchId, limit = 50) => {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const entries = await LeaderboardEntry.find({ matchId })
    .sort({ totalPoints: -1, exactHits: -1, wicketHits: -1, lastUpdatedAt: 1 })
    .limit(safeLimit)
    .lean();

  return entries.map((entry, idx) => ({
    rank: idx + 1,
    id: entry._id.toString(),
    matchId: entry.matchId,
    userId: entry.userId.toString(),
    userName: entry.userName,
    totalPoints: entry.totalPoints,
    predictionsCount: entry.predictionsCount,
    exactHits: entry.exactHits,
    wicketHits: entry.wicketHits,
    lastUpdatedAt: entry.lastUpdatedAt,
  }));
};

export const getOverLockState = async (match, inningsNumber, over) => {
  if (match.status === 'completed') {
    return { locked: true, reason: 'Match is completed.' };
  }

  if (over < 0 || over >= match.oversLimit) {
    return {
      locked: true,
      reason: `Over must be between 0 and ${match.oversLimit - 1}.`,
    };
  }

  if (inningsNumber < match.currentInningsNumber) {
    return { locked: true, reason: 'Innings has already ended.' };
  }

  if (inningsNumber === 2 && match.currentInningsNumber === 1 && match.status !== 'innings_break') {
    return { locked: false, reason: null };
  }

  const innings = await Innings.findOne({ matchId: match.matchId, inningsNumber }).lean();
  if (!innings) {
    // 2nd innings not yet started during innings_break is still open.
    return { locked: false, reason: null };
  }

  if (innings.status === 'completed') {
    return { locked: true, reason: 'Innings has already completed.' };
  }

  // Lock once at least one delivery (legal or illegal) has been recorded in this over.
  const currentOver = Math.floor((innings.legalBalls || 0) / 6);
  if (over < currentOver) {
    return { locked: true, reason: `Over ${over + 1} has already completed.` };
  }

  if (over === currentOver) {
    const ballInOver = await Ball.exists({ matchId: match.matchId, inningsNumber, over });
    if (ballInOver) {
      return {
        locked: true,
        reason: `Predictions for over ${over + 1} are locked because the over has begun.`,
      };
    }
  }

  return { locked: false, reason: null };
};

export const submitPrediction = async ({
  matchId,
  user,
  inningsNumber,
  over,
  predictedRuns,
  predictedWicket = false,
}) => {
  const match = await Match.findOne({ matchId });
  if (!match) {
    throw createHttpError(404, 'NotFoundError', `Match '${matchId}' not found.`);
  }

  const targetInnings =
    inningsNumber !== undefined
      ? Number(inningsNumber)
      : match.status === 'innings_break' && match.currentInningsNumber === 1
        ? 2
        : match.currentInningsNumber;

  if (targetInnings !== 1 && targetInnings !== 2) {
    throw createHttpError(400, 'ValidationError', 'inningsNumber must be 1 or 2.');
  }

  const parsedOver = Number(over);
  if (!Number.isInteger(parsedOver) || parsedOver < 0 || parsedOver >= match.oversLimit) {
    throw createHttpError(
      400,
      'ValidationError',
      `over must be an integer between 0 and ${match.oversLimit - 1}.`
    );
  }

  const parsedRuns = Number(predictedRuns);
  if (!Number.isInteger(parsedRuns) || parsedRuns < 0 || parsedRuns > 36) {
    throw createHttpError(
      400,
      'ValidationError',
      'predictedRuns must be an integer between 0 and 36.'
    );
  }

  const lockState = await getOverLockState(match, targetInnings, parsedOver);
  if (lockState.locked) {
    throw createHttpError(409, 'ConflictError', lockState.reason);
  }

  const cycle = match.cycle || 1;
  const existing = await Prediction.findOne({
    matchId,
    cycle,
    inningsNumber: targetInnings,
    over: parsedOver,
    userId: user._id,
  });

  if (existing) {
    throw createHttpError(
      409,
      'ConflictError',
      'You have already submitted a prediction for this over.'
    );
  }

  const prediction = await Prediction.create({
    matchId,
    cycle,
    inningsNumber: targetInnings,
    over: parsedOver,
    userId: user._id,
    userName: user.name,
    predictedRuns: parsedRuns,
    predictedWicket: Boolean(predictedWicket),
  });

  return prediction.toJSON();
};

export const getUserPredictions = async (matchId, userId) => {
  const match = await Match.findOne({ matchId }).select('matchId cycle').lean();
  if (!match) {
    throw createHttpError(404, 'NotFoundError', `Match '${matchId}' not found.`);
  }

  const predictions = await Prediction.find({
    matchId,
    cycle: match.cycle || 1,
    userId,
  })
    .sort({ inningsNumber: 1, over: 1 })
    .lean();

  return predictions.map(({ _id, __v, userId: uid, ...rest }) => ({
    id: _id.toString(),
    userId: uid.toString(),
    ...rest,
  }));
};

export const getMatchPredictions = async (matchId, { inningsNumber = null, over = null } = {}) => {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw createHttpError(404, 'NotFoundError', `Match '${matchId}' not found.`);
  }

  const cycle = match.cycle || 1;
  const filter = { matchId, cycle };
  if (inningsNumber === 1 || inningsNumber === 2) {
    filter.inningsNumber = inningsNumber;
  }
  if (Number.isInteger(over) && over >= 0) {
    filter.over = over;
  }

  const predictions = await Prediction.find(filter)
    .sort({ inningsNumber: 1, over: 1, createdAt: 1 })
    .lean();

  const currentInnings = await Innings.findOne({
    matchId,
    inningsNumber: match.currentInningsNumber,
  }).lean();

  let openOver = null;
  let openInningsNumber = match.currentInningsNumber;

  if (match.status === 'completed') {
    openOver = null;
  } else if (match.status === 'innings_break' && match.currentInningsNumber === 1) {
    openInningsNumber = 2;
    openOver = 0;
  } else if (currentInnings) {
    const candidateOver = Math.floor((currentInnings.legalBalls || 0) / 6);
    const hasBallInCandidate = await Ball.exists({
      matchId,
      inningsNumber: match.currentInningsNumber,
      over: candidateOver,
    });
    const nextOver = hasBallInCandidate ? candidateOver + 1 : candidateOver;
    openOver = nextOver < match.oversLimit ? nextOver : null;
  }

  return {
    matchId,
    cycle,
    openInningsNumber,
    openOver,
    predictions: predictions.map(({ _id, __v, userId: uid, ...rest }) => ({
      id: _id.toString(),
      userId: uid.toString(),
      ...rest,
    })),
  };
};

/**
 * Scores all pending predictions for a completed over idempotently and updates the leaderboard.
 */
export const scoreOverPredictions = async ({ matchId, cycle, inningsNumber, over }) => {
  const pending = await Prediction.find({
    matchId,
    cycle,
    inningsNumber,
    over,
    status: 'pending',
  }).lean();

  if (pending.length === 0) {
    return { scoredCount: 0, leaderboard: null };
  }

  const overBalls = await Ball.find({ matchId, inningsNumber, over }).lean();
  const actualRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
  const actualWickets = overBalls.reduce((sum, b) => sum + (b.isWicket ? 1 : 0), 0);
  const now = new Date();

  let scoredCount = 0;

  for (const pred of pending) {
    const { points, exactHit, wicketHit } = calculatePredictionPoints({
      predictedRuns: pred.predictedRuns,
      predictedWicket: pred.predictedWicket,
      actualRuns,
      actualWickets,
    });

    // Atomic state flip guarantees a prediction is never scored or credited twice.
    const claimed = await Prediction.findOneAndUpdate(
      { _id: pred._id, status: 'pending' },
      {
        $set: {
          status: 'scored',
          actualRuns,
          actualWickets,
          pointsAwarded: points,
          scoredAt: now,
        },
      },
      { new: true }
    );

    if (!claimed) continue;

    await LeaderboardEntry.findOneAndUpdate(
      { matchId, userId: pred.userId },
      {
        $setOnInsert: { matchId, userId: pred.userId },
        $set: { userName: pred.userName, lastUpdatedAt: now },
        $inc: {
          totalPoints: points,
          predictionsCount: 1,
          exactHits: exactHit ? 1 : 0,
          wicketHits: wicketHit ? 1 : 0,
        },
      },
      { upsert: true, new: true }
    );

    scoredCount += 1;
  }

  if (scoredCount === 0) {
    return { scoredCount: 0, leaderboard: null };
  }

  const leaderboard = await getLeaderboard(matchId);

  matchEvents.emit('leaderboard_update', {
    matchId,
    cycle,
    inningsNumber,
    over,
    actualRuns,
    actualWickets,
    scoredCount,
    leaderboard,
  });

  return { scoredCount, leaderboard };
};

let activeBallHandler = null;

export const registerPredictionHandlers = () => {
  if (activeBallHandler) return unregisterPredictionHandlers;

  activeBallHandler = async (event) => {
    try {
      const { matchId, cycle, ball, innings } = event;
      if (!ball || !innings) return;

      const overFinished =
        ball.isLegal && innings.legalBalls > 0 && innings.legalBalls % 6 === 0;
      const inningsFinished = innings.status === 'completed';

      if (overFinished || inningsFinished) {
        await scoreOverPredictions({
          matchId,
          cycle: cycle || 1,
          inningsNumber: ball.inningsNumber,
          over: ball.over,
        });
      }
    } catch (err) {
      console.error(`[predictions] Auto-scoring failed: ${err.message}`);
    }
  };

  matchEvents.on('ball', activeBallHandler);
  return unregisterPredictionHandlers;
};

export const unregisterPredictionHandlers = () => {
  if (!activeBallHandler) return;
  matchEvents.off('ball', activeBallHandler);
  activeBallHandler = null;
};
