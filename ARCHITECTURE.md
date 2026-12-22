# Krikbuzz Live — System Architecture

This document describes the architecture, data model, realtime protocol, AI pipelines, security controls, and deployment topology for **Krikbuzz Live — A Live Cricket Match Centre with AI**.

---

## 1. High-Level Overview

```mermaid
flowchart TB
  subgraph Client["Frontend (React 18 + Vite)"]
    UI["Mobile-First Match Centre UI"]
    AuthHook["useAuth (JWT Persistence)"]
    LiveHook["useMatchLive (REST + WS Replay)"]
  end

  subgraph Backend["Backend (Node.js 20+ / Express 4)"]
    REST["REST API (/api/*)"]
    WSHub["WebSocket Hub (/ws)"]
    AuthMW["JWT Auth & RBAC Middleware"]
    RateMW["Sliding-Window Chat Rate Limiter (429)"]
    MatchSvc["Match & Scoring Service"]
    Sim["Always-Live 'demo' Simulator (2.5s)"]
    PredSvc["Predictions & Leaderboard Service"]
    ChatSvc["Fan Chat & Moderation Service (422)"]
    CommSvc["Async AI Commentary Service"]
    QASvc["Grounded Match Q&A Service"]
    Bus["matchEvents (EventEmitter)"]
  end

  subgraph External["Data & Optional AI"]
    Mongo[("MongoDB (Mongoose 8)")]
    LLM["Optional Gemini / OpenAI API"]
  end

  UI --> AuthHook
  UI --> LiveHook
  AuthHook -->|HTTPS| REST
  LiveHook -->|HTTPS Snapshot| REST
  LiveHook <-->|WSS /ws?matchId=demo&afterSeq=n| WSHub

  REST --> AuthMW --> MatchSvc
  REST --> RateMW --> ChatSvc
  REST --> PredSvc
  REST --> QASvc

  Sim -->|recordDelivery| MatchSvc
  MatchSvc -->|emit 'ball'| Bus
  Sim -->|emit 'cycle_reset'| Bus
  PredSvc -->|emit 'leaderboard_update'| Bus
  ChatSvc -->|emit 'chat_message'| Bus
  CommSvc -->|emit 'commentary_update'| Bus

  Bus --> WSHub
  Bus --> PredSvc
  Bus -->|setImmediate| CommSvc

  MatchSvc --> Mongo
  PredSvc --> Mongo
  ChatSvc --> Mongo
  CommSvc --> Mongo
  QASvc --> Mongo

  ChatSvc -.->|Optional| LLM
  CommSvc -.->|Optional| LLM
  QASvc -.->|Optional| LLM
```

### Core Architectural Principles

1. **Single source of truth for scoring:** Every delivery (manual admin API or live simulator) goes through `recordDelivery()` in [match.service.js](./backend/src/services/match.service.js). Innings totals are recalculated directly from persisted `Ball` documents using pure functions in [scoring.service.js](./backend/src/services/scoring.service.js).
2. **Strictly monotonic event ordering:** Each match maintains an atomically incremented `lastSeq` counter. Every delivery receives a unique, strictly increasing `seq` (`1, 2, 3, ...`) — even across looping `demo` match cycles.
3. **Never block the live feed:** Ball persistence and WebSocket broadcast happen synchronously on the critical path; AI commentary generation executes asynchronously via `setImmediate()` and pushes a separate `commentary_update` event once ready.
4. **Zero-hallucination AI:** Grounded Q&A computes exact facts from MongoDB first, constrains any optional LLM call strictly to that JSON payload, and explicitly refuses unsupported, speculative, external, or unknown-player questions.
5. **Graceful offline AI operation:** Moderation, commentary, and grounded Q&A all have deterministic local implementations when no external LLM API key is configured.

---

## 2. Data Model & Indexing Strategy

