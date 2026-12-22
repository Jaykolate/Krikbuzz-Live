import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { Ball } from '../src/models/ball.model.js';
import { User } from '../src/models/user.model.js';
import {
  calculateInningsScore,
  calculateRunRate,
  computeOverAndBall,
  formatOvers,
  isLegalDelivery,
  normalizeDeliveryInput,
} from '../src/services/scoring.service.js';
import { hashPassword, signAuthToken } from '../src/utils/auth.js';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_cricket_test';

describe('Phase 3 scoring engine unit tests', () => {
  it('formats overs and run rates accurately', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(14), '2.2');
    assert.equal(formatOvers(120), '20.0');

    assert.equal(calculateRunRate(10, 0), 0);
    assert.equal(calculateRunRate(12, 6), 12);
    assert.equal(calculateRunRate(15, 12), 7.5);
    assert.equal(calculateRunRate(10, 7), 8.57);
  });

  it('distinguishes legal and illegal deliveries', () => {
    assert.equal(isLegalDelivery('none'), true);
    assert.equal(isLegalDelivery('bye'), true);
    assert.equal(isLegalDelivery('leg_bye'), true);

    assert.equal(isLegalDelivery('wide'), false);
    assert.equal(isLegalDelivery('no_ball'), false);
    assert.equal(isLegalDelivery('penalty'), false);
  });

  it('computes over/ball slot without advancing on illegal deliveries', () => {
    assert.deepEqual(computeOverAndBall(0), { over: 0, ballInOver: 1, displayOver: '0.1' });
    assert.deepEqual(computeOverAndBall(5), { over: 0, ballInOver: 6, displayOver: '0.6' });
    assert.deepEqual(computeOverAndBall(6), { over: 1, ballInOver: 1, displayOver: '1.1' });
  });

  it('validates delivery combinations and rejects invalid inputs', () => {
    assert.throws(
      () => normalizeDeliveryInput({ batter: 'Kohli', bowler: 'Starc', extraType: 'wide', runsBat: 4 }),
      /runsBat must be 0 on a wide/
    );
    assert.throws(
      () =>
        normalizeDeliveryInput({
          batter: 'Kohli',
          bowler: 'Starc',
          extraType: 'wide',
          isWicket: true,
          wicketType: 'bowled',
        }),
      /wicketType may only be/
    );
    assert.throws(
      () =>
        normalizeDeliveryInput({
          batter: 'Kohli',
          bowler: 'Starc',
          extraType: 'no_ball',
          isWicket: true,
          wicketType: 'caught',
        }),
      /wicketType may only be: run_out/
    );
    assert.throws(
      () => normalizeDeliveryInput({ batter: 'Kohli', bowler: 'Starc', isWicket: true }),
      /wicketType is required/
    );
    assert.throws(
      () => normalizeDeliveryInput({ batter: 'Kohli', bowler: 'Starc', extraType: 'bye', runsBat: 2, extraRuns: 1 }),
      /runsBat must be 0 on a bye/
    );
    assert.throws(
      () => normalizeDeliveryInput({ batter: 'Kohli', bowler: 'Starc', extraType: 'none', extraRuns: 1 }),
      /extraRuns must be 0 when extraType is none/
    );

    const nbFour = normalizeDeliveryInput({
      batter: 'Rohit',
      bowler: 'Cummins',
      extraType: 'no_ball',
      runsBat: 4,
    });
    assert.equal(nbFour.isLegal, false);
    assert.equal(nbFour.extraRuns, 1);
    assert.equal(nbFour.totalRuns, 5);
    assert.equal(nbFour.eventType, 'no_ball');
  });

  it('calculates innings score accurately across mixed legal and illegal deliveries', () => {
    const balls = [
      normalizeDeliveryInput({ batter: 'A', bowler: 'B', runsBat: 0 }),
      normalizeDeliveryInput({ batter: 'A', bowler: 'B', runsBat: 4 }),
      normalizeDeliveryInput({ batter: 'A', bowler: 'B', extraType: 'wide', extraRuns: 1 }),
      normalizeDeliveryInput({ batter: 'A', bowler: 'B', extraType: 'no_ball', runsBat: 4 }),
      normalizeDeliveryInput({ batter: 'A', bowler: 'B', extraType: 'bye', extraRuns: 2 }),
      normalizeDeliveryInput({ batter: 'A', bowler: 'B', runsBat: 6 }),
      normalizeDeliveryInput({ batter: 'A', bowler: 'B', isWicket: true, wicketType: 'caught' }),
      normalizeDeliveryInput({ batter: 'C', bowler: 'B', extraType: 'leg_bye', extraRuns: 1 }),
    ];

    const score = calculateInningsScore(balls);
    assert.equal(score.runs, 19); // 0 + 4 + 1 + 5 + 2 + 6 + 0 + 1
    assert.equal(score.wickets, 1);
    assert.equal(score.legalBalls, 6);
    assert.equal(score.overs, '1.0');
    assert.equal(score.runRate, 19);
    assert.equal(score.fours, 2); // legal 4 + 4 off no-ball
    assert.equal(score.sixes, 1);
    assert.equal(score.dots, 1);
    assert.deepEqual(score.extras, {
      total: 5,
      wides: 1,
      noBalls: 1,
      byes: 2,
      legByes: 1,
      penalties: 0,
    });
  });
});

