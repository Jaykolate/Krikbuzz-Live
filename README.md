# Krikbuzz Live

**A Live Cricket Match Centre with AI**, built incrementally with the MERN stack (**React**, **Node.js**, **Express**, **MongoDB**).

## Tech Stack

- **Frontend:** React 18, Vite
- **Backend:** Node.js 20+, Express 4
- **Database:** MongoDB (via Mongoose)
- **Realtime (Phase 5):** WebSockets (`/ws`)
- **AI (Phase 7–8):** Chat moderation, ball-by-ball commentary, grounded match Q&A

## Project Structure

```text
Krikbuzz_Live/
├── backend/
│   ├── .env.example
│   ├── package.json
│   ├── src/
│   │   ├── app.js              # Express app & middleware
│   │   ├── server.js           # HTTP server & DB bootstrap
│   │   ├── config/             # Environment & MongoDB connection
│   │   ├── controllers/        # Route handlers (health check)
│   │   ├── middleware/         # 404 & centralized error handler
│   │   ├── models/             # Mongoose models (Phase 2+)
│   │   ├── routes/             # API routers (/api/health)
│   │   ├── services/           # Business logic & simulator (Phase 4+)
│   │   ├── sockets/            # WebSocket server (Phase 5)
│   │   └── utils/              # Shared helpers
│   └── tests/
│       └── health.test.js      # Phase 1 API tests
├── frontend/
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js          # Dev server & /api proxy
│   └── src/
│       ├── api/                # API fetch wrapper
│       ├── components/         # UI components (Phase 9)
│       ├── hooks/              # Custom hooks (Phase 5+)
│       ├── pages/              # Views (Phase 9)
│       ├── utils/              # Shared helpers
│       ├── App.jsx             # Phase 1 health status shell
│       ├── index.css           # Base theme styles
│       └── main.jsx            # Entry point
├── .gitignore
└── README.md
```

## Getting Started

### Prerequisites

- Node.js >= 20
- MongoDB running locally (or a MongoDB Atlas URI)

### 1. Backend Setup

```bash
cd backend
cp .env.example .env
npm install
npm run dev
```

The backend runs on `http://localhost:5000`.

### 2. Frontend Setup

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

The frontend runs on `http://localhost:5173` and proxies `/api` requests to the backend.

## API Endpoints

### Health (Phase 1)

| Method | Path          | Description                                      |
| ------ | ------------- | ------------------------------------------------ |
| GET    | `/`           | Service metadata and pointer to `/api/health`    |
| GET    | `/api/health` | Returns server uptime and MongoDB health status  |

Sample response (`200 OK` when MongoDB is connected, `503 Service Unavailable` when disconnected):

```json
{
  "status": "ok",
  "service": "krikbuzz-live-backend",
  "environment": "development",
  "timestamp": "2026-12-22T04:05:00.000Z",
  "uptimeSeconds": 12.34,
  "database": {
    "status": "connected"
  }
}
```

### Authentication & Authorization (Phase 2)

| Method | Path                       | Auth / Role        | Description                                            |
| ------ | -------------------------- | ------------------ | ------------------------------------------------------ |
| POST   | `/api/auth/signup`         | Public             | Registers a new `fan` user (ignores client `role`)     |
| POST   | `/api/auth/login`          | Public             | Verifies credentials and returns a signed JWT + user   |
| GET    | `/api/auth/me`             | Bearer JWT         | Returns the currently authenticated user               |
| GET    | `/api/auth/admin/status`   | Bearer JWT + `admin` | Verifies server-side admin role authorization        |
| PATCH  | `/api/auth/users/:id/role` | Bearer JWT + `admin` | Updates a user's role (`fan` or `admin`)             |

### Matches & Scoring (Phase 3)

| Method | Path                        | Auth / Role          | Description                                                        |
| ------ | --------------------------- | -------------------- | ------------------------------------------------------------------ |
| GET    | `/api/matches`              | Public               | Lists all matches with innings score summaries                     |
| GET    | `/api/matches/:matchId`     | Public               | Returns full match scoreboard, innings summaries, and recent balls |
| GET    | `/api/matches/:matchId/balls` | Public             | Sequence-ordered ball feed (`?afterSeq=0&innings=1&limit=100`)     |
| POST   | `/api/matches`              | Bearer JWT + `admin` | Creates a new match and initial 1st innings                        |
| POST   | `/api/matches/:matchId/balls` | Bearer JWT + `admin` | Records a validated delivery and updates innings/match state     |

**Delivery & Sequence Rules:**
- Every persisted ball receives a strictly monotonic per-match `seq` (`1, 2, 3, ...`) generated atomically via `Match.lastSeq`.
- Legal deliveries (`none`, `bye`, `leg_bye`) increment `legalBalls` and advance the over (`0.1` → `0.6` → `1.0`).
- Non-legal deliveries (`wide`, `no_ball`, `penalty`) add runs/extras and increment `seq` without consuming a legal ball slot.
- Innings scores are recalculated directly from persisted `Ball` documents for accuracy.
- 2nd innings starts automatically from `innings_break` with `target = innings1.runs + 1` and finishes when overs end, 10 wickets fall, or the target is chased.

### Live Match Simulator (Phase 4)

The backend automatically starts an always-live demo match with ID `demo` when MongoDB connects (`SIMULATOR_ENABLED=true`). It generates one delivery every `SIMULATOR_INTERVAL_MS` (default `2500` ms, clamped `<= 3000` ms), persists every ball via `recordDelivery()`, and loops indefinitely across match cycles while keeping `Match.lastSeq` strictly monotonic.

