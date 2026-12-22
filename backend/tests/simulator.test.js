import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { Ball } from '../src/models/ball.model.js';
import { Innings } from '../src/models/innings.model.js';
import { Match } from '../src/models/match.model.js';
import { User } from '../src/models/user.model.js';
import { calculateInningsScore } from '../src/services/scoring.service.js';
import {
  DEMO_MATCH_ID,
  demoSimulator,
  ensureDemoMatch,
  simulatorEvents,
} from '../src/services/simulator.service.js';
import { hashPassword, signAuthToken } from '../src/utils/auth.js';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_simulator_test';

describe('Phase 4 live match simulator', () => {
  let server;
  let baseUrl;
  let adminToken;
  let fanToken;

  before(async () => {
    process.env.NODE_ENV = 'test';
    await connectDatabase(TEST_DB_URI);
    await mongoose.connection.dropDatabase();

    const admin = await User.create({
      name: 'Sim Admin',
      email: 'sim-admin@krikbuzz.test',
      passwordHash: await hashPassword('AdminPass123!'),
      role: 'admin',
    });
    const fan = await User.create({
      name: 'Sim Fan',
      email: 'sim-fan@krikbuzz.test',
      passwordHash: await hashPassword('FanPass123!'),
      role: 'fan',
    });

    adminToken = signAuthToken(admin);
    fanToken = signAuthToken(fan);

    demoSimulator.stop();
    demoSimulator.oversLimit = 1;
    demoSimulator.intervalMs = 100;
    demoSimulator.totalGeneratedBalls = 0;
    demoSimulator.lastBallAt = null;
    demoSimulator.lastError = null;

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    demoSimulator.stop();
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  it('ensureDemoMatch creates always-live demo match idempotently', async () => {
    const first = await ensureDemoMatch(1);
    const second = await ensureDemoMatch(1);

    assert.equal(first.matchId, DEMO_MATCH_ID);
    assert.equal(first.status, 'live');
    assert.equal(first.teams.home.players.length, 11);
    assert.equal(first.teams.away.players.length, 11);
    assert.equal(second._id.toString(), first._id.toString());

    const matchCount = await Match.countDocuments({ matchId: DEMO_MATCH_ID });
    assert.equal(matchCount, 1);
  });

  it('persists deliveries, completes a full match, and loops into cycle 2 with monotonic seq', async () => {
    // Deterministic RNG value 0.40 maps to outcome 'one' (1 run, legal ball).
    const deterministicOneRng = () => 0.4;

    let lastResult;
    const seenSeqs = [];
    let completedOnce = false;
    let resetOccurred = false;

    for (let i = 0; i < 20; i += 1) {
      lastResult = await demoSimulator.tick(deterministicOneRng);
      seenSeqs.push(lastResult.ball.seq);

      if (lastResult.match.status === 'completed') {
        completedOnce = true;
        // Verify score consistency before reset
        const innBalls = await Ball.find({
          matchId: DEMO_MATCH_ID,
          inningsNumber: lastResult.innings.inningsNumber,
        }).lean();
        const recomputed = calculateInningsScore(innBalls);
        assert.equal(recomputed.runs, lastResult.innings.runs);
        assert.equal(recomputed.legalBalls, lastResult.innings.legalBalls);
      }

      if (lastResult.cycleReset) {
        resetOccurred = true;
        break;
      }
    }

    assert.equal(completedOnce, true, 'Simulator should complete cycle 1');
    assert.equal(resetOccurred, true, 'Simulator should automatically loop into cycle 2');

    // Every sequence number generated across the loop must be strictly increasing.
    for (let i = 1; i < seenSeqs.length; i += 1) {
      assert.equal(seenSeqs[i], seenSeqs[i - 1] + 1);
    }

    // Cycle 2 is live with clean scoreboard matching persisted balls.
    assert.equal(lastResult.match.cycle, 2);
    assert.equal(lastResult.match.status, 'live');
    assert.equal(lastResult.match.currentInningsNumber, 1);
    assert.equal(lastResult.innings.battingTeam, 'Australia');

    const cycle2Balls = await Ball.find({ matchId: DEMO_MATCH_ID, inningsNumber: 1 }).lean();
    assert.equal(cycle2Balls.length, 1);
    assert.equal(cycle2Balls[0].seq, seenSeqs[seenSeqs.length - 1]);

    const cycle2Innings = await Innings.findOne({ matchId: DEMO_MATCH_ID, inningsNumber: 1 }).lean();
    const recomputedCycle2 = calculateInningsScore(cycle2Balls);
    assert.equal(cycle2Innings.runs, recomputedCycle2.runs);
    assert.equal(cycle2Innings.legalBalls, recomputedCycle2.legalBalls);
  });

  it('auto-generates balls on interval timer and emits ball events', async () => {
    const emitted = [];
    const onBall = (event) => emitted.push(event);
    simulatorEvents.on('ball', onBall);

    const beforeSeq = (await Match.findOne({ matchId: DEMO_MATCH_ID }).lean()).lastSeq;

    try {
      await demoSimulator.start({ intervalMs: 100, oversLimit: 1 });
      const deadline = Date.now() + 3000;
      while (emitted.length < 2 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      demoSimulator.stop();
    } finally {
      simulatorEvents.off('ball', onBall);
    }

    assert.ok(emitted.length >= 2, `Expected at least 2 emitted balls, got ${emitted.length}`);
    assert.ok(emitted[0].ball.seq > beforeSeq);
    for (let i = 1; i < emitted.length; i += 1) {
      assert.equal(emitted[i].ball.seq, emitted[i - 1].ball.seq + 1);
    }
  });

  it('exposes /api/simulator status publicly and enforces admin auth on control routes', async () => {
    const statusRes = await fetch(`${baseUrl}/api/simulator/status`);
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.matchId, DEMO_MATCH_ID);
    assert.equal(typeof statusBody.running, 'boolean');
    assert.ok(statusBody.totalGeneratedBalls > 0);

    const unauthTick = await fetch(`${baseUrl}/api/simulator/tick`, { method: 'POST' });
    assert.equal(unauthTick.status, 401);

    const fanTick = await fetch(`${baseUrl}/api/simulator/tick`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(fanTick.status, 403);

    const adminTick = await fetch(`${baseUrl}/api/simulator/tick`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminTick.status, 201);
    const tickBody = await adminTick.json();
    assert.equal(tickBody.match.matchId, DEMO_MATCH_ID);
    assert.ok(tickBody.ball.seq > statusBody.lastSeq);
  });
});
