# Krikbuzz Live

**A Live Cricket Match Centre with AI**, built incrementally across 10 milestones with the MERN stack (**React**, **Node.js**, **Express**, **MongoDB**), WebSockets, and AI integration.

For detailed system design, ER diagrams, WebSocket replay sequence diagrams, and security/deployment details, see [ARCHITECTURE.md](./ARCHITECTURE.md).

## System Architecture

```mermaid
flowchart LR
  Client["React + Vite Frontend (Vercel)"] -->|REST /api| API["Express API Server"]
  Client <-->|WebSocket /ws?afterSeq=n| WS["WebSocket Hub"]
  Sim["Always-Live 'demo' Simulator (2.5s)"] -->|recordDelivery| MatchSvc["Match & Scoring Engine"]
  API --> Auth["JWT Auth & RBAC"]
  API --> MatchSvc
  API --> Pred["Predictions & Leaderboard"]
  API --> Chat["Fan Chat (429 Limit + 422 Mod)"]
  API --> QA["Grounded Match Q&A"]
  MatchSvc --> Bus["matchEvents Bus"]
  Bus --> WS
  Bus --> Comm["Async AI Commentary (non-blocking)"]
  Bus --> Pred
  Comm --> DB[("MongoDB")]
  MatchSvc --> DB
  Pred --> DB
  Chat --> DB
  QA --> DB
```

## Tech Stack

- **Frontend:** React 18, Vite, responsive broadcast-dark CSS (mobile-first)
- **Backend:** Node.js 20+, Express 4, `ws` WebSocket Server, `bcryptjs`, `jsonwebtoken`
- **Database:** MongoDB (via Mongoose 8)
- **AI:** Optional Gemini (`GEMINI_API_KEY`) or OpenAI (`OPENAI_API_KEY`) with deterministic local fallbacks for moderation, commentary, and grounded Q&A

## Project Structure

```text
Krikbuzz_Live/
├── backend/
│   ├── api/
│   │   └── index.js                # Vercel serverless REST entry point
│   ├── vercel.json                 # Vercel serverless routing config
│   ├── .env.example
│   ├── package.json
│   ├── src/
│   │   ├── app.js                  # Express app & middleware
│   │   ├── server.js               # HTTP + /ws + simulator + AI handlers entry
│   │   ├── config/                 # Environment & MongoDB connection
│   │   ├── controllers/            # health, auth, match, prediction, chat, ai
│   │   ├── middleware/             # errorHandler, auth/RBAC, chat rate limiter
│   │   ├── models/                 # User, Match, Innings, Ball, Prediction, LeaderboardEntry, ChatMessage
│   │   ├── routes/                 # /api/health, /api/auth, /api/matches, /api/simulator
│   │   ├── services/               # scoring, match, simulator, matchEvents, prediction, moderation, chat, commentary, matchQa, aiProvider
│   │   ├── sockets/                # wsServer (/ws with sequence replay & dedup)
│   │   └── utils/                  # auth helpers, seedAdmin script
│   └── tests/                      # 11 test suites (Phases 1–10 + full-stack E2E)
├── frontend/
│   ├── vercel.json                 # Vercel SPA build & security headers
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js              # Dev server & /api + /ws proxies
│   └── src/
│       ├── api/client.js           # REST + WebSocket client helpers
│       ├── hooks/                  # useAuth, useMatchLive (reconnect replay)
│       ├── components/             # Header, AuthModal, Scoreboard, CommentaryFeed, PredictionsPanel, LeaderboardPanel, FanChatPanel, AskMatchPanel
│       ├── App.jsx                 # Mobile-first responsive match centre
│       ├── index.css               # Design system & responsive grid
│       └── main.jsx
├── .gitignore
└── README.md
```

## Local Development Setup

### Prerequisites

- Node.js >= 20
- MongoDB running locally (or a MongoDB Atlas connection string)

### 1. Backend

```bash
cd backend
cp .env.example .env
npm install
npm run dev
```

Starts the REST API on `http://localhost:5000`, WebSocket feed on `ws://localhost:5000/ws`, and the always-live `demo` match simulator (every 2.5s).

To bootstrap an admin user (public signup always creates `fan` accounts):

```bash
cd backend
# Set ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD in backend/.env first
npm run seed:admin
```

### 2. Frontend

```bash
cd frontend
cp .env.example .env
# In local dev leave VITE_API_URL and VITE_WS_URL empty to use Vite proxies
npm install
npm run dev
```

Open `http://localhost:5173`.