```mermaid
erDiagram
  USER ||--o{ PREDICTION : submits
  USER ||--o{ LEADERBOARD_ENTRY : ranks_in
  USER ||--o{ CHAT_MESSAGE : posts
  MATCH ||--|{ INNINGS : contains
  MATCH ||--o{ BALL : records
  MATCH ||--o{ PREDICTION : tracks
  MATCH ||--o{ LEADERBOARD_ENTRY : scores
  MATCH ||--o{ CHAT_MESSAGE : hosts

  USER {
    ObjectId _id PK
    string name
    string email UK
    string passwordHash
    string role "fan | admin"
  }
  MATCH {
    string matchId UK "e.g. demo"
    string status "scheduled | live | innings_break | completed"
    number oversLimit
    number currentInningsNumber "1 | 2"
    number lastSeq "atomic monotonic counter"
    number cycle "increments on demo reset"
    string result
  }
  INNINGS {
    string matchId FK
    number inningsNumber "1 | 2"
    string status
    number target
    number runs
    number wickets
    number legalBalls
    object extras
  }
  BALL {
    string matchId FK
    number inningsNumber
    number seq "unique per matchId"
    number over "0-indexed"
    number ballInOver "1..6"
    boolean isLegal
    string extraType
    number totalRuns
    boolean isWicket
    string commentary "populated asynchronously"
  }
  PREDICTION {
    string matchId FK
    number cycle
    number inningsNumber
    number over
    ObjectId userId FK
    string bucket "0-5 | 6-10 | 11+"
    string actualBucket
    string status "pending | scored"
    number pointsAwarded "10 | 3 | 0"
  }
  LEADERBOARD_ENTRY {
    string matchId FK
    ObjectId userId FK
    number totalPoints
    number exactHits
    number adjacentHits
  }
  CHAT_MESSAGE {
    string matchId FK
    ObjectId userId FK
    string text
    object moderation
  }
```

### Critical Indexes

| Collection | Index | Purpose |
| --- | --- | --- |
| `users` | `{ email: 1 }` (unique) | Prevent duplicate registrations & fast login lookup |
| `matches` | `{ matchId: 1 }` (unique) | Human-readable match lookup (`demo`) |
| `innings` | `{ matchId: 1, inningsNumber: 1 }` (unique) | Prevent duplicate innings records |
| `balls` | `{ matchId: 1, seq: 1 }` (unique) | Guarantee unique monotonic sequence numbers & fast `afterSeq` replay |
| `balls` | `{ matchId: 1, inningsNumber: 1, over: 1, seq: 1 }` | Fast over locking checks & over scoring aggregations |
| `predictions` | `{ matchId: 1, cycle: 1, inningsNumber: 1, over: 1, userId: 1 }` (unique) | Enforce strictly one prediction per fan per over |
| `leaderboardentries` | `{ matchId: 1, userId: 1 }` (unique) | Atomic upsert without duplicate rows |
| `leaderboardentries` | `{ matchId: 1, totalPoints: -1, exactHits: -1, lastUpdatedAt: 1 }` | Fast deterministic ranking query |
| `chatmessages` | `{ matchId: 1, createdAt: -1 }` | Fast recent-history load |

---

## 3. Sequence-Based WebSocket Replay Protocol

The WebSocket server ([wsServer.js](./backend/src/sockets/wsServer.js)) exposes `/ws?matchId=<id>&afterSeq=<n>` and eliminates both **missed balls** and **duplicate balls** during reconnects by buffering live events while reading from MongoDB:

```mermaid
sequenceDiagram
  participant C as Client (useMatchLive)
  participant WS as WebSocket Hub (/ws)
  participant DB as MongoDB

  C->>WS: Connect /ws?matchId=demo&afterSeq=3
  Note over WS: Set client.replaying = true, client.pendingQueue = []
  WS-->>C: { type: "connected", matchId: "demo", afterSeq: 3 }
  WS->>DB: Query balls WHERE seq > 3 ORDER BY seq ASC
  Note over WS: Live ball seq=6 arrives during DB read -> pushed to pendingQueue
  DB-->>WS: Returns balls [4, 5, 6]
  WS-->>C: { type: "replay_start", afterSeq: 3, count: 3 }
  WS-->>C: { type: "ball", replayed: true, seq: 4 }
  WS-->>C: { type: "ball", replayed: true, seq: 5 }
  WS-->>C: { type: "ball", replayed: true, seq: 6 }
  WS-->>C: { type: "replay_end", lastSeq: 6, match, innings }
  Note over WS: Flush pendingQueue in ascending seq order
  Note over WS: Skip queued seq=6 (already sent: 6 <= lastSentSeq)
  Note over WS: Set client.replaying = false
  WS-->>C: { type: "ball", replayed: false, seq: 7 } (live)
```

