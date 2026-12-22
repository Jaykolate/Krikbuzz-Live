import dotenv from 'dotenv';

dotenv.config();

const parseOrigins = (raw) => {
  if (!raw) return ['http://localhost:5173'];
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
};

const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (secret) return secret;

  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be set in production.');
  }

  return 'dev-only-jwt-secret-do-not-use-in-prod';
};

const parseBoolean = (raw, fallback) => {
  if (raw === undefined) return fallback;
  return String(raw).trim().toLowerCase() !== 'false';
};

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  mongodbUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/krikbuzz_live',
  clientOrigins: parseOrigins(process.env.CLIENT_ORIGIN),
  jwtSecret: getJwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  bcryptSaltRounds: Number(process.env.BCRYPT_SALT_ROUNDS) || 10,
  simulatorEnabled: parseBoolean(process.env.SIMULATOR_ENABLED, true),
  simulatorIntervalMs: Math.min(Math.max(Number(process.env.SIMULATOR_INTERVAL_MS) || 2500, 100), 3000),
  demoOversLimit: Math.min(Math.max(Number(process.env.DEMO_OVERS_LIMIT) || 5, 1), 20),
  chatRateLimitMax: Math.max(Number(process.env.CHAT_RATE_LIMIT_MAX) || 5, 1),
  chatRateLimitWindowMs: Math.max(Number(process.env.CHAT_RATE_LIMIT_WINDOW_MS) || 10000, 1000),
  aiProvider: (process.env.AI_PROVIDER || 'auto').trim().toLowerCase(),
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  openaiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
  aiModel: (process.env.AI_MODEL || '').trim(),
};
