import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import {
  DEMO_MATCH_ID,
  demoSimulator,
  ensureDemoMatch,
} from '../src/services/simulator.service.js';
import { createWsServer } from '../src/sockets/wsServer.js';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/krikbuzz_live_ws_test';

const connectClient = (url) =>
  new Promise((resolve, reject) => {
    const messages = [];
    const waiters = [];
    const ws = new WebSocket(url);

    const notifyWaiters = () => {
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        const w = waiters[i];
        if (w.predicate(messages)) {
          clearTimeout(w.timer);
          waiters.splice(i, 1);
          w.resolve([...messages]);
        }
      }
    };

    ws.on('message', (data) => {
      messages.push(JSON.parse(String(data)));
      notifyWaiters();
    });

    ws.on('open', () => {
      resolve({
        ws,
        messages,
        waitFor: (predicate, timeoutMs = 4000) => {
          if (predicate(messages)) return Promise.resolve([...messages]);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              rej(
                new Error(
                  `Timed out waiting for WS condition. Received ${messages.length} msgs: ${JSON.stringify(
                    messages.map((m) => ({ type: m.type, seq: m.seq, replayed: m.replayed }))
                  )}`
                )
              );
            }, timeoutMs);
            waiters.push({ predicate, resolve: res, timer });
          });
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

const getBallSeqs = (messages) => messages.filter((m) => m.type === 'ball').map((m) => m.seq);

describe('Phase 5 WebSocket realtime system', () => {
  let server;
  let wsHub;
  let wsUrl;

  before(async () => {
    process.env.NODE_ENV = 'test';
    await connectDatabase(TEST_DB_URI);
    await mongoose.connection.dropDatabase();

    demoSimulator.stop();
    demoSimulator.oversLimit = 5;
    await ensureDemoMatch(5);

    const app = createApp();
    server = http.createServer(app);
    wsHub = createWsServer(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    wsUrl = `ws://127.0.0.1:${port}/ws`;
  });

  after(async () => {
    demoSimulator.stop();
    await wsHub.close();
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  it('sends connected + snapshot and responds to ping', async () => {
    const client = await connectClient(`${wsUrl}?matchId=${DEMO_MATCH_ID}`);
    try {
      const msgs = await client.waitFor(
        (m) => m.some((x) => x.type === 'connected') && m.some((x) => x.type === 'snapshot')
      );
      const snapshot = msgs.find((x) => x.type === 'snapshot');
      assert.equal(snapshot.matchId, DEMO_MATCH_ID);
      assert.equal(snapshot.match.matchId, DEMO_MATCH_ID);

      client.ws.send(JSON.stringify({ type: 'ping' }));
      const afterPing = await client.waitFor((m) => m.some((x) => x.type === 'pong'));
      assert.ok(afterPing.some((x) => x.type === 'pong'));
      assert.equal(wsHub.getStats().totalClients, 1);
    } finally {
      await client.close();
    }
  });

  it('replays missed balls on reconnect without missing or duplicating any seq', async () => {
    const rng = () => 0.4; // deterministic 1-run legal ball

    // Client receives live balls 1, 2, 3.
    const clientA = await connectClient(`${wsUrl}?matchId=${DEMO_MATCH_ID}`);
    await clientA.waitFor((m) => m.some((x) => x.type === 'snapshot'));

    await demoSimulator.tick(rng); // seq 1
    await demoSimulator.tick(rng); // seq 2
    await demoSimulator.tick(rng); // seq 3

    await clientA.waitFor((m) => getBallSeqs(m).length === 3);
    assert.deepEqual(getBallSeqs(clientA.messages), [1, 2, 3]);
    await clientA.close();

    // Balls 4, 5, 6 happen while Client A is offline.
    await demoSimulator.tick(rng); // seq 4
    await demoSimulator.tick(rng); // seq 5
    await demoSimulator.tick(rng); // seq 6

    // Reconnect using required ?since=<seq> contract parameter.
    const reconnected = await connectClient(`${wsUrl}?matchId=${DEMO_MATCH_ID}&since=3`);
    try {
      await reconnected.waitFor((m) => m.some((x) => x.type === 'replay_end'));

      // Live ball 7 arrives right after replay.
      await demoSimulator.tick(rng); // seq 7
      await reconnected.waitFor((m) => getBallSeqs(m).includes(7));

      const ballMsgs = reconnected.messages.filter((m) => m.type === 'ball');
      assert.deepEqual(
        ballMsgs.map((b) => b.seq),
        [4, 5, 6, 7]
      );
      assert.deepEqual(
        ballMsgs.map((b) => b.replayed),
        [true, true, true, false]
      );

      // Verify zero duplicate seqs.
      const uniqueSeqs = new Set(ballMsgs.map((b) => b.seq));
      assert.equal(uniqueSeqs.size, ballMsgs.length);
    } finally {
      await reconnected.close();
    }
  });

  it('supports on-demand replay requests over an open connection', async () => {
    const client = await connectClient(`${wsUrl}?matchId=${DEMO_MATCH_ID}`);
    try {
      await client.waitFor((m) => m.some((x) => x.type === 'snapshot'));
      client.ws.send(JSON.stringify({ type: 'replay', afterSeq: 4 }));
      await client.waitFor((m) => m.some((x) => x.type === 'replay_end'));

      assert.deepEqual(getBallSeqs(client.messages), [5, 6, 7]);
    } finally {
      await client.close();
    }
  });

  it('handles 10 simultaneous live and reconnecting clients with zero misses or duplicates', async () => {
    const rng = () => 0.4;
    const liveClients = [];
    const replayOffsets = [0, 2, 4, 5, 6];
    const replayClients = [];

    try {
      // Connect 5 fresh live clients + 5 staggered reconnecting clients simultaneously.
      const livePromises = Array.from({ length: 5 }, () =>
        connectClient(`${wsUrl}?matchId=${DEMO_MATCH_ID}`)
      );
      const replayPromises = replayOffsets.map((offset) =>
        connectClient(`${wsUrl}?matchId=${DEMO_MATCH_ID}&afterSeq=${offset}`)
      );

      const [connectedLive, connectedReplay] = await Promise.all([
        Promise.all(livePromises),
        Promise.all(replayPromises),
      ]);
      liveClients.push(...connectedLive);
      replayClients.push(...connectedReplay);

      // Broadcast balls 8, 9, 10 while all 10 clients are connected/replaying.
      await Promise.all(liveClients.map((c) => c.waitFor((m) => m.some((x) => x.type === 'snapshot'))));
      await demoSimulator.tick(rng); // seq 8
      await demoSimulator.tick(rng); // seq 9
      await demoSimulator.tick(rng); // seq 10

      assert.equal(wsHub.getStats().totalClients, 10);

      for (const client of liveClients) {
        await client.waitFor((m) => getBallSeqs(m).includes(10));
        assert.deepEqual(getBallSeqs(client.messages), [8, 9, 10]);
      }

      for (let i = 0; i < replayClients.length; i += 1) {
        const client = replayClients[i];
        const expectedSeqs = [];
        for (let s = replayOffsets[i] + 1; s <= 10; s += 1) {
          expectedSeqs.push(s);
        }
        await client.waitFor((m) => getBallSeqs(m).includes(10));
        const actualSeqs = getBallSeqs(client.messages);
        assert.deepEqual(actualSeqs, expectedSeqs);
      }
    } finally {
      await Promise.all([...liveClients, ...replayClients].map((c) => c.close()));
    }

    const deadline = Date.now() + 1000;
    while (wsHub.getStats().totalClients > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(wsHub.getStats().totalClients, 0);
  });

  it('fans out every ball to 50 simultaneous clients within 1 second (M3 eval target)', async () => {
    const rng = () => 0.4;
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => connectClient(`${wsUrl}?matchId=${DEMO_MATCH_ID}`))
    );

    try {
      await Promise.all(clients.map((c) => c.waitFor((m) => m.some((x) => x.type === 'snapshot'))));
      assert.equal(wsHub.getStats().totalClients, 50);

      const start = Date.now();
      const result = await demoSimulator.tick(rng); // seq 11
      const targetSeq = result.ball.seq;

      await Promise.all(
        clients.map((c) => c.waitFor((m) => getBallSeqs(m).includes(targetSeq), 1000))
      );
      const fanoutMs = Date.now() - start;

      assert.ok(fanoutMs < 1000, `Expected 50-client fan-out under 1000ms, took ${fanoutMs}ms`);
      for (const client of clients) {
        const received = getBallSeqs(client.messages);
        assert.deepEqual(received, [targetSeq]);
      }
    } finally {
      await Promise.all(clients.map((c) => c.close()));
    }
  });
});
