import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { resetChatRateLimits } from '../src/middleware/rateLimit.middleware.js';
import { ChatMessage } from '../src/models/chatMessage.model.js';
import { User } from '../src/models/user.model.js';
import { createMatch } from '../src/services/match.service.js';
import { runLocalModeration } from '../src/services/moderation.service.js';
import { createWsServer } from '../src/sockets/wsServer.js';
import { hashPassword, signAuthToken } from '../src/utils/auth.js';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_chat_test';

describe('Phase 7 fan chat, rate limiting & moderation', () => {
  let server;
  let wsHub;
  let baseUrl;
  let wsUrl;
  let fanToken;
  let secondFanToken;

  const MATCH_ID = 'chat-test-match';

  before(async () => {
    process.env.NODE_ENV = 'test';
    await connectDatabase(TEST_DB_URI);
    await mongoose.connection.dropDatabase();
    resetChatRateLimits();

    const fan = await User.create({
      name: 'Chat Fan',
      email: 'chatfan@krikbuzz.test',
      passwordHash: await hashPassword('FanPass123!'),
      role: 'fan',
    });
    const fan2 = await User.create({
      name: 'Second Fan',
      email: 'chatfan2@krikbuzz.test',
      passwordHash: await hashPassword('FanPass123!'),
      role: 'fan',
    });

    fanToken = signAuthToken(fan);
    secondFanToken = signAuthToken(fan2);

    await createMatch({
      matchId: MATCH_ID,
      title: 'India vs Australia – Chat Test',
      format: 'T20',
      oversLimit: 5,
      teams: {
        home: { name: 'India', shortName: 'IND', players: ['Rohit', 'Virat'] },
        away: { name: 'Australia', shortName: 'AUS', players: ['Head', 'Starc'] },
      },
    });

    const app = createApp();
    server = http.createServer(app);
    wsHub = createWsServer(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws?matchId=${MATCH_ID}`;
  });

  after(async () => {
    resetChatRateLimits();
    await wsHub.close();
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  const postChat = (text, token) =>
    fetch(`${baseUrl}/api/matches/${MATCH_ID}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ text }),
    });

  it('local moderation allows normal cricket banter and flags abuse/spam', () => {
    assert.equal(runLocalModeration('What a massive six by Rohit!').allowed, true);
    assert.equal(runLocalModeration('Poor bowling from Starc that over.').allowed, true);
    assert.equal(runLocalModeration('You are a total idiot!').allowed, false);
    assert.equal(runLocalModeration('Click here now for free crypto!').allowed, false);
    assert.equal(runLocalModeration('gooooooooooooooal').allowed, false);
  });

  it('requires authentication and validates message text', async () => {
    const unauth = await postChat('Hello!');
    assert.equal(unauth.status, 401);

    const empty = await postChat('   ', fanToken);
    assert.equal(empty.status, 400);

    const tooLong = await postChat('x'.repeat(401), fanToken);
    assert.equal(tooLong.status, 400);
  });

  it('persists approved messages and broadcasts them in real time over /ws', async () => {
    const received = [];
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', reject);
    });

    ws.on('message', (data) => {
      const parsed = JSON.parse(String(data));
      if (parsed.type === 'chat_message') {
        received.push(parsed);
      }
    });

    // Wait briefly for snapshot subscription to settle.
    await new Promise((r) => setTimeout(r, 80));

    try {
      const res = await postChat('Incredible yorker from Bumrah!', fanToken);
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.message.text, 'Incredible yorker from Bumrah!');
      assert.equal(body.message.userName, 'Chat Fan');

      const deadline = Date.now() + 2000;
      while (received.length === 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }

      assert.equal(received.length, 1);
      assert.equal(received[0].message.text, 'Incredible yorker from Bumrah!');

      const histRes = await fetch(`${baseUrl}/api/matches/${MATCH_ID}/chat`);
      assert.equal(histRes.status, 200);
      const histBody = await histRes.json();
      assert.equal(histBody.messages.length, 1);
    } finally {
      ws.close();
    }
  });

  it('returns HTTP 422 for moderated/blocked messages and does not persist them', async () => {
    const blockedRes = await postChat('You stupid bastard, fixed match!', secondFanToken);
    assert.equal(blockedRes.status, 422);
    const body = await blockedRes.json();
    assert.equal(body.error, 'ModerationBlocked');
    assert.ok(Array.isArray(body.categories) && body.categories.length > 0);
    assert.equal(typeof body.reason, 'string');

    const count = await ChatMessage.countDocuments({ matchId: MATCH_ID });
    assert.equal(count, 1);
  });

  it('enforces per-user sliding-window rate limiting with HTTP 429', async () => {
    resetChatRateLimits();
    // Default limit: 5 messages per 10s window.
    for (let i = 1; i <= 5; i += 1) {
      const res = await postChat(`Cheering ball ${i}!`, fanToken);
      assert.equal(res.status, 201);
    }

    const limitedRes = await postChat('Cheering ball 6!', fanToken);
    assert.equal(limitedRes.status, 429);
    const retryAfter = limitedRes.headers.get('retry-after');
    assert.ok(retryAfter && Number(retryAfter) >= 1);

    // Another user should NOT be affected by fanToken's rate limit.
    const otherUserRes = await postChat('Great shot!', secondFanToken);
    assert.equal(otherUserRes.status, 201);
  });
});
