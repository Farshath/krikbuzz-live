# Architecture — Krikbuzz Live

This document outlines the **Day 1 — Phase 1** foundation and clearly distinguishes what is **currently implemented** from what is **planned** for future phases.

## Initial System Architecture

```mermaid
flowchart LR
    subgraph Client["Frontend (client/ - Implemented)"]
        UI["React + Vite + Tailwind UI"]
        Router["React Router"]
        Axios["Axios API Client"]
        UI --> Router --> Axios
    end

    subgraph Server["Backend (server/ - Implemented)"]
        HTTP["Node HTTP Server"]
        Express["Express 5 App"]
        Health["GET /api/health"]
        MW["Helmet, CORS, Error & 404 MW"]
        HTTP --> Express --> MW --> Health
    end

    subgraph Planned["Planned Services (Not Implemented Yet)"]
        WS["Native WebSocket Server (ws)"]
        DB["PostgreSQL + Prisma ORM"]
        AI["AI Commentary & Q&A Provider"]
        Sim["Ball-by-Ball Match Simulator"]
    end

    Axios -- "HTTP REST (VITE_API_URL)" --> HTTP
    HTTP -. "Future upgrade" .-> WS
    Express -. "Future queries" .-> DB
    Express -. "Future prompts" .-> AI
    Sim -. "Future events" .-> WS
```

Solid lines represent **implemented Phase 1 connections**. Dashed lines represent **planned future integrations**.

## Frontend Responsibilities (`client/`)

**Implemented:**
- React 19 + Vite + TypeScript (strict mode) + Tailwind CSS v4.
- React Router configured with a shared `RootLayout` and `HomePage`.
- Centralized Axios client (`src/services/api.ts`) reading `VITE_API_URL` with a local default (`http://localhost:5000/api`).
- Real health check integration (`src/services/health.service.ts` and `src/hooks/useHealthStatus.ts`) displaying honest connection states (`Checking Connection`, `Backend Connected`, `Backend Unavailable`).
- Clean, responsive sports-oriented dark theme (deep navy + emerald accents) with keyboard accessibility and ARIA live status announcements.

**Directory structure for upcoming features:**
- `src/assets/` — Static imagery and icons.
- `src/components/common/` & `src/components/layout/` — Reusable UI primitives and chrome.
- `src/pages/` & `src/layouts/` — Route views and layouts.
- `src/hooks/` — Stateful data-fetching and WebSocket hooks.
- `src/services/` — Typed REST API clients.
- `src/context/` — Future auth and live-match context providers.
- `src/types/` & `src/utils/` — Shared TypeScript interfaces and helpers.

## Backend Responsibilities (`server/`)

**Implemented:**
- **App vs. server separation:** `src/app.ts` creates and configures Express without binding a port, enabling fast isolated tests with Supertest. `src/server.ts` wraps the app with Node's `http.createServer(app)` and manages graceful shutdown (`SIGINT`/`SIGTERM`).
- **Environment validation:** `src/config/env.ts` resolves `server/.env` relative to the file location so commands work from either root or `server/`, and validates required runtime variables with Zod.
- **Security & middleware:**
  - `helmet()` for baseline HTTP security headers.
  - `cors()` restricted to origins listed in `CLIENT_URL` (supporting comma-separated origins and non-browser clients without an `Origin` header).
  - `express.json({ limit: '100kb' })` to bound payload size.
  - Minimal development request logging (method, path, status, duration — never headers or bodies).
  - `notFoundHandler` returning JSON `404` for unknown routes.
  - `errorHandler` handling malformed JSON (`400`) and unexpected errors (`500`) without leaking stack traces.
- **Health contract:** `GET /api/health` returns HTTP `200` with exact JSON `{ "status": "ok" }`.

**Placeholder directories for future phases:**
- `src/services/` — Business logic and database access.
- `src/websocket/` — Native `ws` server and room/broadcast management.
- `src/simulator/` — Controlled ball-by-ball cricket match simulator.
- `src/utils/` & `src/types/` — Shared helpers and domain types.

## Planned Database Integration

- **Engine:** PostgreSQL accessed through **Prisma ORM**.
- **Scope (future phase):** Users (with hashed passwords and roles), matches, innings, ball-by-ball deliveries, AI commentary entries, fan chat messages, and leaderboard scores.
- **Migration approach:** Prisma schema and versioned migrations under `server/prisma/` — not added yet in Phase 1.

## Planned WebSocket Architecture

- **Library:** Native WebSockets via the `ws` package (not Socket.IO) to satisfy the competition's standard WebSocket endpoint requirement.
- **Attachment point:** `server/src/server.ts` already creates a Node `http.Server` instance so a `WebSocketServer` can attach directly to the same port and handle upgrade requests cleanly.
- **Events (future phase):** Live ball-by-ball delivery updates, scoreboard state snapshots, AI commentary pushes, and fan chat messages.

## Planned AI Integration

- **Configuration:** Provider-agnostic via `AI_PROVIDER` and `AI_API_KEY` environment variables (never hardcoded or exposed to the frontend).
- **Capabilities (future phase):**
  - Generating natural, context-aware ball-by-ball commentary from match events.
  - Grounded match-based Q&A answering user questions from stored match state.

## Initial Engineering Trade-offs

1. **npm workspaces monorepo with single root lockfile:** Keeps dependency versions consistent and lets one `npm install` and `npm run dev` run the entire stack, with lower overhead than Turborepo/Nx for a two-package project.
2. **Express `app.ts` / `server.ts` split:** Slightly more boilerplate up front, but enables deterministic Supertest integration tests with no open ports and clean native `ws` integration later.
3. **CommonJS output in `server/`:** Chosen for Phase 1 so relative TypeScript imports stay clean without mandatory `.js` extensions, while keeping `tsx` and `vitest` fast and beginner-readable.
4. **Tailwind CSS v4 (`@tailwindcss/vite`):** Eliminates legacy PostCSS/config boilerplate and keeps CSS configuration minimal.
5. **No premature dependencies:** Packages like Prisma, `ws`, `jsonwebtoken`, and `bcrypt` are intentionally deferred until the phases that use them, keeping the initial install small and easy to audit.
