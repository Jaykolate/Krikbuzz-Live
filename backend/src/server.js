import http from 'node:http';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';
import { demoSimulator } from './services/simulator.service.js';
import {
  registerCommentaryHandlers,
  unregisterCommentaryHandlers,
} from './services/commentary.service.js';
import {
  registerInningsSummaryHandlers,
  unregisterInningsSummaryHandlers,
} from './services/inningsSummary.service.js';
import {
  registerPredictionHandlers,
  unregisterPredictionHandlers,
} from './services/prediction.service.js';
import { createWsServer } from './sockets/wsServer.js';

const app = createApp();
const server = http.createServer(app);
const wsHub = createWsServer(server);
registerPredictionHandlers();
registerCommentaryHandlers();
registerInningsSummaryHandlers();
app.locals.wsHub = wsHub;

const startServer = async () => {
  let dbReady = false;

  try {
    await connectDatabase(env.mongodbUri);
    dbReady = true;
  } catch (err) {
    console.error(`[db] Failed initial MongoDB connection: ${err.message}`);
    console.warn('[server] Starting in degraded mode; /api/health will report database status.');
  }

  server.listen(env.port, () => {
    console.log(
      `[server] Krikbuzz Live backend listening on http://localhost:${env.port} (${env.nodeEnv}) | WebSocket /ws ready`
    );
  });

  if (dbReady && env.simulatorEnabled && env.nodeEnv !== 'test') {
    try {
      await demoSimulator.start();
    } catch (err) {
      console.error(`[simulator] Failed to start: ${err.message}`);
    }
  }
};

const shutdown = async (signal) => {
  console.log(`\n[server] Received ${signal}. Shutting down gracefully...`);
  demoSimulator.stop();
  unregisterPredictionHandlers();
  unregisterCommentaryHandlers();
  unregisterInningsSummaryHandlers();
  await wsHub.close();
  server.close(async () => {
    await disconnectDatabase();
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
