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
- [ ] Phase 3 – Cricket Data Model
- [ ] Phase 4 – Live Match Simulator
- [ ] Phase 5 – WebSocket Realtime System
- [ ] Phase 6 – Predictions and Leaderboard
- [ ] Phase 7 – Fan Chat
- [ ] Phase 8 – AI Integration
- [ ] Phase 9 – Frontend
- [ ] Phase 10 – Testing and Deployment
