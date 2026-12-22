import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { User } from '../src/models/user.model.js';
import { createMatch, recordDelivery } from '../src/services/match.service.js';
import { matchEvents } from '../src/services/matchEvents.js';
import {
  calculatePredictionPoints,
  registerPredictionHandlers,
  scoreOverPredictions,
  unregisterPredictionHandlers,
} from '../src/services/prediction.service.js';
import { hashPassword, signAuthToken } from '../src/utils/auth.js';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_predictions_test';

describe('Phase 6 prediction scoring unit tests', () => {
  it('awards accurate run and wicket bonus points', () => {
    assert.deepEqual(
      calculatePredictionPoints({ predictedRuns: 10, predictedWicket: true, actualRuns: 10, actualWickets: 1 }),
      { points: 13, exactHit: true, wicketHit: true }
    );
    assert.deepEqual(
      calculatePredictionPoints({ predictedRuns: 9, predictedWicket: false, actualRuns: 10, actualWickets: 0 }),
      { points: 9, exactHit: false, wicketHit: true }
    );
    assert.deepEqual(
      calculatePredictionPoints({ predictedRuns: 8, predictedWicket: true, actualRuns: 10, actualWickets: 0 }),
      { points: 4, exactHit: false, wicketHit: false }
    );
    assert.deepEqual(
      calculatePredictionPoints({ predictedRuns: 6, predictedWicket: false, actualRuns: 10, actualWickets: 2 }),
      { points: 2, exactHit: false, wicketHit: false }
    );
    assert.deepEqual(
      calculatePredictionPoints({ predictedRuns: 2, predictedWicket: true, actualRuns: 10, actualWickets: 0 }),
      { points: 0, exactHit: false, wicketHit: false }
    );
  });
});

