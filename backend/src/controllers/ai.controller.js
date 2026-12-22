import { answerMatchQuestion } from '../services/matchQa.service.js';

export const handleAskMatch = async (req, res, next) => {
  try {
    const result = await answerMatchQuestion(req.params.matchId, req.body?.question);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
};
