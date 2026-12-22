import { env } from '../config/env.js';

const buckets = new Map();

export const resetChatRateLimits = () => {
  buckets.clear();
};

export const checkChatRateLimit = ({
  key,
  maxMessages = env.chatRateLimitMax,
  windowMs = env.chatRateLimitWindowMs,
  now = Date.now(),
}) => {
  const cutoff = now - windowMs;
  const timestamps = (buckets.get(key) || []).filter((ts) => ts > cutoff);

  if (timestamps.length >= maxMessages) {
    const oldestInWindow = timestamps[0];
    const retryAfterMs = Math.max(oldestInWindow + windowMs - now, 100);
    buckets.set(key, timestamps);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  timestamps.push(now);
  buckets.set(key, timestamps);

  return {
    allowed: true,
    remaining: Math.max(maxMessages - timestamps.length, 0),
    retryAfterSeconds: 0,
  };
};

export const chatRateLimiter = (req, res, next) => {
  const userId = req.user?._id?.toString() || req.ip || 'anonymous';
  const matchId = req.params.matchId || 'global';
  const result = checkChatRateLimit({ key: `${matchId}:${userId}` });

  res.setHeader('X-RateLimit-Limit', String(env.chatRateLimitMax));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));

  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    return res.status(429).json({
      error: 'TooManyRequests',
      message: `Rate limit exceeded. Please wait ${result.retryAfterSeconds}s before sending another message.`,
      retryAfterSeconds: result.retryAfterSeconds,
    });
  }

  return next();
};
