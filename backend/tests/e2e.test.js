import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { resetChatRateLimits } from '../src/middleware/rateLimit.middleware.js';
import { Ball } from '../src/models/ball.model.js';
import { User } from '../src/models/user.model.js';
import {
  registerCommentaryHandlers,
  unregisterCommentaryHandlers,
} from '../src/services/commentary.service.js';
import {
  registerPredictionHandlers,
  unregisterPredictionHandlers,
} from '../src/services/prediction.service.js';
import {
  DEMO_MATCH_ID,
  demoSimulator,
  ensureDemoMatch,
} from '../src/services/simulator.service.js';
import { createWsServer } from '../src/sockets/wsServer.js';
import { hashPassword } from '../src/utils/auth.js';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_e2e_test';

const openWsClient = (url) =>
  new Promise((resolve, reject) => {
    const messages = [];
    const ws = new WebSocket(url);

    ws.on('message', (raw) => {
      messages.push(JSON.parse(String(raw)));
    });

    ws.on('open', () => {
      resolve({
        ws,
        messages,
        waitFor: async (predicate, timeoutMs = 5000) => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            if (predicate(messages)) return messages;
            await new Promise((r) => setTimeout(r, 20));
          }
          throw new Error(
            `Timed out waiting for WS messages. Got: ${JSON.stringify(
              messages.map((m) => ({ type: m.type, seq: m.seq, replayed: m.replayed }))
            )}`
          );
        },
        close: () =>
          new Promise((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res();
            ws.once('close', res);
            ws.close();
          }),
      });
    });

    ws.on('error', reject);
  });

