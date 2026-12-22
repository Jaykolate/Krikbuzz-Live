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
  calculateBucketPoints,
  getRunsBucket,
  registerPredictionHandlers,
  scoreOverPredictions,
  unregisterPredictionHandlers,
} from '../src/services/prediction.service.js';
import { hashPassword, signAuthToken } from '../src/utils/auth.js';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_predictions_test';

describe('Phase 6 bucket prediction scoring unit tests', () => {
  it('maps runs into 0-5, 6-10, and 11+ buckets', () => {
    assert.equal(getRunsBucket(0), '0-5');
    assert.equal(getRunsBucket(5), '0-5');
    assert.equal(getRunsBucket(6), '6-10');
    assert.equal(getRunsBucket(10), '6-10');
    assert.equal(getRunsBucket(11), '11+');
    assert.equal(getRunsBucket(36), '11+');
  });

  it('awards strictly 10 for exact bucket, 3 for adjacent bucket, and 0 otherwise', () => {
    assert.deepEqual(calculateBucketPoints({ predictedBucket: '6-10', actualRuns: 10 }), {
      points: 10,
      actualBucket: '6-10',
      exactHit: true,
      adjacentHit: false,
    });
    assert.deepEqual(calculateBucketPoints({ predictedBucket: '0-5', actualRuns: 8 }), {
      points: 3,
      actualBucket: '6-10',
      exactHit: false,
      adjacentHit: true,
    });
    assert.deepEqual(calculateBucketPoints({ predictedBucket: '11+', actualRuns: 10 }), {
      points: 3,
      actualBucket: '6-10',
      exactHit: false,
      adjacentHit: true,
    });
    assert.deepEqual(calculateBucketPoints({ predictedBucket: '0-5', actualRuns: 12 }), {
      points: 0,
      actualBucket: '11+',
      exactHit: false,
      adjacentHit: false,
    });
    assert.deepEqual(calculateBucketPoints({ predictedBucket: '11+', actualRuns: 2 }), {
      points: 0,
      actualBucket: '0-5',
      exactHit: false,
      adjacentHit: false,
    });
  });
});

describe('Phase 6 predictions & leaderboard API tests', () => {
  let server;
  let baseUrl;
  let fanAToken;
  let fanBToken;
  let fanCToken;
  let fanA;
  let fanB;
  let fanC;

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
    fanC = await User.create({
      name: 'Fan Gamma',
      email: 'gamma@krikbuzz.test',
      passwordHash: await hashPassword('GammaPass123!'),
      role: 'fan',
    });

    fanAToken = signAuthToken(fanA);
    fanBToken = signAuthToken(fanB);
    fanCToken = signAuthToken(fanC);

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

  it('requires authentication and validates innings, over, and bucket fields', async () => {
    const unauth = await postPrediction({ innings: 1, over: 0, bucket: '6-10' });
    assert.equal(unauth.status, 401);

    const badBucket = await postPrediction({ innings: 1, over: 0, bucket: '20-30' }, fanAToken);
    assert.equal(badBucket.status, 400);

    const badOver = await postPrediction({ innings: 1, over: 5, bucket: '6-10' }, fanAToken);
    assert.equal(badOver.status, 400);
  });

  it('allows one prediction per fan per over and rejects duplicates with 409', async () => {
    const aRes = await postPrediction({ innings: 1, over: 0, bucket: '6-10' }, fanAToken);
    assert.equal(aRes.status, 201);

    const bRes = await postPrediction({ innings: 1, over: 0, bucket: '0-5' }, fanBToken);
    assert.equal(bRes.status, 201);

    const dupRes = await postPrediction({ innings: 1, over: 0, bucket: '11+' }, fanAToken);
    assert.equal(dupRes.status, 409);

    const myRes = await fetch(`${baseUrl}/api/matches/${MATCH_ID}/predictions/me`, {
      headers: { Authorization: `Bearer ${fanAToken}` },
    });
    assert.equal(myRes.status, 200);
    const myBody = await myRes.json();
    assert.equal(myBody.predictions.length, 1);
    assert.equal(myBody.predictions[0].bucket, '6-10');
    assert.equal(myBody.predictions[0].innings, 1);
  });

  it('locks predictions for an over as soon as its first delivery (even a wide) is bowled', async () => {
    await recordDelivery(MATCH_ID, {
      batter: 'Rohit',
      bowler: 'Starc',
      extraType: 'wide',
      extraRuns: 1,
    });

    const lockedRes = await postPrediction({ innings: 1, over: 0, bucket: '6-10' }, fanCToken);
    assert.equal(lockedRes.status, 409);

    const openNextOver = await postPrediction({ innings: 1, over: 1, bucket: '11+' }, fanCToken);
    assert.equal(openNextOver.status, 201);
  });

  it('auto-scores completed over (10 exact / 3 adjacent), emits leaderboard_update, and stays idempotent', async () => {
    const emittedUpdates = [];
    const onUpdate = (evt) => emittedUpdates.push(evt);
    matchEvents.on('leaderboard_update', onUpdate);

    try {
      // Wide (1) + 4 + 2 + 1 + 0(W) + 2 + 0 = 10 runs -> bucket '6-10'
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

      const deadline = Date.now() + 2000;
      while (emittedUpdates.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
    } finally {
      matchEvents.off('leaderboard_update', onUpdate);
    }

    assert.equal(emittedUpdates.length, 1);
    assert.equal(emittedUpdates[0].actualRuns, 10);
    assert.equal(emittedUpdates[0].actualBucket, '6-10');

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

    // Fan Alpha picked '6-10' (exact match) -> 10 pts.
    assert.equal(lbBody.leaderboard[0].rank, 1);
    assert.equal(lbBody.leaderboard[0].userName, fanA.name);
    assert.equal(lbBody.leaderboard[0].totalPoints, 10);
    assert.equal(lbBody.leaderboard[0].exactHits, 1);

    // Fan Beta picked '0-5' (adjacent to '6-10') -> 3 pts.
    assert.equal(lbBody.leaderboard[1].rank, 2);
    assert.equal(lbBody.leaderboard[1].userName, fanB.name);
    assert.equal(lbBody.leaderboard[1].totalPoints, 3);
    assert.equal(lbBody.leaderboard[1].adjacentHits, 1);
  });
});
