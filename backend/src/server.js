import http from 'node:http';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';

const app = createApp();
const server = http.createServer(app);

const startServer = async () => {
  try {
    await connectDatabase(env.mongodbUri);
  } catch (err) {
    console.error(`[db] Failed initial MongoDB connection: ${err.message}`);
    console.warn('[server] Starting in degraded mode; /api/health will report database status.');
  }

  server.listen(env.port, () => {
    console.log(
      `[server] Krikbuzz Live backend listening on http://localhost:${env.port} (${env.nodeEnv})`
    );
  });
};

const shutdown = async (signal) => {
  console.log(`\n[server] Received ${signal}. Shutting down gracefully...`);
  server.close(async () => {
    await disconnectDatabase();
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