| Method | Path                    | Auth / Role          | Description                                      |
| ------ | ----------------------- | -------------------- | ------------------------------------------------ |
| GET    | `/api/simulator/status` | Public               | Returns running state, cycle, interval, lastSeq  |
| POST   | `/api/simulator/start`  | Bearer JWT + `admin` | Starts the `demo` match simulator                |
| POST   | `/api/simulator/stop`   | Bearer JWT + `admin` | Stops the `demo` match simulator                 |
| POST   | `/api/simulator/tick`   | Bearer JWT + `admin` | Generates and persists one simulated delivery    |

### WebSocket Realtime Feed (Phase 5)

Connect to `ws://localhost:5000/ws?matchId=demo` (or via Vite dev proxy `ws://localhost:5173/ws`).

- **Fresh connection:** Sends `connected` followed by a `snapshot` (match, innings, recent balls), then streams every new delivery live with strictly monotonic `seq`.
- **Reconnect / Replay:** Connect with `?matchId=demo&afterSeq=<lastSeenSeq>` (or send `{ "type": "replay", "afterSeq": <n> }`). The server sends `replay_start`, all missed balls (`replayed: true`), and `replay_end`, while buffering concurrent live deliveries and deduplicating by `seq` so clients never miss or duplicate a ball.
- **Client messages:** `ping` → `pong`, `replay` (`{ type: "replay", afterSeq }`), `subscribe` (`{ type: "subscribe", matchId, afterSeq }`).

### Predictions & Leaderboard (Phase 6)

| Method | Path                                    | Auth / Role | Description                                                   |
| ------ | --------------------------------------- | ----------- | ------------------------------------------------------------- |
| POST   | `/api/matches/:matchId/predictions`     | Bearer JWT  | Submit one prediction per over (`over`, `predictedRuns`, `predictedWicket`) |
| GET    | `/api/matches/:matchId/predictions/me`  | Bearer JWT  | List the signed-in fan's predictions for the current cycle    |
| GET    | `/api/matches/:matchId/predictions`     | Public      | List match predictions and the next open over                 |
| GET    | `/api/matches/:matchId/leaderboard`     | Public      | Ranked leaderboard sorted by points, exact hits, wicket hits  |

**Locking & Scoring Rules:**
- Strictly **one prediction per fan per over** (enforced via unique DB index; duplicates return `409 Conflict`).
- Predictions for an over **lock immediately** as soon as the first delivery (legal or illegal) is recorded for that over (`409 Conflict`).
- **Points:** Exact runs = `10`, off by 1 = `6`, off by 2 = `4`, off by 3–4 = `2`, else `0`; plus `+3` bonus when `predictedWicket` matches whether any wicket fell in the over.
- Completed overs auto-score idempotently via `matchEvents` and broadcast `leaderboard_update` over `/ws`.

### Fan Chat & Moderation (Phase 7)

| Method | Path                        | Auth / Role | Description                                                               |
| ------ | --------------------------- | ----------- | ------------------------------------------------------------------------- |
| GET    | `/api/matches/:matchId/chat` | Public      | Fetch recent approved chat messages for the match                         |
| POST   | `/api/matches/:matchId/chat` | Bearer JWT  | Post a message (sliding-window rate limit `429`, moderation blocked `422`) |

- Approved messages are persisted in MongoDB and broadcast immediately as `chat_message` over `/ws`.
- Rate limiting defaults to `5` messages per `10s` per user per match (`CHAT_RATE_LIMIT_MAX`, `CHAT_RATE_LIMIT_WINDOW_MS`) and returns `429 Too Many Requests` with `Retry-After`.
- Moderation combines deterministic abuse/spam/threat rules with optional Gemini/OpenAI review (`GEMINI_API_KEY` or `OPENAI_API_KEY`) and returns **HTTP `422 Unprocessable Entity`** without persisting or broadcasting blocked messages.

### AI Commentary & Grounded Match Q&A (Phase 8)

| Method | Path                       | Auth / Role | Description                                                        |
| ------ | -------------------------- | ----------- | ------------------------------------------------------------------ |
| POST   | `/api/matches/:matchId/ask` | Public      | Grounded match Q&A (`{ question }`) backed strictly by stored data |

- **Non-blocking AI commentary:** Every recorded ball triggers async commentary generation via `matchEvents` (`setImmediate`). The live `ball` event broadcasts immediately without waiting; once ready, `Ball.commentary` is saved and `commentary_update` is broadcast over `/ws`.
- **Grounded Q&A:** Answers score, overs, run rate, extras, boundaries, target/RRR, top batter, top bowler, player stats, last ball, venue, toss, and result strictly from stored `Match`, `Innings`, and `Ball` records. Unsupported, speculative, off-topic, career, or unknown-player questions return `{ grounded: true, refused: true }` with zero invented statistics.
- Works out of the box with deterministic local fallbacks when no external AI API key is configured.

#### Seeding an Admin User

Public signup always creates `fan` accounts. To bootstrap an `admin` account locally, configure `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in `backend/.env` and run:

```bash
cd backend
npm run seed:admin
```

## Running Tests

```bash
cd backend
npm test
```

## Development Roadmap

- [x] **Phase 1 – Project Setup**
- [x] **Phase 2 – Authentication**
- [x] **Phase 3 – Cricket Data Model**
- [x] **Phase 4 – Live Match Simulator**
- [x] **Phase 5 – WebSocket Realtime System**
- [x] **Phase 6 – Predictions and Leaderboard**
- [x] **Phase 7 – Fan Chat**
- [x] **Phase 8 – AI Integration**
- [x] **Phase 9 – Frontend**
- [ ] Phase 10 – Testing and Deployment
