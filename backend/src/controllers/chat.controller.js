import { getChatMessages, postChatMessage } from '../services/chat.service.js';

export const handleGetChatMessages = async (req, res, next) => {
  try {
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
    const messages = await getChatMessages(req.params.matchId, limit);
    return res.status(200).json({
      matchId: req.params.matchId,
      messages,
    });
  } catch (err) {
    return next(err);
  }
};

export const handlePostChatMessage = async (req, res, next) => {
  try {
    const message = await postChatMessage({
      matchId: req.params.matchId,
      user: req.user,
      text: req.body?.text,
    });
    return res.status(201).json({ message });
  } catch (err) {
    if (err.statusCode === 422) {
      return res.status(422).json({
        error: 'ModerationBlocked',
        message: err.message,
        reason: err.reason,
        categories: err.categories,
        provider: err.provider,
      });
    }
    return next(err);
  }
};
