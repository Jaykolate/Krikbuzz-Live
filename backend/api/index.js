import { createApp } from '../src/app.js';
import { connectDatabase, isDatabaseConnected } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { registerCommentaryHandlers } from '../src/services/commentary.service.js';
import { registerInningsSummaryHandlers } from '../src/services/inningsSummary.service.js';
import { registerPredictionHandlers } from '../src/services/prediction.service.js';

const app = createApp();
let handlersRegistered = false;

export default async function handler(req, res) {
  if (!handlersRegistered) {
    registerPredictionHandlers();
    registerCommentaryHandlers();
    registerInningsSummaryHandlers();
    handlersRegistered = true;
  }

  if (!isDatabaseConnected()) {
    try {
      await connectDatabase(env.mongodbUri);
    } catch (err) {
      console.error(`[vercel-api] MongoDB connection failed: ${err.message}`);
    }
  }

  return app(req, res);
}