### Broadcast Event Types

| Event `type` | Trigger | Payload Highlights |
| --- | --- | --- |
| `connected` | Socket opened | `matchId`, `afterSeq`, `serverTime` |
| `snapshot` | Fresh connect (no `afterSeq`) | `match`, `innings`, `recentBalls` |
| `replay_start` / `replay_end` | Reconnect or `{ type: "replay" }` | `afterSeq`, `count`, `lastSeq`, `match`, `innings` |
| `ball` | New or replayed delivery | `seq`, `replayed`, `ball`, `innings`, `match` |
| `commentary_update` | Async AI commentary finished | `seq`, `ballId`, `commentary`, `provider` |
| `leaderboard_update` | Over/innings prediction scoring finished | `inningsNumber`, `over`, `actualRuns`, `actualWickets`, `leaderboard` |
| `chat_message` | Moderated chat message approved | `message` |
| `cycle_reset` | `demo` match looped to next cycle | `cycle`, `match`, `innings` |
| `pong` | Response to `{ type: "ping" }` | `serverTime` |

---

## 4. Cricket Rules & Always-Live Simulator

- **Legal deliveries** (`none`, `bye`, `leg_bye`) increment `innings.legalBalls` and advance the over (`0.1` → `0.6` → `1.0`).
- **Non-legal deliveries** (`wide`, `no_ball`, `penalty`) increment `Match.lastSeq` and update runs/extras without advancing `innings.legalBalls`.
- **Innings & match transitions:**
  - 1st innings ends at `10` wickets or `oversLimit * 6` legal balls → `match.status = "innings_break"`.
  - Next delivery auto-creates the 2nd innings with `target = innings1.runs + 1`.
  - 2nd innings ends on chase (`runs >= target`), `10` wickets, or `oversLimit * 6` legal balls → `match.status = "completed"` with a computed `result`.
- **Infinite looping (`demo` match):**
  - [simulator.service.js](./backend/src/services/simulator.service.js) uses non-overlapping `setTimeout` ticks (`SIMULATOR_INTERVAL_MS`, clamped to `100–3000 ms`, default `2500 ms`).
  - After `status === "completed"`, the next tick clears the completed cycle's `Ball` and `Innings` records, increments `Match.cycle`, alternates the team batting first, and **preserves `Match.lastSeq`** so WebSocket sequence numbers never move backwards.

---

## 5. Predictions, Moderation & AI Pipelines

### Over Predictions & Leaderboard
- **Locking:** An over is locked (`409 Conflict`) as soon as at least **one** delivery (legal or illegal) exists for `(matchId, inningsNumber, over)`.
- **Uniqueness:** Compound unique index prevents a second prediction for the same fan/over/cycle (`409 Conflict`).
- **Scoring:** Runs bucket (`0-5`, `6-10`, `11+`): **10 pts** for the exact right bucket, **3 pts** for the adjacent bucket (`0-5` ↔ `6-10`, `6-10` ↔ `11+`), **0 pts** otherwise.
- **Idempotency:** Each prediction transitions via atomic `findOneAndUpdate({ _id, status: 'pending' }, { $set: { status: 'scored', ... } })`, guaranteeing leaderboard points can never be double-counted.

### Fan Chat Security
- **Authentication:** Posting requires a valid Bearer JWT (`401`).
- **Anti-spam rate limiting:** Sliding-window per `(matchId, userId)` limiter runs **before** moderation (`5` attempts / `10s` default) and returns **`429 Too Many Requests`** with `Retry-After`. Counting blocked attempts protects downstream AI moderation APIs from abuse floods.
- **Moderation:** Deterministic rules (hate speech, harassment, threats, profanity, spam/scam phrases, suspicious short-link URLs, repetition floods) run first, followed by optional Gemini/OpenAI review. Blocked messages return **`422 Unprocessable Entity`** and are never persisted or broadcast.

