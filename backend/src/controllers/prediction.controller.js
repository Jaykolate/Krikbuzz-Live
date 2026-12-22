import {
  getLeaderboard,
  getMatchPredictions,
  getUserPredictions,
  submitPrediction,
} from '../services/prediction.service.js';

export const handleSubmitPrediction = async (req, res, next) => {
  try {
    const prediction = await submitPrediction({
      matchId: req.params.matchId,
      user: req.user,
      inningsNumber: req.body?.inningsNumber,
      over: req.body?.over,
      predictedRuns: req.body?.predictedRuns,
      predictedWicket: req.body?.predictedWicket,
    });
    return res.status(201).json({ prediction });
  } catch (err) {
    return next(err);
  }
};

export const handleGetMyPredictions = async (req, res, next) => {
  try {
    const predictions = await getUserPredictions(req.params.matchId, req.user._id);
    return res.status(200).json({ matchId: req.params.matchId, predictions });
  } catch (err) {
    return next(err);
  }
};

export const handleGetMatchPredictions = async (req, res, next) => {
  try {
    const inningsNumber =
      req.query.innings !== undefined ? Number(req.query.innings) : null;
    const over = req.query.over !== undefined ? Number(req.query.over) : null;

    const payload = await getMatchPredictions(req.params.matchId, {
      inningsNumber: inningsNumber === 1 || inningsNumber === 2 ? inningsNumber : null,
      over: Number.isInteger(over) && over >= 0 ? over : null,
    });
    return res.status(200).json(payload);
  } catch (err) {
    return next(err);
  }
};

export const handleGetLeaderboard = async (req, res, next) => {
  try {
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
    const leaderboard = await getLeaderboard(req.params.matchId, limit);
    return res.status(200).json({
      matchId: req.params.matchId,
      leaderboard,
    });
  } catch (err) {
    return next(err);
  }
};
