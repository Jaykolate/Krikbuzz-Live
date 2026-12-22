import {
  createMatch,
  getMatchBalls,
  getMatchScoreboard,
  listMatches,
  recordDelivery,
} from '../services/match.service.js';
import { simulateMatchDelivery } from '../services/simulator.service.js';

export const handleListMatches = async (req, res, next) => {
  try {
    const matches = await listMatches();
    return res.status(200).json({ matches });
  } catch (err) {
    return next(err);
  }
};

export const handleCreateMatch = async (req, res, next) => {
  try {
    const result = await createMatch(req.body, req.user?._id || null);
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
};

export const handleGetMatch = async (req, res, next) => {
  try {
    const scoreboard = await getMatchScoreboard(req.params.matchId);
    return res.status(200).json(scoreboard);
  } catch (err) {
    return next(err);
  }
};

export const handleGetMatchBalls = async (req, res, next) => {
  try {
    const rawSince = req.query.since !== undefined ? req.query.since : req.query.afterSeq;
    const afterSeq = rawSince !== undefined ? Number(rawSince) : 0;
    const inningsNumber = req.query.innings !== undefined ? Number(req.query.innings) : null;
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 100;

    const payload = await getMatchBalls(req.params.matchId, {
      afterSeq: Number.isFinite(afterSeq) ? Math.floor(afterSeq) : 0,
      inningsNumber: inningsNumber === 1 || inningsNumber === 2 ? inningsNumber : null,
      limit: Number.isFinite(limit) ? Math.floor(limit) : 100,
    });

    return res.status(200).json(payload);
  } catch (err) {
    return next(err);
  }
};

export const handleRecordBall = async (req, res, next) => {
  try {
    const result = await recordDelivery(req.params.matchId, req.body);
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
};

export const handleSimulateMatchBall = async (req, res, next) => {
  try {
    const result = await simulateMatchDelivery(req.params.matchId);
    if (!result) {
      return res.status(409).json({
        error: 'ConflictError',
        message: 'A simulated delivery is already in progress.',
      });
    }
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
};