describe('Phase 6 predictions & leaderboard API tests', () => {
  let server;
  let baseUrl;
  let fanAToken;
  let fanBToken;
  let fanA;
  let fanB;

  const MATCH_ID = 'pred-test-match';

  before(async () => {
    process.env.NODE_ENV = 'test';
    await connectDatabase(TEST_DB_URI);
    await mongoose.connection.dropDatabase();

    registerPredictionHandlers();

    fanA = await User.create({
      name: 'Fan Alpha',
      email: 'alpha@krikbuzz.test',
      passwordHash: await hashPassword('AlphaPass123!'),
      role: 'fan',
    });
    fanB = await User.create({
      name: 'Fan Beta',
      email: 'beta@krikbuzz.test',
      passwordHash: await hashPassword('BetaPass123!'),
      role: 'fan',
    });

    fanAToken = signAuthToken(fanA);
    fanBToken = signAuthToken(fanB);

    await createMatch({
      matchId: MATCH_ID,
      title: 'India vs Australia – Predictions Test',
      format: 'CUSTOM',
      oversLimit: 2,
      teams: {
        home: { name: 'India', shortName: 'IND', players: ['Rohit', 'Virat', 'Bumrah'] },
        away: { name: 'Australia', shortName: 'AUS', players: ['Head', 'Marsh', 'Starc'] },
      },
      toss: { winner: 'IND', decision: 'bat' },
    });

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    unregisterPredictionHandlers();
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  const postPrediction = (body, token) =>
    fetch(`${baseUrl}/api/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });

  it('requires authentication and validates prediction fields', async () => {
    const unauth = await postPrediction({ over: 0, predictedRuns: 8 });
    assert.equal(unauth.status, 401);

    const badRuns = await postPrediction({ over: 0, predictedRuns: 40 }, fanAToken);
    assert.equal(badRuns.status, 400);

    const badOver = await postPrediction({ over: 5, predictedRuns: 8 }, fanAToken);
    assert.equal(badOver.status, 400);
  });

  it('allows one prediction per fan per over and rejects duplicates with 409', async () => {
    const aRes = await postPrediction({ over: 0, predictedRuns: 10, predictedWicket: true }, fanAToken);
    assert.equal(aRes.status, 201);

    const bRes = await postPrediction({ over: 0, predictedRuns: 8, predictedWicket: false }, fanBToken);
    assert.equal(bRes.status, 201);

    const dupRes = await postPrediction({ over: 0, predictedRuns: 12, predictedWicket: false }, fanAToken);
    assert.equal(dupRes.status, 409);

    const myRes = await fetch(`${baseUrl}/api/matches/${MATCH_ID}/predictions/me`, {
      headers: { Authorization: `Bearer ${fanAToken}` },
    });
    assert.equal(myRes.status, 200);
    const myBody = await myRes.json();
    assert.equal(myBody.predictions.length, 1);
    assert.equal(myBody.predictions[0].predictedRuns, 10);
  });

  it('locks predictions for an over as soon as its first delivery (even a wide) is bowled', async () => {
    // First delivery of over 0 is an illegal wide.
    await recordDelivery(MATCH_ID, {
      batter: 'Rohit',
      bowler: 'Starc',
      extraType: 'wide',
      extraRuns: 1,
    });

    const fanC = await User.create({
      name: 'Fan Gamma',
      email: 'gamma@krikbuzz.test',
      passwordHash: await hashPassword('GammaPass123!'),
      role: 'fan',
    });
    const fanCToken = signAuthToken(fanC);

    // Over 0 is now locked even though legalBalls is still 0.
    const lockedRes = await postPrediction({ over: 0, predictedRuns: 10 }, fanCToken);
    assert.equal(lockedRes.status, 409);

    // Over 1 has not begun yet, so predictions are still open.
    const openNextOver = await postPrediction({ over: 1, predictedRuns: 9, predictedWicket: false }, fanCToken);
    assert.equal(openNextOver.status, 201);
  });

  it('auto-scores completed over, emits leaderboard_update, ranks leaderboard, and stays idempotent', async () => {
    const emittedUpdates = [];
    const onUpdate = (evt) => emittedUpdates.push(evt);
    matchEvents.on('leaderboard_update', onUpdate);

    try {
      // Wide already scored 1 run in over 0. Add 6 legal balls: 4 + 2 + 1 + 0(W) + 2 + 0 = 9 more -> total 10 runs, 1 wicket.
      await recordDelivery(MATCH_ID, { batter: 'Rohit', bowler: 'Starc', runsBat: 4 });
      await recordDelivery(MATCH_ID, { batter: 'Rohit', bowler: 'Starc', runsBat: 2 });
      await recordDelivery(MATCH_ID, { batter: 'Rohit', bowler: 'Starc', runsBat: 1 });
      await recordDelivery(MATCH_ID, {
        batter: 'Rohit',
        bowler: 'Starc',
        isWicket: true,
        wicketType: 'caught',
      });
      await recordDelivery(MATCH_ID, { batter: 'Virat', bowler: 'Starc', runsBat: 2 });
      await recordDelivery(MATCH_ID, { batter: 'Virat', bowler: 'Starc', runsBat: 0 });

      // Wait briefly for async event handler to persist scores & emit leaderboard_update.
      const deadline = Date.now() + 2000;
      while (emittedUpdates.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
    } finally {
      matchEvents.off('leaderboard_update', onUpdate);
    }

    assert.equal(emittedUpdates.length, 1);
    assert.equal(emittedUpdates[0].actualRuns, 10);
    assert.equal(emittedUpdates[0].actualWickets, 1);

    // Calling scoreOverPredictions again must be a no-op (no double counting).
    const repeat = await scoreOverPredictions({
      matchId: MATCH_ID,
      cycle: 1,
      inningsNumber: 1,
      over: 0,
    });
    assert.equal(repeat.scoredCount, 0);

    const lbRes = await fetch(`${baseUrl}/api/matches/${MATCH_ID}/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbBody = await lbRes.json();
    assert.equal(lbBody.leaderboard.length, 2);

    // Fan Alpha predicted 10 + wicket=true -> 10 + 3 = 13 pts (exact hit + wicket hit).
    assert.equal(lbBody.leaderboard[0].rank, 1);
    assert.equal(lbBody.leaderboard[0].userName, fanA.name);
    assert.equal(lbBody.leaderboard[0].totalPoints, 13);
    assert.equal(lbBody.leaderboard[0].exactHits, 1);
    assert.equal(lbBody.leaderboard[0].wicketHits, 1);

    // Fan Beta predicted 8 + wicket=false -> 4 + 0 = 4 pts.
    assert.equal(lbBody.leaderboard[1].rank, 2);
    assert.equal(lbBody.leaderboard[1].userName, fanB.name);
    assert.equal(lbBody.leaderboard[1].totalPoints, 4);
    assert.equal(lbBody.leaderboard[1].exactHits, 0);
    assert.equal(lbBody.leaderboard[1].wicketHits, 0);
  });
});
