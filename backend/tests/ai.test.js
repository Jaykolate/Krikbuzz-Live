import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { Ball } from '../src/models/ball.model.js';
import {
  buildLocalCommentary,
  registerCommentaryHandlers,
  setCommentaryGenerator,
  unregisterCommentaryHandlers,
} from '../src/services/commentary.service.js';
import { createMatch, recordDelivery } from '../src/services/match.service.js';
import { createWsServer } from '../src/sockets/wsServer.js';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_ai_test';

describe('Phase 8 AI commentary & grounded Ask the Match', () => {
  let server;
  let wsHub;
  let baseUrl;
  let wsUrl;

  const MATCH_ID = 'ai-test-match';

  before(async () => {
    process.env.NODE_ENV = 'test';
    await connectDatabase(TEST_DB_URI);
    await mongoose.connection.dropDatabase();

    registerCommentaryHandlers();

    await createMatch({
      matchId: MATCH_ID,
      title: 'India vs Australia – AI Test',
      format: 'T20',
      oversLimit: 5,
      venue: 'Wankhede Stadium, Mumbai',
      teams: {
        home: { name: 'India', shortName: 'IND', players: ['Rohit Sharma', 'Virat Kohli', 'Jasprit Bumrah'] },
        away: { name: 'Australia', shortName: 'AUS', players: ['Travis Head', 'Mitchell Starc'] },
      },
      toss: { winner: 'IND', decision: 'bat' },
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
    setCommentaryGenerator(null);
    unregisterCommentaryHandlers();
    await wsHub.close();
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  const ask = (question) =>
    fetch(`${baseUrl}/api/matches/${MATCH_ID}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });

  it('generates commentary asynchronously without blocking live ball broadcast', async () => {
    const events = [];
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', reject);
    });
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'ball' || msg.type === 'commentary_update') {
        events.push({ type: msg.type, seq: msg.seq, time: Date.now(), commentary: msg.commentary });
      }
    });

    await new Promise((r) => setTimeout(r, 80));

    // Hold commentary open on a manual gate to prove the live feed NEVER waits for it.
    let releaseCommentary;
    let commentaryFinished = false;
    const commentaryStarted = new Promise((resStarted) => {
      setCommentaryGenerator(async (ball, innings) => {
        resStarted();
        await new Promise((resolve) => {
          releaseCommentary = resolve;
        });
        commentaryFinished = true;
        return { text: buildLocalCommentary(ball, innings), provider: 'local' };
      });
    });

    try {
      const recorded = await recordDelivery(MATCH_ID, {
        batter: 'Rohit Sharma',
        bowler: 'Mitchell Starc',
        runsBat: 6,
      });

      assert.equal(recorded.ball.seq, 1);
      assert.equal(recorded.ball.commentary, null);

      const ballDeadline = Date.now() + 2000;
      while (!events.some((e) => e.type === 'ball' && e.seq === 1) && Date.now() < ballDeadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      await commentaryStarted;

      // Live ball is persisted AND broadcast over WebSocket while commentary is still blocked!
      assert.equal(commentaryFinished, false);
      assert.ok(events.some((e) => e.type === 'ball' && e.seq === 1));
      assert.equal(events.some((e) => e.type === 'commentary_update' && e.seq === 1), false);

      // Now release commentary and verify it persists & broadcasts separately.
      releaseCommentary();

      const deadline = Date.now() + 2000;
      while (!events.some((e) => e.type === 'commentary_update' && e.seq === 1) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }

      const ballEvent = events.find((e) => e.type === 'ball' && e.seq === 1);
      const commEvent = events.find((e) => e.type === 'commentary_update' && e.seq === 1);
      assert.ok(ballEvent, 'Live ball event must arrive');
      assert.ok(commEvent, 'Commentary update must arrive asynchronously');
      assert.ok(commEvent.time >= ballEvent.time);
      assert.match(commEvent.commentary, /Rohit Sharma/);

      const savedBall = await Ball.findOne({ matchId: MATCH_ID, seq: 1 }).lean();
      assert.ok(savedBall.commentary && savedBall.commentary.length > 0);
    } finally {
      if (releaseCommentary) releaseCommentary();
      setCommentaryGenerator(null);
      ws.close();
    }
  });

  it('persists commentary for mixed deliveries (four, wide, wicket)', async () => {
    await recordDelivery(MATCH_ID, {
      batter: 'Rohit Sharma',
      bowler: 'Mitchell Starc',
      runsBat: 4,
    }); // seq 2
    await recordDelivery(MATCH_ID, {
      batter: 'Rohit Sharma',
      bowler: 'Mitchell Starc',
      extraType: 'wide',
      extraRuns: 1,
    }); // seq 3
    await recordDelivery(MATCH_ID, {
      batter: 'Rohit Sharma',
      bowler: 'Mitchell Starc',
      isWicket: true,
      wicketType: 'bowled',
    }); // seq 4

    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const missing = await Ball.countDocuments({ matchId: MATCH_ID, commentary: null });
      if (missing === 0) break;
      await new Promise((r) => setTimeout(r, 30));
    }

    const balls = await Ball.find({ matchId: MATCH_ID }).sort({ seq: 1 }).lean();
    assert.equal(balls.length, 4);
    for (const ball of balls) {
      assert.ok(ball.commentary && ball.commentary.length > 5, `Missing commentary on seq ${ball.seq}`);
    }
  });

  it('answers grounded match questions accurately from stored database records', async () => {
    // Score so far: 6 + 4 + 1(wide) + 0(W) = 11/1 in 0.3 overs.
    const scoreRes = await ask('What is the current score?');
    assert.equal(scoreRes.status, 200);
    const scoreBody = await scoreRes.json();
    assert.equal(scoreBody.grounded, true);
    assert.equal(scoreBody.refused, false);
    assert.match(scoreBody.answer, /11\/1/);
    assert.match(scoreBody.answer, /0\.3/);

    const extrasRes = await ask('How many extras have been bowled?');
    const extrasBody = await extrasRes.json();
    assert.equal(extrasBody.refused, false);
    assert.match(extrasBody.answer, /1 extras/);
    assert.match(extrasBody.answer, /1 wides/);

    const playerRes = await ask('How many runs has Rohit Sharma scored?');
    const playerBody = await playerRes.json();
    assert.equal(playerBody.refused, false);
    assert.match(playerBody.answer, /10 runs/);
    assert.match(playerBody.answer, /1 fours/);
    assert.match(playerBody.answer, /1 sixes/);

    const bowlerRes = await ask('Who is the top bowler?');
    const bowlerBody = await bowlerRes.json();
    assert.equal(bowlerBody.refused, false);
    assert.match(bowlerBody.answer, /Mitchell Starc/);
    assert.match(bowlerBody.answer, /1\/11/);

    const lastBallRes = await ask('What happened on the last ball?');
    const lastBallBody = await lastBallRes.json();
    assert.equal(lastBallBody.refused, false);
    assert.match(lastBallBody.answer, /wicket/i);

    const venueRes = await ask('Where is this match played?');
    const venueBody = await venueRes.json();
    assert.equal(venueBody.refused, false);
    assert.match(venueBody.answer, /Wankhede Stadium/);
  });

  it('refuses unsupported, speculative, external, and off-topic questions', async () => {
    const unsupportedQuestions = [
      'Who will win this match?',
      "What is Virat Kohli's career ODI average?",
      'What is the weather forecast tomorrow?',
      'What is the capital of France?',
      'How many runs did Sachin Tendulkar score?',
      'Can you predict the next ball?',
    ];

    for (const q of unsupportedQuestions) {
      const res = await ask(q);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.grounded, true);
      assert.equal(body.refused, true, `Expected refusal for question: "${q}"`);
    }
  });
});
