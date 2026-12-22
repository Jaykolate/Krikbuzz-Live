import { getDatabaseStatus, isDatabaseConnected } from '../config/db.js';
import { env } from '../config/env.js';

export const getHealth = (req, res) => {
  const dbConnected = isDatabaseConnected();
  const statusCode = dbConnected ? 200 : 503;

  res.status(statusCode).json({
    status: dbConnected ? 'ok' : 'degraded',
    service: 'krikbuzz-live-backend',
    environment: env.nodeEnv,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Number(process.uptime().toFixed(2)),
    database: {
      status: getDatabaseStatus(),
    },
  });
};