### Non-Blocking Commentary & Grounded Q&A
- **Commentary ([commentary.service.js](./backend/src/services/commentary.service.js)):** Triggered via `setImmediate()` on `matchEvents.on('ball')`; writes `Ball.commentary` and emits `commentary_update` independently of the ball broadcast path.
- **Ask the Match ([matchQa.service.js](./backend/src/services/matchQa.service.js)):** Aggregates exact match/innings/player/bowler stats from MongoDB, refuses speculative/external/off-topic/unknown-player questions (`refused: true`), and returns source citations (`innings:1`, `lastSeq:n`, `ball:seq:n`).

---

## 6. Authentication & Authorization

- Passwords hashed with `bcryptjs` (`BCRYPT_SALT_ROUNDS`, default `10`). `passwordHash` has `select: false` in Mongoose and is stripped from all JSON serializers.
- Public `POST /api/auth/signup` always assigns `role: "fan"` and ignores any client-supplied role.
- Admin accounts are created via `npm run seed:admin` or promoted by an existing admin via `PATCH /api/auth/users/:id/role`.
- `authenticate` middleware verifies the JWT signature and loads the live `User` document from MongoDB on every request, so deleted accounts are rejected immediately and role changes apply immediately.
- `authorize(...roles)` enforces server-side RBAC (`403 Forbidden`).

---

## 7. Deployment Topology (Vercel + Persistent Backend)

```mermaid
flowchart LR
  User["Browser / Mobile"] --> VercelFE["Vercel (frontend/ SPA)"]
  VercelFE -->|REST HTTPS| Host["Persistent Node Host (Render / Railway / Fly.io)"]
  VercelFE <-->|WSS /ws| Host
  Host --> Atlas[("MongoDB Atlas")]
  Host -.->|Optional| AI["Gemini / OpenAI API"]
```

- **Frontend (`frontend/vercel.json`):** Static Vite bundle deployed natively on Vercel with SPA rewrites and security headers. Configured via `VITE_API_URL` and `VITE_WS_URL`.
- **Backend — Full Realtime Mode (Recommended):** Run `npm start` on a persistent Node 20+ host so `/ws` WebSocket connections and the infinite `demo` simulator loop remain active continuously.
- **Backend — Vercel Serverless REST-Only Mode (`backend/vercel.json` + `backend/api/index.js`):** Exposes all Express REST endpoints as serverless functions (`SIMULATOR_ENABLED=false`). Persistent `/ws` connections and background simulator loops are not supported on stateless serverless functions.

---

## 8. Test Architecture