describe('Phase 3 match, sequence & delivery API tests', () => {
  let server;
  let baseUrl;
  let adminToken;
  let fanToken;

  before(async () => {
    process.env.NODE_ENV = 'test';
    await connectDatabase(TEST_DB_URI);
    await mongoose.connection.dropDatabase();

    const admin = await User.create({
      name: 'Scorer Admin',
      email: 'scorer@krikbuzz.test',
      passwordHash: await hashPassword('AdminPass123!'),
      role: 'admin',
    });
    const fan = await User.create({
      name: 'Regular Fan',
      email: 'fan@krikbuzz.test',
      passwordHash: await hashPassword('FanPass123!'),
      role: 'fan',
    });

    adminToken = signAuthToken(admin);
    fanToken = signAuthToken(fan);

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  const postJson = (path, body, token) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });

  it('enforces admin authorization for creating matches and recording balls', async () => {
    const payload = {
      matchId: 'one-over-test',
      title: 'India vs Australia – 1 Over Thriller',
      format: 'CUSTOM',
      oversLimit: 1,
      venue: 'Mumbai',
      teams: {
        home: { name: 'India', shortName: 'IND', players: ['Rohit', 'Virat', 'Bumrah'] },
        away: { name: 'Australia', shortName: 'AUS', players: ['Head', 'Marsh', 'Starc'] },
      },
      toss: { winner: 'IND', decision: 'bat' },
    };

    const unauth = await postJson('/api/matches', payload);
    assert.equal(unauth.status, 401);

    const fanRes = await postJson('/api/matches', payload, fanToken);
    assert.equal(fanRes.status, 403);

    const adminRes = await postJson('/api/matches', payload, adminToken);
    assert.equal(adminRes.status, 201);
    const created = await adminRes.json();
    assert.equal(created.match.matchId, 'one-over-test');
    assert.equal(created.match.lastSeq, 0);
    assert.equal(created.innings[0].battingTeam, 'India');
    assert.equal(created.innings[0].bowlingTeam, 'Australia');

    const fanBall = await postJson(
      '/api/matches/one-over-test/balls',
      { batter: 'Rohit', bowler: 'Starc', runsBat: 1 },
      fanToken
    );
    assert.equal(fanBall.status, 403);
  });

  it('assigns monotonic seq, handles illegal deliveries, and completes innings after 6 legal balls', async () => {
    const deliveries = [
      { batter: 'Rohit', bowler: 'Starc', runsBat: 0 }, // legal #1 (0.1) -> seq 1
      { batter: 'Rohit', bowler: 'Starc', runsBat: 4 }, // legal #2 (0.2) -> seq 2
      { batter: 'Rohit', bowler: 'Starc', extraType: 'wide' }, // illegal (0.3) -> seq 3
      { batter: 'Rohit', bowler: 'Starc', extraType: 'no_ball', runsBat: 4 }, // illegal (0.3) -> seq 4
      { batter: 'Rohit', bowler: 'Starc', extraType: 'bye', extraRuns: 1 }, // legal #3 (0.3) -> seq 5
      { batter: 'Rohit', bowler: 'Starc', runsBat: 6 }, // legal #4 (0.4) -> seq 6
      { batter: 'Rohit', bowler: 'Starc', runsBat: 1 }, // legal #5 (0.5) -> seq 7
      { batter: 'Virat', bowler: 'Starc', isWicket: true, wicketType: 'bowled' }, // legal #6 (0.6) -> seq 8
    ];

    let lastResponse;
    const seqs = [];

    for (const delivery of deliveries) {
      const res = await postJson('/api/matches/one-over-test/balls', delivery, adminToken);
      assert.equal(res.status, 201);
      lastResponse = await res.json();
      seqs.push(lastResponse.ball.seq);
    }

    assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(lastResponse.innings.runs, 18); // 0 + 4 + 1 + 5 + 1 + 6 + 1 + 0 = 18
    assert.equal(lastResponse.innings.wickets, 1);
    assert.equal(lastResponse.innings.legalBalls, 6);
    assert.equal(lastResponse.innings.overs, '1.0');
    assert.equal(lastResponse.innings.status, 'completed');
    assert.equal(lastResponse.match.status, 'innings_break');
    assert.equal(lastResponse.match.lastSeq, 8);

    // Verify independent re-scoring from stored Ball documents matches stored innings score.
    const storedBalls = await Ball.find({ matchId: 'one-over-test', inningsNumber: 1 }).sort({ seq: 1 }).lean();
    assert.equal(storedBalls.length, 8);
    const recomputed = calculateInningsScore(storedBalls);
    assert.equal(recomputed.runs, lastResponse.innings.runs);
    assert.equal(recomputed.legalBalls, lastResponse.innings.legalBalls);
    assert.equal(recomputed.wickets, lastResponse.innings.wickets);
  });

  it('supports sequence-based ball replay via afterSeq', async () => {
    const res = await fetch(`${baseUrl}/api/matches/one-over-test/balls?afterSeq=5`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.lastSeq, 8);
    assert.equal(body.count, 3);
    assert.deepEqual(
      body.balls.map((b) => b.seq),
      [6, 7, 8]
    );
  });

  it('auto-starts 2nd innings with target, completes chase, and rejects further balls', async () => {
    // 1st innings scored 18, target is 19.
    const chaseBalls = [
      { batter: 'Head', bowler: 'Bumrah', runsBat: 6 },
      { batter: 'Head', bowler: 'Bumrah', runsBat: 6 },
      { batter: 'Head', bowler: 'Bumrah', runsBat: 6 },
      { batter: 'Head', bowler: 'Bumrah', runsBat: 1 }, // total 19 >= target 19!
    ];

    let lastResponse;
    for (const delivery of chaseBalls) {
      const res = await postJson('/api/matches/one-over-test/balls', delivery, adminToken);
      assert.equal(res.status, 201);
      lastResponse = await res.json();
    }

    assert.equal(lastResponse.innings.inningsNumber, 2);
    assert.equal(lastResponse.innings.battingTeam, 'Australia');
    assert.equal(lastResponse.innings.target, 19);
    assert.equal(lastResponse.innings.runs, 19);
    assert.equal(lastResponse.innings.runsNeeded, 0);
    assert.equal(lastResponse.match.status, 'completed');
    assert.equal(lastResponse.match.result, 'Australia won by 10 wickets');
    assert.equal(lastResponse.match.lastSeq, 12);

    const afterComplete = await postJson(
      '/api/matches/one-over-test/balls',
      { batter: 'Head', bowler: 'Bumrah', runsBat: 4 },
      adminToken
    );
    assert.equal(afterComplete.status, 409);

    const scoreboardRes = await fetch(`${baseUrl}/api/matches/one-over-test`);
    assert.equal(scoreboardRes.status, 200);
    const scoreboard = await scoreboardRes.json();
    assert.equal(scoreboard.innings.length, 2);
    assert.equal(scoreboard.recentBalls.length, 12);
    assert.equal(scoreboard.match.result, 'Australia won by 10 wickets');
  });
});
