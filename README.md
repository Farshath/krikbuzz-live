# Krikbuzz Live

An AI-powered, real-time cricket match centre featuring live scoreboards, ball-by-ball delivery updates, AI-generated commentary, match-based AI question answering, fan chat, authentication, role-based authorization, and an interactive leaderboard.

## Competition Context

Built for **AccioJob India AI Open Round 2**. The project is developed incrementally with a focus on clean architecture, strict TypeScript typing, automated contract testing, and maintainable code.

## Current Development Status

**Day 1 — Phase 1: Project Initialization & Environment Setup** (in place)

### Implemented in Phase 1
- npm workspaces monorepo (`client/` and `server/`) with a single root `package-lock.json`
- Shared root tooling: ESLint (flat config), Prettier, TypeScript strict checking, `concurrently`
- React + Vite + TypeScript + Tailwind CSS v4 frontend with React Router and a reusable Axios client
- Responsive initialization page calling the real `GET /api/health` endpoint (with loading, connected, unavailable, and refresh states)
- Node.js + Express 5 + TypeScript backend separated into `app.ts` and `server.ts` (using Node's `http.createServer` for future native WebSocket attachment)
- `GET /api/health` endpoint returning HTTP `200` and exact payload `{ "status": "ok" }`
- Environment validation via Zod, Helmet security headers, CORS configured from `CLIENT_URL`, JSON 404 responses, safe invalid-JSON error handling, and graceful shutdown
- Automated Vitest + Supertest backend tests

### Planned for Later Phases (Not Implemented Yet)
- PostgreSQL database connection & Prisma ORM migrations
- Authentication & role-based authorization (`jsonwebtoken`, `bcrypt`)
- Native WebSocket server (`ws`) for real-time updates
- Ball-by-ball cricket match simulator & live scoreboard
- AI-generated commentary & match-based AI Q&A
- Fan chat & interactive leaderboard
- Cloud deployment

## Technology Stack

### Installed in Phase 1
- **Frontend:** React, Vite, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), React Router, Axios, Lucide React
- **Backend:** Node.js, Express 5, TypeScript, Zod, Helmet, CORS, dotenv
- **Testing & Tooling:** npm workspaces, concurrently, tsx, ESLint, Prettier, Vitest, Supertest

### Planned Dependencies (Future Phases)
- `prisma` and `@prisma/client` (PostgreSQL ORM)
- `ws` and `@types/ws` (native WebSockets — intentionally used instead of Socket.IO)
- `jsonwebtoken` and `@types/jsonwebtoken` (JWT authentication)
- `bcrypt` and `@types/bcrypt` (password hashing)
- AI provider SDK or REST client (configured via `AI_PROVIDER` and `AI_API_KEY`)

## Prerequisites

- **Node.js** `>= 20.0.0` (verified with `v24.18.0`)
- **npm** `>= 10.0.0` (verified with `11.16.0`)

## Installation

Install all workspace dependencies from the repository root:

```bash
npm install
```

> **Windows PowerShell note:** If PowerShell execution policy blocks `npm.ps1`, run `npm.cmd install` (or run commands from Command Prompt).

## Environment Configuration

Copy the example environment files before customizing local settings:

- **Backend (`server/.env.example` → `server/.env`):**
  ```env
  PORT=5000
  NODE_ENV=development
  CLIENT_URL=http://localhost:5173

  # Future phases (optional in Phase 1)
  DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/krikbuzz_live?schema=public
  JWT_SECRET=
  AI_PROVIDER=
  AI_API_KEY=
  ```
- **Frontend (`client/.env.example` → `client/.env`):**
  ```env
  VITE_API_URL=http://localhost:5000/api
  ```

Both apps have safe local defaults for Phase 1, and database/AI credentials are **not** required to start the app or run tests yet. Never commit `.env` files or secrets.

## Local Development

Start both the frontend (`http://localhost:5173`) and backend (`http://localhost:5000`) concurrently from the root directory:

```bash
npm run dev
```

## Available npm Scripts

Run all commands from the root directory:

| Script | Description |
| --- | --- |
| `npm run dev` | Starts both frontend and backend concurrently |
| `npm run dev:client` | Starts only the Vite React dev server |
| `npm run dev:server` | Starts only the Express API with `tsx watch` |
| `npm run build` | Builds both `client` and `server` for production |
| `npm run test` | Runs backend Vitest + Supertest tests and exits |
| `npm run lint` | Runs ESLint across frontend, backend, and config files |
| `npm run lint:fix` | Runs ESLint with automatic fixes |
| `npm run typecheck` | Runs strict TypeScript checks in both workspaces |
| `npm run format` | Formats files using Prettier |
| `npm run format:check` | Checks formatting with Prettier |

## Implemented API Endpoints

| Method | Path | Auth | Status | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `200` | `{ "status": "ok" }` |

Unknown routes return HTTP `404` with `{ "error": "Route not found" }`. Malformed JSON payloads return HTTP `400` with `{ "error": "Invalid JSON payload" }` without exposing stack traces.

## AI Usage Log

See [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) for the chronological log of AI-assisted work, verification steps, and manual review notes.