## API & WebSocket Contracts

### Health & Simulator

| Method | Path                    | Auth / Role          | Description                                      |
| ------ | ----------------------- | -------------------- | ------------------------------------------------ |
| GET    | `/`                     | Public               | Service metadata                                 |
| GET    | `/api/health`           | Public               | `200 ok` when DB connected, `503 degraded` else  |
| GET    | `/api/simulator/status` | Public               | Simulator running state, cycle, interval, lastSeq |
| POST   | `/api/simulator/start`  | Bearer JWT + `admin` | Start the `demo` simulator                       |
| POST   | `/api/simulator/stop`   | Bearer JWT + `admin` | Stop the `demo` simulator                        |
| POST   | `/api/simulator/tick`   | Bearer JWT + `admin` | Trigger one simulated delivery immediately       |

### Authentication & Authorization

| Method | Path                       | Auth / Role          | Description                                          |
| ------ | -------------------------- | -------------------- | ---------------------------------------------------- |
| POST   | `/api/auth/signup`         | Public               | Register a `fan` user (ignores client `role`)        |
| POST   | `/api/auth/login`          | Public               | Authenticate and receive signed JWT + user           |
| GET    | `/api/auth/me`             | Bearer JWT           | Return current authenticated user                    |
| GET    | `/api/auth/admin/status`   | Bearer JWT + `admin` | Verify admin authorization                           |
| PATCH  | `/api/auth/users/:id/role` | Bearer JWT + `admin` | Update a user's role (`fan` or `admin`)              |

### Matches, Scoring, Predictions, Chat & AI

| Method | Path                                   | Auth / Role          | Description                                                       |
| ------ | -------------------------------------- | -------------------- | ----------------------------------------------------------------- |
| GET    | `/api/matches`                         | Public               | List matches with innings summaries                               |
| GET    | `/api/matches/:matchId`                | Public               | Full scoreboard, innings, and recent balls                        |
| GET    | `/api/matches/:matchId/balls`          | Public               | Sequence-ordered balls (`?since=0` or `?afterSeq=0`, `&innings=1&limit=100`) |
| POST   | `/api/matches`                         | Bearer JWT + `admin` | Create match + 1st innings                                        |
| POST   | `/api/matches/:matchId/balls`          | Bearer JWT + `admin` | Record validated delivery (monotonic `seq`, legal/illegal rules)  |
| POST   | `/api/matches/:matchId/simulate`       | Bearer JWT + `admin` | Generate and persist one simulated delivery for `:matchId`        |
| POST   | `/api/matches/:matchId/predictions`    | Bearer JWT           | Predict next over `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`; 10/3/0 pts; locks on ball 1 → `409`) |
| GET    | `/api/matches/:matchId/predictions/me` | Bearer JWT           | Current fan's predictions for active cycle                        |
| GET    | `/api/matches/:matchId/predictions`    | Public               | Match predictions + next open over                                |
| GET    | `/api/matches/:matchId/leaderboard`    | Public               | Ranked leaderboard (`totalPoints`, `exactHits`, `adjacentHits`)   |
| GET    | `/api/matches/:matchId/chat`           | Public               | Recent approved fan chat messages                                 |
| POST   | `/api/matches/:matchId/chat`           | Bearer JWT           | Post chat (`429` rate limit, `422` moderation block)              |
| POST   | `/api/matches/:matchId/ask`            | Public               | Grounded match Q&A (refuses unsupported/speculative questions)    |

### WebSocket `/ws`

- **Connect:** `ws://<host>/ws?matchId=demo` (or `&since=<lastSeenSeq>` / `&afterSeq=<lastSeenSeq>` to replay missed balls without duplicates).
- **Server events:** `connected`, `snapshot`, `replay_start`, `ball` (`type: "ball"`, `seq`, `replayed: true|false`), `replay_end`, `commentary_update`, `innings_summary` (3 grounded highlights on innings completion), `leaderboard_update`, `chat_message`, `cycle_reset`, `pong`, `error`.
- **Client messages:** `{ "type": "ping" }`, `{ "type": "replay", "since": 12 }`, `{ "type": "subscribe", "matchId": "demo", "since": 0 }`.

## Running Tests & Builds

```bash
# Backend unit, integration, WebSocket concurrency & E2E tests (requires local MongoDB)
cd backend
npm test

# Frontend production build
cd ../frontend
npm run build
```

## Deployment on Vercel

