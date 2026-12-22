import { ChatMessage } from '../models/chatMessage.model.js';
import { Match } from '../models/match.model.js';
import { matchEvents } from './matchEvents.js';
import { moderateChatMessage } from './moderation.service.js';

const createHttpError = (statusCode, name, message, extra = {}) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.name = name;
  Object.assign(err, extra);
  return err;
};

export const getChatMessages = async (matchId, limit = 50) => {
  const match = await Match.findOne({ matchId }).select('matchId').lean();
  if (!match) {
    throw createHttpError(404, 'NotFoundError', `Match '${matchId}' not found.`);
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const messages = await ChatMessage.find({ matchId })
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .lean();

  return messages
    .reverse()
    .map(({ _id, __v, userId, ...rest }) => ({
      id: _id.toString(),
      userId: userId.toString(),
      ...rest,
    }));
};

export const postChatMessage = async ({ matchId, user, text }) => {
  const match = await Match.findOne({ matchId }).select('matchId').lean();
  if (!match) {
    throw createHttpError(404, 'NotFoundError', `Match '${matchId}' not found.`);
  }

  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) {
    throw createHttpError(400, 'ValidationError', 'Message text is required.');
  }
  if (trimmed.length > 400) {
    throw createHttpError(400, 'ValidationError', 'Message cannot exceed 400 characters.');
  }

  const moderation = await moderateChatMessage(trimmed);
  if (!moderation.allowed) {
    throw createHttpError(422, 'ModerationBlocked', moderation.reason || 'Message blocked by moderation.', {
      reason: moderation.reason,
      categories: moderation.categories,
      provider: moderation.provider,
    });
  }

  const saved = await ChatMessage.create({
    matchId,
    userId: user._id,
    userName: user.name,
    userRole: user.role,
    text: trimmed,
    moderation: {
      status: 'approved',
      provider: moderation.provider,
    },
  });

  const payload = saved.toJSON();
  matchEvents.emit('chat_message', {
    matchId,
    message: payload,
  });

  return payload;
};
