import { WebSocket, WebSocketServer } from 'ws';
import { getMatchBalls, getMatchScoreboard } from '../services/match.service.js';
import { matchEvents } from '../services/matchEvents.js';
import { DEMO_MATCH_ID } from '../services/simulator.service.js';

const REPLAY_BATCH_SIZE = 500;
const HEARTBEAT_INTERVAL_MS = 30000;

const parseAfterSeq = (raw) => {
  if (raw === null || raw === undefined || raw === '') return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return parsed;
};

const safeSend = (socket, payload) => {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
};

export const createWsServer = (httpServer) => {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  const clientsByMatch = new Map();

  const addClientToMatch = (client, matchId) => {
    if (client.matchId && clientsByMatch.has(client.matchId)) {
      const prevSet = clientsByMatch.get(client.matchId);
      prevSet.delete(client);
      if (prevSet.size === 0) clientsByMatch.delete(client.matchId);
    }

    client.matchId = matchId;
    if (!clientsByMatch.has(matchId)) {
      clientsByMatch.set(matchId, new Set());
    }
    clientsByMatch.get(matchId).add(client);
  };

  const removeClient = (client) => {
    if (!client.matchId) return;
    const set = clientsByMatch.get(client.matchId);
    if (set) {
      set.delete(client);
      if (set.size === 0) clientsByMatch.delete(client.matchId);
    }
    client.matchId = null;
  };

  const deliverLiveBall = (client, event) => {
    const seq = event.ball?.seq;
    if (typeof seq !== 'number') return;

    if (client.replaying) {
      client.pendingQueue.push(event);
      return;
    }

    if (client.lastSentSeq !== null && seq <= client.lastSentSeq) {
      return;
    }

    safeSend(client.ws, {
      type: 'ball',
      replayed: false,
      matchId: event.matchId,
      seq,
      ball: event.ball,
      innings: event.innings,
      match: event.match,
    });
    client.lastSentSeq = seq;
  };

  const flushPendingQueue = (client) => {
    if (client.pendingQueue.length === 0) return;

    const queued = client.pendingQueue.sort((a, b) => a.ball.seq - b.ball.seq);
    client.pendingQueue = [];

    for (const event of queued) {
      const seq = event.ball.seq;
      if (client.lastSentSeq !== null && seq <= client.lastSentSeq) {
        continue;
      }

      safeSend(client.ws, {
        type: 'ball',
        replayed: false,
        matchId: event.matchId,
        seq,
        ball: event.ball,
        innings: event.innings,
        match: event.match,
      });
      client.lastSentSeq = seq;
    }
  };

  const sendReplay = async (client, matchId, afterSeq) => {
    client.replaying = true;
    client.lastSentSeq = afterSeq;

    try {
      let cursor = afterSeq;
      let totalSent = 0;
      const allReplayBalls = [];
      let latestSeq = afterSeq;

      // Read all missed balls in ascending sequence order.
      while (true) {
        const page = await getMatchBalls(matchId, {
          afterSeq: cursor,
          limit: REPLAY_BATCH_SIZE,
        });
        latestSeq = Math.max(latestSeq, page.lastSeq || 0);

        if (page.balls.length === 0) break;

        for (const ball of page.balls) {
          allReplayBalls.push(ball);
          cursor = ball.seq;
        }

        if (page.balls.length < REPLAY_BATCH_SIZE) break;
      }

      const scoreboard = await getMatchScoreboard(matchId);

      if (client.ws.readyState !== WebSocket.OPEN || client.matchId !== matchId) {
        return;
      }

      safeSend(client.ws, {
        type: 'replay_start',
        matchId,
        afterSeq,
        count: allReplayBalls.length,
        lastSeq: latestSeq,
      });

      for (const ball of allReplayBalls) {
        if (ball.seq > client.lastSentSeq) {
          safeSend(client.ws, {
            type: 'ball',
            replayed: true,
            matchId,
            seq: ball.seq,
            ball,
          });
          client.lastSentSeq = ball.seq;
          totalSent += 1;
        }
      }

      safeSend(client.ws, {
        type: 'replay_end',
        matchId,
        count: totalSent,
        lastSeq: client.lastSentSeq,
        match: scoreboard.match,
        innings: scoreboard.innings,
      });
    } catch (err) {
      if (err.statusCode === 404) {
        safeSend(client.ws, {
          type: 'error',
          code: 'MATCH_NOT_FOUND',
          message: `Match '${matchId}' not found.`,
        });
      } else {
        safeSend(client.ws, {
          type: 'error',
          code: 'REPLAY_ERROR',
          message: err.message || 'Failed to replay match events.',
        });
      }
    } finally {
      // Flush any live balls that arrived while reading from MongoDB, deduplicating by seq.
      flushPendingQueue(client);
      client.replaying = false;
    }
  };

  const sendSnapshot = async (client, matchId) => {
    client.replaying = true;
    try {
      const scoreboard = await getMatchScoreboard(matchId);

      if (client.ws.readyState !== WebSocket.OPEN || client.matchId !== matchId) {
        return;
      }

      client.lastSentSeq = scoreboard.match.lastSeq || 0;
      safeSend(client.ws, {
        type: 'snapshot',
        matchId,
        match: scoreboard.match,
        innings: scoreboard.innings,
        recentBalls: scoreboard.recentBalls,
      });
    } catch (err) {
      if (err.statusCode === 404) {
        client.lastSentSeq = 0;
        safeSend(client.ws, {
          type: 'error',
          code: 'MATCH_NOT_FOUND',
          message: `Match '${matchId}' not found.`,
        });
      } else {
        safeSend(client.ws, {
          type: 'error',
          code: 'SNAPSHOT_ERROR',
          message: err.message || 'Failed to load match snapshot.',
        });
      }
    } finally {
      flushPendingQueue(client);
      client.replaying = false;
    }
  };

  const subscribeClient = async (client, matchId, afterSeq) => {
    client.pendingQueue = [];
    client.replaying = true;
    client.lastSentSeq = afterSeq;
    addClientToMatch(client, matchId);

    safeSend(client.ws, {
      type: 'connected',
      matchId,
      afterSeq,
      serverTime: new Date().toISOString(),
    });

    if (afterSeq !== null) {
      await sendReplay(client, matchId, afterSeq);
    } else {
      await sendSnapshot(client, matchId);
    }
  };

  const onBallEvent = (event) => {
    const subscribers = clientsByMatch.get(event.matchId);
    if (!subscribers || subscribers.size === 0) return;

    for (const client of subscribers) {
      deliverLiveBall(client, event);
    }
  };

  const onCycleResetEvent = (event) => {
    const subscribers = clientsByMatch.get(event.matchId);
    if (!subscribers || subscribers.size === 0) return;

    for (const client of subscribers) {
      safeSend(client.ws, {
        type: 'cycle_reset',
        matchId: event.matchId,
        cycle: event.cycle,
        match: event.match,
        innings: event.innings,
      });
    }
  };

  const onLeaderboardUpdateEvent = (event) => {
    const subscribers = clientsByMatch.get(event.matchId);
    if (!subscribers || subscribers.size === 0) return;

    for (const client of subscribers) {
      safeSend(client.ws, {
        type: 'leaderboard_update',
        ...event,
      });
    }
  };

  const onChatMessageEvent = (event) => {
    const subscribers = clientsByMatch.get(event.matchId);
    if (!subscribers || subscribers.size === 0) return;

    for (const client of subscribers) {
      safeSend(client.ws, {
        type: 'chat_message',
        matchId: event.matchId,
        message: event.message,
      });
    }
  };

  const onCommentaryUpdateEvent = (event) => {
    const subscribers = clientsByMatch.get(event.matchId);
    if (!subscribers || subscribers.size === 0) return;

    for (const client of subscribers) {
      safeSend(client.ws, {
        type: 'commentary_update',
        ...event,
      });
    }
  };

  const onInningsSummaryEvent = (event) => {
    const subscribers = clientsByMatch.get(event.matchId);
    if (!subscribers || subscribers.size === 0) return;

    for (const client of subscribers) {
      safeSend(client.ws, {
        type: 'innings_summary',
        ...event,
      });
    }
  };

  matchEvents.on('ball', onBallEvent);
  matchEvents.on('cycle_reset', onCycleResetEvent);
  matchEvents.on('leaderboard_update', onLeaderboardUpdateEvent);
  matchEvents.on('chat_message', onChatMessageEvent);
  matchEvents.on('commentary_update', onCommentaryUpdateEvent);
  matchEvents.on('innings_summary', onInningsSummaryEvent);

  wss.on('connection', (ws, req) => {
    let url;
    try {
      url = new URL(req.url || '/ws', 'http://localhost');
    } catch {
      url = new URL('/ws', 'http://localhost');
    }

    const matchId = (url.searchParams.get('matchId') || DEMO_MATCH_ID).trim() || DEMO_MATCH_ID;
    const rawSince = url.searchParams.has('since')
      ? url.searchParams.get('since')
      : url.searchParams.get('afterSeq');
    const afterSeq = parseAfterSeq(rawSince);

    const client = {
      ws,
      matchId: null,
      lastSentSeq: null,
      replaying: false,
      pendingQueue: [],
      isAlive: true,
    };

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        safeSend(ws, {
          type: 'error',
          code: 'INVALID_JSON',
          message: 'Messages must be valid JSON.',
        });
        return;
      }

      if (msg?.type === 'ping') {
        safeSend(ws, { type: 'pong', serverTime: new Date().toISOString() });
        return;
      }

      if (msg?.type === 'replay') {
        const reqAfterSeq = parseAfterSeq(
          msg.since !== undefined ? msg.since : msg.afterSeq
        );
        if (reqAfterSeq === null) {
          safeSend(ws, {
            type: 'error',
            code: 'INVALID_SINCE',
            message: 'since (or afterSeq) must be a non-negative integer.',
          });
          return;
        }
        await sendReplay(client, client.matchId || matchId, reqAfterSeq);
        return;
      }

      if (msg?.type === 'subscribe') {
        const nextMatchId =
          typeof msg.matchId === 'string' && msg.matchId.trim()
            ? msg.matchId.trim()
            : DEMO_MATCH_ID;
        const nextAfterSeq = parseAfterSeq(
          msg.since !== undefined ? msg.since : msg.afterSeq
        );
        await subscribeClient(client, nextMatchId, nextAfterSeq);
      }
    });

    ws.on('close', () => {
      removeClient(client);
    });

    ws.on('error', () => {
      removeClient(client);
    });

    subscribeClient(client, matchId, afterSeq);
  });

  const heartbeat = setInterval(() => {
    for (const subscribers of clientsByMatch.values()) {
      for (const client of subscribers) {
        if (!client.isAlive) {
          removeClient(client);
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        client.ws.ping();
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  if (typeof heartbeat.unref === 'function') {
    heartbeat.unref();
  }

  const getStats = () => {
    const byMatch = {};
    let totalClients = 0;
    for (const [mId, set] of clientsByMatch.entries()) {
      byMatch[mId] = set.size;
      totalClients += set.size;
    }
    return { path: '/ws', totalClients, byMatch };
  };

  const broadcast = (matchId, payload) => {
    const subscribers = clientsByMatch.get(matchId);
    if (!subscribers || subscribers.size === 0) return 0;
    for (const client of subscribers) {
      safeSend(client.ws, payload);
    }
    return subscribers.size;
  };

  const close = () =>
    new Promise((resolve) => {
      clearInterval(heartbeat);
      matchEvents.off('ball', onBallEvent);
      matchEvents.off('cycle_reset', onCycleResetEvent);
      matchEvents.off('leaderboard_update', onLeaderboardUpdateEvent);
      matchEvents.off('chat_message', onChatMessageEvent);
      matchEvents.off('commentary_update', onCommentaryUpdateEvent);
      matchEvents.off('innings_summary', onInningsSummaryEvent);

      for (const ws of wss.clients) {
        ws.close(1001, 'Server shutting down');
      }
      wss.close(() => resolve());
    });

  return { wss, getStats, broadcast, close };
};