Run with `npm --prefix backend test` (uses Node's built-in `node:test` runner and isolated per-suite MongoDB databases dropped in `after()` hooks) and `npm --prefix frontend run build`:

| Suite | Coverage |
| --- | --- |
| `tests/health.test.js` | Root metadata, `/api/health` degraded state, 404 handler |
| `tests/auth.test.js` | Signup role enforcement, hashing, duplicate `409`, login, JWT `/me`, RBAC `403`/`200`, deleted user rejection |
| `tests/cricket.test.js` | Pure scoring unit tests, legal/illegal rules, monotonic `seq`, `afterSeq` replay, 2nd innings chase & completion |
| `tests/simulator.test.js` | Idempotent `demo` match, full-cycle loop with monotonic `seq`, timer auto-generation, admin simulator routes |
| `tests/websocket.test.js` | Snapshot, `ping`/`pong`, reconnect replay without misses/duplicates, on-demand replay, 10 concurrent clients |
| `tests/predictions.test.js` | Scoring math, one-per-over `409`, wide-ball lock `409`, idempotent auto-scoring & `leaderboard_update` |
| `tests/chat.test.js` | Local moderation, live WS `chat_message`, blocked `422` without persistence, rate limit `429` |
| `tests/ai.test.js` | Deferred-promise proof of non-blocking commentary, commentary persistence, grounded Q&A, refusal guardrails |
| `tests/e2e.test.js` | Combined full-stack contract test across health, auth/RBAC, predictions, 15 concurrent WS clients, chat `422`/`429`, async commentary, and grounded Q&A |

**Current verified totals:** `48/48` backend tests passing across `11` suites (including 50 simultaneous WebSocket clients receiving each ball in `< 1s`); frontend Vite production build succeeding cleanly.

---

## 9. Scaling Walkthrough Notes (100,000 Concurrent Fans)

1. **How a reconnecting fan catches up without missing or duplicating a ball:**
   The client tracks its highest seen integer `seq` and reconnects to `/ws?matchId=demo&since=<lastSeq>`. On the server, `client.replaying = true` buffers any live balls arriving during the MongoDB `seq > since` read into `client.pendingQueue`. After sending all replayed balls, the server flushes `pendingQueue` in ascending `seq` order while skipping any `seq <= client.lastSentSeq`.
2. **How we stop the AI from inventing stats:**
   `matchQa.service.js` computes exact facts directly from stored `Match`, `Innings`, and `Ball` records first. Speculative, career, external, off-topic, and unknown-player questions are rejected immediately by guardrails (`refused: true`). Optional LLM calls receive *only* the computed JSON fact packet at `temperature: 0` with explicit refusal instructions and fallback to the deterministic answer if the LLM tries to deviate.
3. **What breaks first at 100,000 simultaneous fans (and how to fix it):**
   - **Single-node WebSocket fan-out & memory/file descriptors:** A single Node process hits CPU saturation serializing/sending 100k frames per ball and OS socket memory limits. *Fix:* Horizontally scale WS gateway nodes behind a load balancer and connect them with **Redis Pub/Sub** (G1) or a dedicated edge fan-out tier; pre-serialize the JSON ball frame once per tick before broadcasting.
   - **MongoDB thundering herd on reconnect storms:** After a brief network blip, 100k clients reconnecting simultaneously with `?since=<seq>` would slam MongoDB. *Fix:* Cache the recent ball ring-buffer (e.g. last 200 balls per match) and current scoreboard snapshot in **Redis**, serving 99%+ of replays from memory with jittered exponential client backoff.
   - **Background prediction scoring & AI calls:** Scoring 100k predictions inline on one Node event loop blocks fan-out. *Fix:* Move scoring, commentary, innings summaries, and moderation overflow onto async worker queues, and run bulk MongoDB `bulkWrite()` operations.

---

## 10. Key Engineering Trade-offs

| Decision | Benefit | Trade-off |
| --- | --- | --- |
| **Recalculate innings totals from stored `Ball` docs** | Guarantees 100% scorecard accuracy across legal/illegal deliveries with zero drift | Slightly more DB read cost per delivery (acceptable for T20/5-over demo; can cache snapshot in Redis at scale) |
| **Preserve `Match.lastSeq` across `demo` cycle resets** | Reconnecting WebSocket clients never stall or receive duplicate/backward `seq` numbers | `seq` grows past `60` across cycles rather than resetting to `1` |
| **Rate-limit chat (`429`) before AI moderation (`422`)** | Protects downstream LLM moderation APIs from abuse floods | Blocked `422` attempts consume a slot in the user's 5-attempt/10s window |
| **Deterministic local AI fallbacks** | Zero-downtime demos and deterministic tests without requiring paid API keys | Less expressive prose when no Gemini/OpenAI key is configured |
| **In-memory rate-limit buckets & `EventEmitter` bus** | Simple, zero-dependency single-node deployment with sub-millisecond fan-out | Single-instance only; horizontal scaling requires Redis for shared rate limits and WS pub/sub (G1) |
| **Frontend on Vercel + Backend on Render (persistent Node)** | Fast global CDN for React + true persistent `/ws` & infinite `demo` simulator | Two separate hosts to configure instead of a single Vercel serverless project |