### Important Architectural Note on Vercel Serverless
- The **frontend (`frontend/`)** deploys natively on **Vercel** using [frontend/vercel.json](frontend/vercel.json).
- The **backend (`backend/`)** includes [backend/vercel.json](backend/vercel.json) and [backend/api/index.js](backend/api/index.js) so all **REST API routes** run on Vercel Serverless Functions.
- However, Vercel Serverless Functions are stateless and ephemeral: they **cannot** keep persistent `/ws` WebSocket connections open or run an infinite background `setTimeout` match simulator loop. For the full live WebSocket + always-live `demo` simulator experience in production, deploy `backend/` as a persistent Node process (e.g., **Render**, **Railway**, or **Fly.io** running `npm start`) with MongoDB Atlas, and point the Vercel frontend at that host.

### 1. Deploy Frontend on Vercel
1. Import `Jaykolate/Krikbuzz-Live` in the Vercel dashboard.
2. Set **Root Directory** to `frontend`.
3. Configure Environment Variables:
   - `VITE_API_URL=https://<your-backend-host>`
   - `VITE_WS_URL=wss://<your-backend-host>/ws`
4. Deploy (Vercel auto-runs `npm run build` and serves `dist/` with SPA rewrites).

### 2. Deploy Backend (REST + Live WebSocket + Simulator)
- **Full realtime mode (recommended):** Deploy `backend/` on a persistent Node 20+ host with start command `npm start` and env vars `NODE_ENV=production`, `MONGODB_URI`, `JWT_SECRET`, `CLIENT_ORIGIN=https://<your-vercel-app>.vercel.app`, `SIMULATOR_ENABLED=true`, and optional `GEMINI_API_KEY` / `OPENAI_API_KEY`.
- **Serverless REST-only mode on Vercel:** Import the same repo as a second Vercel project with **Root Directory** set to `backend` and set the same env vars (`SIMULATOR_ENABLED=false`).

## Feature Status

| ID | Feature | Status |
| --- | --- | --- |
| M1 | Auth & roles (`fan`, `admin` enforced server-side) | Complete |
| M2 | Sequenced live feed & accurate scoreboard (runs, wickets, legal overs, RR) | Complete |
| M3 | WebSocket `/ws` fan-out (`50 clients < 1s`) & `?since=<seq>` replay | Complete |
| M4 | Locked over-bucket predictions (`0-5`, `6-10`, `11+`; `10`/`3`/`0` pts) & leaderboard | Complete |
| M5 | Realtime fan chat, rate limit (`5/10s` → `429`), AI moderation (`422`) | Complete |
| M6 | Non-blocking AI commentary & grounded **Ask the Match** with guardrails | Complete |
| M7 | Responsive mobile UI, loading/empty/error states, ARIA & keyboard basics | Complete |
| G2 | AI innings summary with 3 highlights on innings completion | Complete |
| G1 | Redis pub/sub multi-instance WebSocket scaling | Planned (documented in `ARCHITECTURE.md`) |
| Bonus | Push notifications, PWA offline scorecard, voice Q&A | Not implemented |

## Test Logins & Admin Seeding

- **Fan account (self-service):** Use the **Sign Up** tab in the UI or `POST /api/auth/signup` with any email, name, and 8+ character password (public signup always creates a `fan`).
- **Admin account (local/evaluator setup):** Configure `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in your environment and run:

```bash
cd backend
npm run seed:admin
```

*(No real credentials or secrets are hardcoded in the repository.)*

## AI Usage Log

- **Development assistance:** Built incrementally with an AI coding assistant across 10 reviewed, tested, and verified milestones (auth, cricket scoring engine, simulator, WebSocket replay hub, predictions, chat moderation/rate limiting, commentary, grounded Q&A, React UI, E2E/50-client tests, and docs). All code contracts and edge cases were validated by automated test suites (`48/48` passing) and production builds.
- **Runtime AI features:** Optional Gemini (`GEMINI_API_KEY`) or OpenAI (`OPENAI_API_KEY`) integration with deterministic local fallbacks for:
  1. **Chat moderation** (`moderation.service.js`) — strict rules run first, optional LLM check second, returns HTTP `422`.
  2. **Ball-by-ball commentary** (`commentary.service.js`) — async via `setImmediate`, fact-packet only, never blocks the live feed.
  3. **Grounded Match Q&A** (`matchQa.service.js`) — pre-computed DB stats only, `temperature: 0`, explicit refusal for unsupported/speculative queries.
  4. **Innings summary** (`inningsSummary.service.js`) — 3 grounded highlights when an innings completes.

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
- [x] **Phase 10 – Testing and Deployment**