describe('Phase 10 full-stack E2E contract tests', () => {
  let server;
  let wsHub;
  let baseUrl;
  let wsUrl;
  let fanToken;
  let adminToken;

  before(async () => {
    process.env.NODE_ENV = 'test';
    await connectDatabase(TEST_DB_URI);
    await mongoose.connection.dropDatabase();
    resetChatRateLimits();

    demoSimulator.stop();
    demoSimulator.oversLimit = 2;
    await ensureDemoMatch(2);

    await User.create({
      name: 'E2E Admin',
      email: 'e2e-admin@krikbuzz.test',
      passwordHash: await hashPassword('AdminPass123!'),
      role: 'admin',
    });

    registerPredictionHandlers();
    registerCommentaryHandlers();

    const app = createApp();
    server = http.createServer(app);
    wsHub = createWsServer(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws`;
  });

  after(async () => {
    demoSimulator.stop();
    unregisterPredictionHandlers();
    unregisterCommentaryHandlers();
    resetChatRateLimits();
    await wsHub.close();
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  const api = (path, { method = 'GET', body, token } = {}) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  it('verifies health API reports 200 ok with connected MongoDB', async () => {
    const res = await api('/api/health');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.database.status, 'connected');
  });

  it('verifies signup, login, JWT /me, and server-side RBAC contracts', async () => {
    const signupRes = await api('/api/auth/signup', {
      method: 'POST',
      body: {
        name: 'E2E Fan',
        email: 'e2e-fan@krikbuzz.test',
        password: 'FanPassword123!',
        role: 'admin', // Must be ignored
      },
    });
    assert.equal(signupRes.status, 201);
    const signupBody = await signupRes.json();
    assert.equal(signupBody.user.role, 'fan');
    fanToken = signupBody.token;

    const adminLoginRes = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'e2e-admin@krikbuzz.test', password: 'AdminPass123!' },
    });
    assert.equal(adminLoginRes.status, 200);
    adminToken = (await adminLoginRes.json()).token;

    assert.equal((await api('/api/auth/me')).status, 401);
    assert.equal((await api('/api/auth/me', { token: fanToken })).status, 200);
    assert.equal((await api('/api/auth/admin/status', { token: fanToken })).status, 403);
    assert.equal((await api('/api/auth/admin/status', { token: adminToken })).status, 200);
  });

  it('runs predictions, 15 concurrent WS clients with replay, async commentary, and auto-scoring', async () => {
    // 1. Place prediction before over 0 begins (6 balls of 1 run = 6 runs, 0 wickets -> 13 pts).
    const predRes = await api(`/api/matches/${DEMO_MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanToken,
      body: { over: 0, predictedRuns: 6, predictedWicket: false },
    });
    assert.equal(predRes.status, 201);

    // Duplicate prediction rejected with 409.
    const dupRes = await api(`/api/matches/${DEMO_MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanToken,
      body: { over: 0, predictedRuns: 10, predictedWicket: false },
    });
    assert.equal(dupRes.status, 409);

    // 2. Connect 10 live clients simultaneously before over 0 starts.
    const liveClients = await Promise.all(
      Array.from({ length: 10 }, () => openWsClient(`${wsUrl}?matchId=${DEMO_MATCH_ID}`))
    );
    await Promise.all(
      liveClients.map((c) => c.waitFor((m) => m.some((x) => x.type === 'snapshot')))
    );

    const rngOne = () => 0.4; // 1 run legal ball
    for (let i = 0; i < 3; i += 1) {
      await demoSimulator.tick(rngOne); // seq 1, 2, 3
    }

    // Over 0 is now locked (409) once ball 1 has been bowled.
    const lockedRes = await api(`/api/matches/${DEMO_MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanToken,
      body: { over: 0, predictedRuns: 6 },
    });
    assert.equal(lockedRes.status, 409);

    // 3. Connect 5 additional late-joining/reconnecting clients starting at staggered afterSeq offsets.
    const offsets = [0, 1, 2, 2, 3];
    const replayClients = await Promise.all(
      offsets.map((offset) => openWsClient(`${wsUrl}?matchId=${DEMO_MATCH_ID}&afterSeq=${offset}`))
    );

    // Bowl remaining 3 balls of over 0 while all 15 clients are connected/replaying.
    for (let i = 0; i < 3; i += 1) {
      await demoSimulator.tick(rngOne); // seq 4, 5, 6
    }

    try {
      assert.equal(wsHub.getStats().totalClients, 15);

      for (const client of liveClients) {
        await client.waitFor(
          (m) =>
            m.filter((x) => x.type === 'ball').length === 6 &&
            m.some((x) => x.type === 'leaderboard_update') &&
            m.some((x) => x.type === 'commentary_update' && x.seq === 6)
        );
        const seqs = client.messages.filter((x) => x.type === 'ball').map((x) => x.seq);
        assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6]);
      }

      for (let i = 0; i < replayClients.length; i += 1) {
        const expected = [];
        for (let s = offsets[i] + 1; s <= 6; s += 1) expected.push(s);
        await replayClients[i].waitFor(
          (m) => m.filter((x) => x.type === 'ball').map((x) => x.seq).includes(6)
        );
        const actual = replayClients[i].messages.filter((x) => x.type === 'ball').map((x) => x.seq);
        assert.deepEqual(actual, expected);
      }
    } finally {
      await Promise.all([...liveClients, ...replayClients].map((c) => c.close()));
    }

    // Confirm leaderboard shows E2E Fan with 13 pts (exact 6r = 10 + no wicket = 3).
    const lbRes = await api(`/api/matches/${DEMO_MATCH_ID}/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbBody = await lbRes.json();
    assert.equal(lbBody.leaderboard[0].userName, 'E2E Fan');
    assert.equal(lbBody.leaderboard[0].totalPoints, 13);

    // Confirm every persisted ball received async AI commentary.
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const missing = await Ball.countDocuments({ matchId: DEMO_MATCH_ID, commentary: null });
      if (missing === 0) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    const missingAfter = await Ball.countDocuments({ matchId: DEMO_MATCH_ID, commentary: null });
    assert.equal(missingAfter, 0);
  });

  it('verifies chat moderation 422, rate limiting 429, and grounded AI Q&A contracts', async () => {
    resetChatRateLimits();

    const blocked = await api(`/api/matches/${DEMO_MATCH_ID}/chat`, {
      method: 'POST',
      token: fanToken,
      body: { text: 'You idiot, buy free crypto!' },
    });
    assert.equal(blocked.status, 422);

    // Blocked message returns 422 and counts toward the 5-attempt/10s anti-spam window.
    for (let i = 1; i <= 4; i += 1) {
      const ok = await api(`/api/matches/${DEMO_MATCH_ID}/chat`, {
        method: 'POST',
        token: fanToken,
        body: { text: `Go India! Ball ${i}` },
      });
      assert.equal(ok.status, 201);
    }

    const limited = await api(`/api/matches/${DEMO_MATCH_ID}/chat`, {
      method: 'POST',
      token: fanToken,
      body: { text: 'Spamming message 6' },
    });
    assert.equal(limited.status, 429);

    const groundedRes = await api(`/api/matches/${DEMO_MATCH_ID}/ask`, {
      method: 'POST',
      body: { question: 'What is the current score?' },
    });
    assert.equal(groundedRes.status, 200);
    const groundedBody = await groundedRes.json();
    assert.equal(groundedBody.refused, false);
    assert.match(groundedBody.answer, /6\/0/);
    assert.match(groundedBody.answer, /1\.0/);

    const refusedRes = await api(`/api/matches/${DEMO_MATCH_ID}/ask`, {
      method: 'POST',
      body: { question: 'Who will win this match?' },
    });
    assert.equal(refusedRes.status, 200);
    const refusedBody = await refusedRes.json();
    assert.equal(refusedBody.refused, true);
  });
});
