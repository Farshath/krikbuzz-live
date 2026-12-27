# Krikbuzz Live

An AI-powered, real-time cricket match centre featuring live scoreboards, ball-by-ball delivery updates, AI-generated commentary, match-based AI question answering, fan chat, authentication, role-based authorization, and an interactive leaderboard.

## Competition Context

Built for **AccioJob India AI Open Round 2**. The project is developed incrementally with a focus on clean architecture, strict TypeScript typing, relational database integrity, automated testing, and maintainable code.

## Current Development Status

**Day 4 — Phase 8A: Real-Time Fan Chat & Moderation Infrastructure** (implemented & validating; real AI moderation provider pending Phase 8B)

### Implemented in Phase 8A (M5 Infrastructure)
- **Reuses existing `ChatMessage` model (`chat_messages`)** — zero schema migration required.
- **Required chat API & history:**
  - `POST /api/matches/:id/chat` (`requireAuth`, strict Zod `.strict()` rejecting empty/whitespace, `>300` chars configurable via `CHAT_MAX_LENGTH`, and unexpected properties).
  - `GET /api/matches/:id/chat?before=<id>&limit=30` (public cursor-based pagination, max `100`, chronological order, selects only `{ id, name }` — zero email/hash/role/tokens).
- **Atomic rolling rate limit (`5` messages / `10s` per user):** synchronous reservation prevents concurrent/multi-tab bypass; returns **`HTTP 429`** with `Retry-After` header. Quota is kept on `422` (blocked abuse) and released on `404`/`503` (provider outage).
- **AI moderation interface (`server/src/services/moderation.service.ts`):** supports `allowed`, `blocked` (**`HTTP 422`**), and `unavailable` (**`HTTP 503`**) with bounded `AbortController` timeout (`MODERATION_TIMEOUT_MS=4000`) and prompt-injection `<message>` boundary helper. Default `UnconfiguredModerationProvider` honestly returns `unavailable` (`503`) so unmoderated messages are **never** published and no keyword filter masquerades as AI moderation.
- **Real-time `chat_message` WebSocket event:** broadcast strictly post-commit to the match room without touching `type: "ball"`, `seq`, or the ball ring buffer.
- **Responsive `FanChatPanel` inside `Live` tab:** live badge, avatar initials, display name, timestamp, current-user highlighting, emoji/plain-text XSS-safe rendering, `0/300` counter, `Enter`/`Shift+Enter`, rate-limit countdown, `422`/`503` feedback, loading/empty/retry states, `Load earlier messages`, smart auto-scroll + unseen count, bounded `150` messages, reconnect recovery, and guest prompt.
- **Official M5 status:** **Partial** (infrastructure complete; **genuine AI moderation provider pending Phase 8B**).

### Completed in Phase 7B (Official M4)

### Implemented in Phase 7B (Official M4)
- **Additive PostgreSQL schema (`20261226210000_add_predictions`):** `Prediction` (`predictions`) and immutable 1:1 `PredictionPointLedger` (`prediction_point_ledger`) with `PredictionBucket` (`0-5`, `6-10`, `11+`), `PredictionStatus` (`PENDING`, `SCORED`, `VOID`), non-negative `CHECK` constraints, `ON DELETE RESTRICT`, and unique `(userId, matchCycleId, innings, over)`.
- **Official M4 API contract:**
  - `POST /api/matches/:id/predictions` (`requireAuth`, strict Zod `.strict()`): `{ "innings": 1, "over": 5, "bucket": "6-10" }` (1-indexed cricket over; maps to `balls.overNumber = over - 1`). Rejects invalid buckets/overs/spoofed fields (`400`), started/completed overs (`409`), and duplicate/concurrent submissions (`409`).
  - `GET /api/matches/:id/predictions/me` (`requireAuth`): next open over, current locked over, user's submitted prediction, official M4 rank/points, and personal prediction history.
  - `GET /api/matches/:id/leaderboard` (public): returns **official M4 prediction rankings by default** (`category=predictions`); optional Phase 7A achievement rankings stay strictly separate at `?category=achievements`.
- **Scoring & edge cases:**
  - Exact range (`distance = 0`): **`+10` points** · Adjacent range (`distance = 1`, `0-5`↔`6-10` or `6-10`↔`11+`): **`+3` points** · Opposite (`distance = 2`): **`0` points**.
  - Runs include **all** batter runs + extras (wides, no-balls, byes, leg-byes).
  - **Incomplete final over** (all-out or target reached mid-over): scored using its actual total runs conceded before innings end.
  - **Unplayed future overs** after innings end: marked `VOID` (`0` points) so history never stays stuck `PENDING`.
  - **Post-commit & restart recovery:** a single shared listener in `server.ts` scores completed overs / finalizes innings **after** the ball transaction commits (zero extra lock latency). `recoverPendingPredictions('demo')` runs once on server startup, and conditional `updateMany({ where: { id, status: 'PENDING' } })` guarantees idempotency across retries and replays.
- **Dashboard UI:** `PredictionPanel` integrated cleanly inside the existing `Leaderboard` tab (no extra nav tabs), with `Predictions` / `Achievements` toggle on `LeaderboardCard`, guest prompt, 3 selectable range buttons, duplicate-disabled submit, locked/submitted/scored/void states, and refresh persistence.
- **Milestone classification:**
  - **M4 — Predictions and leaderboard:** **Implemented** (verified with isolated tests, live APIs, and Chrome checks; live authenticated prediction submission verified separately without polluting demo DB).
  - **M5 — Fan chat and moderation:** Pending (not implemented yet).
  - **M6 — AI commentary and grounded Q&A:** Pending (not implemented yet).
  - **M7 — Product quality:** Ongoing.

### Completed in Phase 7A

### Implemented in Phase 7
- **Additive PostgreSQL schema (`20261225233000_add_fan_participation_and_points`):** `FanParticipation` (`fan_participations`) and immutable `FanPointLedger` (`fan_point_ledger`) with `ParticipationType` (`MATCH_CHECK_IN` = 10 pts, `INNINGS_ENGAGEMENT` = 5 pts), non-negative `CHECK` constraints, `ON DELETE RESTRICT`, and unique `(userId, matchCycleId, type, referenceKey)` duplicate prevention.
- **100% free, non-redeemable points:** achievement points have no monetary or redeemable value; no payments, stakes, purchases, or financial rewards exist. No fake leaderboard users or hardcoded scores are seeded.
- **Public & authenticated APIs:**
  - `GET /api/matches/:id/leaderboard?scope=current|all&limit=50` (public — deterministic tie ranking `1, 1, 3`, batched `groupBy` aggregation, **zero N+1 queries**, exposes only `rank`, `userId`, `displayName`, `totalPoints`, `participationCount` — never email/hash/role/tokens).
  - `GET /api/matches/:id/participation/me` (`requireAuth` — personal rank, points, activities, and history).
  - `POST /api/matches/:id/participation` (`requireAuth` — strict Zod `.strict()` rejects client-supplied `points`/`userId`/`rank`/`role`; server assigns points atomically inside `prisma.$transaction`; `P2002` returns `409 Conflict`).
- **Real-time `leaderboard_update` WebSocket event:** published strictly post-commit onto `MatchEventPublisher`, serialized once per room, completely separate from `type: "ball"` and integer `seq` ordering, guarded monotonically by `version` on the client.
- **Dashboard Leaderboard tab:** `LeaderboardCard` (Trophy icon, top-3 distinction, scope toggle, loading skeleton, error + retry, accessible empty state, current-user highlight) and `FanParticipationPanel` (guest prompt, free-points disclosure, activity claim buttons, personal rank card, history).
- **Milestone classification & pending requirements:**
  - **M4 — Predictions and leaderboard:** **Partial** — live public leaderboard (`GET /api/matches/:id/leaderboard`) and real-time `leaderboard_update` events are implemented; the existing match check-in and innings engagement activities are **additional free features** and do **not** establish complete M4 compliance (match predictions are still pending).
  - **M5 — Fan chat and moderation:** Pending (not implemented yet).
  - **M6 — AI commentary and grounded Q&A:** Pending (not implemented yet).
  - **M7 — Product quality:** In progress (responsive dashboard, testing, accessibility, and deployment hardening).

### Completed in Phase 6B

### Implemented in Phase 6B
- **Zero per-ball REST refetches (`client/src/utils/scorecardUpdater.ts`, `useMatchDashboard.ts`):** initial load fetches `GET /scoreboard` and `GET /scorecard` **once**; incoming WebSocket `ball` events update batters, bowlers (including maidens), extras, `didNotBat`, `fallOfWickets`, charts, and hero scoreboard incrementally in memory (reducing 50 clients × 20 balls from `~2,100` HTTP requests to `100` initial requests — **0 per live delivery**). A single authoritative REST refresh runs only on match-cycle rollover (`cycleNumber` change) or manual retry.
- **HttpOnly refresh-cookie session persistence (`20261225150000_add_refresh_sessions`):** additive PostgreSQL `refresh_sessions` table storing SHA-256 hashes of opaque 32-byte refresh tokens with rotation, reuse detection (family revocation), CSRF origin checks, `POST /api/auth/refresh`, `POST /api/auth/logout`, non-sensitive `krikbuzz_has_session` hint cookie (eliminating guest `401` console noise), Axios single-flight 401 refresh-and-retry, and `BroadcastChannel` cross-tab logout sync. Existing signup/login JSON contracts are unchanged; access tokens remain strictly in memory (never `localStorage`).
- **Original favicon & console cleanup:** added original `client/public/favicon.svg` and `client/public/favicon.ico` to eliminate `GET /favicon.ico 404` in dev and production.
- **WebSocket ring-buffer timestamp & load-test separation:** `websocketServer.ts` now stores and reuses the **original** `publishedAtMs` inside the 200-delivery ring buffer; `testWebSocketLoad.ts` waits for every client's `replay_complete` before measuring steady-state live broadcasts.
- **Dashboard UI polish & live QA fixes:** sticky `MatchTabs` offset below sticky header (`scroll-mt-28` panels) with WAI-ARIA `ArrowLeft`/`ArrowRight` focus transfer and `Info` compact label below `380px`, responsive `320px` hero score sizing, active non-striker marker hidden on completed innings, `DeliveryFeed` over totals computed from full active-cycle balls (never partial paginated sums), `MatchStats` distinguishing **Extra balls** vs **Extra runs** with SVG `<title>` tooltips and incomplete-over `*` markers, and live `requiredRunRate` / `previousInnings` / `result` recalculation in `applyBallToScoreboardSnapshot`.
- **Regression tests:** `82/82` passing across `9` test files (`session.persistence.test.ts`: 5, `dashboard.regression.test.ts`: 9, `websocket.test.ts`: 12, `auth.test.ts`: 23, plus existing suites). Live same-sequence parity audit across `100` consecutive deliveries returned `0` diffs.

### Completed in Phase 6
- **Professional sports UI design system** (`client/src/index.css`): Tailwind v4 `@theme` tokens (midnight navy `#070D18`–`#142238`, emerald `#10B981`/`#34D399`, boundary four `#38BDF8`, boundary six `#A78BFA`, wicket `#FB7185`, extras `#FBBF24`), tabular numbers, restrained `150–350ms` score-bump/delivery animations, and `prefers-reduced-motion` support
- **Original brand & SVG team crests** (`client/src/components/dashboard/TeamCrest.tsx`): original geometric shields for **Chennai Strikers (`CSKX`)** and **Mumbai Titans (`MTX`)** — no copied team logos
- **Public Live Match Centre at `/` and `/match/:id`** (`MatchDashboardPage.tsx`, `useMatchDashboard.ts`): single shared WebSocket connection backing the hero `LiveScoreboard`, `MatchSituation`, `CurrentOver` strip (supports 7+ ball overs), `MatchTabs` (`Live`, `Scorecard`, `Stats`, `Match Info` with keyboard arrow navigation), `BattingCard`, `BowlingCard`, `DeliveryFeed` (newest first, over grouping, pagination, scroll-away new-delivery button), `Scorecard`, inline SVG `MatchStats` charts, and `MatchInfo` (demo disclosure & squads)
- **Read-only full scorecard endpoint:** `GET /api/matches/:id/scorecard` (`server/src/services/scorecard.service.ts`), strictly scoped to the active `MatchCycle`, including computed `maidens`, `didNotBat`, `fallOfWickets`, `extras`, full squads/roles, and active-cycle deliveries
- **Exact reconnection recovery counter fix:** `server/src/websocket/replayService.ts` and `websocketServer.ts` emit `{ type: "replay_complete", matchId, boundarySeq, replayedCount }` right as the connection flips to `LIVE`, and `useMatchSocket.ts` exports pure `shouldCountAsRecovered()` so `recoveredCount` counts only reconnection replay deliveries (never initial load, normal live balls, or duplicates)
- **Production navigation & auth copy polish:** sticky header with live status & account controls, `/live-test` removed from public navigation (still available directly as a dev diagnostic route), and technical jargon removed from `AuthLayout.tsx` and `SignupPage.tsx`
- **Regression tests:** `server/tests/dashboard.regression.test.ts` (6 tests covering formatters, zero denominators, singular/plural match situations, 7+ ball overs, charts data, exact recovery counter behavior, and `GET /api/matches/:id/scorecard`). Total suite: **8/8 files, 73/73 passing**

### Completed in Phase 5 & 5C
- **Native WebSocket (`ws`) server** attached to the existing Node HTTP server on the same port (`5000` by default) at `/ws?matchId=<id>&since=<seq>` (no Socket.IO)
- **Shared delivery serializer** (`server/src/websocket/messageSerializer.ts`) ensuring REST history and WebSocket broadcast payloads stay identical with mandatory top-level `type: "ball"` and integer `seq`
- **Match room & connection management** (`MatchRoomManager`, `connectionManager.ts`, `heartbeat.ts`): room isolation, empty-room cleanup, 25s ping/pong heartbeats, 1 MiB `bufferedAmount` backpressure protection, single shared post-commit event listener
- **Race-safe missed-ball replay** (`replayService.ts`): buffers live events **before** boundary capture, paginates historical deliveries (`100`/page), drains buffer with gap recovery, flips atomically to `LIVE`, and handles `since > latestSeq` with recoverable `sync_notice`
- **Connection burst protection:** coalesced `matchExists` cache (60s TTL) and `knownLatestSeq` fast path eliminate 50-client upgrade DB pool storms
- **React client (`useMatchSocket.ts` & `/live-test`):** native browser WebSocket hook with snapshot-first alignment, dedupe by `seq`, exponential backoff with jitter, online/offline handling, and temporary dev-only verification page at `/live-test`
- **Load & replay verification scripts:** `npm.cmd run test:ws-load` (50 clients × 20 live balls) and `npm.cmd run test:ws-replay`

### Completed in Phase 4
- **Additive Prisma migration (`20261224160000_add_simulator_state_fields`):** added `matches.lastDeliveryAt`, `match_cycles.result` & `winnerTeamId`, `innings` active batter/bowler & `isFreeHit` state, and `balls` immutable `scoreAfter` snapshots + `isFreeHit`
- **Pure cricket engine (`server/src/simulator/`):** weighted delivery generator (11 outcomes, injectable RNG), integer-based scoring engine (overs, CRR, RRR, SR, economy, extras & bowler attribution), strike rotation, bowling rotation (no consecutive overs, max 4 overs in T20), innings/match lifecycle manager, typed post-commit event publisher (`match_start`, `ball`, `innings_end`, `match_end`), and drift-aware non-overlapping scheduler (`2500ms` default)
- **Transactional persistence (`server/src/services/simulator.service.ts`):** row-level `SELECT ... FOR UPDATE` lock on `matches` prevents duplicate `seq` across concurrent ticks, admin calls, and multiple processes; static team rosters cached outside the transaction for low WAN latency
- **REST APIs:** `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`, `GET /api/matches/:id/scoreboard`, and admin-only `POST /api/matches/:id/simulate`
- **Automatic continuous demo:** `demo` match automatically initializes, plays both innings, records results, rolls over to `MatchCycle + 1`, and preserves monotonic `lastSequence` across cycles and restarts

### Implemented Cricket Rules (and Simplified Scope Notes)
- All 11 delivery outcomes: dot, 1, 2, 3, 4, 6, wicket (`BOWLED`, `CAUGHT`, `LBW`, `RUN_OUT`), wide, no-ball, bye, leg-bye
- Integer `legalBalls` arithmetic only; overs formatted via `Math.floor(legalBalls / 6) + '.' + (legalBalls % 6)`
- Wides and no-balls do not increment `legalBalls`; byes and leg-byes increment `legalBalls` and are not charged to the bowler
- Free-hit state persists after a no-ball and restricts dismissals to `RUN_OUT`
- Run-outs are not credited to the bowler; wides do not count as balls faced
- No bowler bowls consecutive overs; T20 cap is 4 overs (24 legal balls) per bowler
- **Simplified rules:** tied matches end as `"Match tied"` (no super over); standard wides carry a 1-run penalty with 0 completed running runs

### Completed in Phase 3
- **Password hashing:** `argon2` (`argon2id`, OWASP baseline: `memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`) in `server/src/utils/password.ts`
- **JWT authentication:** HS256 signed/verified via `jsonwebtoken` with explicit algorithm restriction, `sub`, `iat`, `exp` (`1h`), `iss`, and `aud` in `server/src/utils/jwt.ts`
- **Auth & RBAC middleware:** `requireAuth` (reads `Authorization: Bearer <token>`, fetches live user & role from PostgreSQL), `requireRole('admin')`, and `express-rate-limit` (`authRateLimiter`)
- **API endpoints:** `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`, and `GET /api/admin/status`
- **Admin provisioning script:** `npm.cmd run auth:create-admin` (interactive hidden prompt, no public admin signup, never promotes existing fans)
- **JWT env setup helper:** `npm.cmd run auth:setup-env` (generates 48 random bytes into ignored `server/.env` without printing values or overwriting existing keys)
- **Frontend auth UI:** `/login` and `/signup` pages, `AuthLayout`, `AuthContext`, `useAuth`, `ProtectedRoute`, `FormInput`, `PasswordInput`, `LoadingButton`, header username/role display & logout
- **In-memory session note:** Bearer tokens are held strictly in memory for Phase 3 (never stored in `localStorage`). Refreshing the page requires signing in again until cookie/session persistence is added.

### Completed in Phase 2 & 2B
- Live Neon PostgreSQL connectivity confirmed for both `DATABASE_URL` (pooled) and `DIRECT_URL` (direct)
- Initial migration `20261224000000_init_cricket_schema` applied cleanly via `prisma migrate deploy` (`Database schema is up to date!`)
- Idempotent seed executed twice: `2` teams (`CSKX`, `MTX`), `22` players (11 per team), `1` match (`demo`, `SCHEDULED`, `lastSequence: 0`), `1` match cycle, `2` initial innings (`NOT_STARTED`), `0` balls
- `npm.cmd run db:check` passed (`Database verification: PASSED`)

### Troubleshooting Note
- An earlier `ENOTFOUND` error occurred due to local DNS resolution; once DNS resolution was fixed on the host machine, both pooled and direct Neon connections succeeded with `SELECT 1`. A transient `P1001` from Prisma's migration engine resolved on immediate retry.

### Implemented in Phase 1
- npm workspaces monorepo (`client/` and `server/`) with a single root `package-lock.json`
- Shared root tooling: ESLint (flat config), Prettier, TypeScript strict checking, `concurrently`
- React + Vite + TypeScript + Tailwind CSS v4 frontend with React Router and a reusable Axios client
- Responsive initialization page calling the real `GET /api/health` endpoint
- Node.js + Express 5 + TypeScript backend separated into `app.ts` and `server.ts`
- `GET /api/health` endpoint returning HTTP `200` and exact payload `{ "status": "ok" }`
- Environment validation via Zod, Helmet, CORS, JSON 404 responses, safe invalid-JSON error handling, and graceful shutdown
- Automated Vitest + Supertest backend tests

### Implemented in Phase 2
- **Prisma ORM 7.10.1** installed inside the `server` workspace alongside `@prisma/client@7.10.1`, `@prisma/adapter-pg@7.10.1`, `pg`, and `@types/pg`
- **Prisma 7 configuration** in `server/prisma.config.ts` loading `server/.env` reliably from either root or `server/`
- **PostgreSQL driver adapter** (`@prisma/adapter-pg` + `pg.Pool`) with a lazy singleton Prisma Client in `server/src/config/database.ts` and graceful pool shutdown in `server/src/server.ts`
- **Normalized relational schema** (`server/prisma/schema.prisma`) with 10 models (`User`, `Team`, `Player`, `Match`, `MatchCycle`, `Innings`, `Ball`, `Commentary`, `ChatMessage`, `InningsSummary`) and 7 enums
- **Version-controlled initial migration** (`server/prisma/migrations/20261224000000_init_cricket_schema/migration.sql`) including PostgreSQL `CHECK` constraints and a cross-table trigger ensuring each ball's innings belongs to the same match
- **Idempotent seed script** (`server/prisma/seed.ts`) creating **Chennai Strikers (`CSKX`)**, **Mumbai Titans (`MTX`)**, 22 fictional players, demo match `demo`, initial cycle `1`, and innings `1` and `2`
- **Database verification script** (`server/src/scripts/checkDatabase.ts`) validating connectivity, counts, relationships, and applied migrations without exposing credentials
- **Pure cricket domain helpers** (`server/src/utils/cricket.ts`) and unit tests (`server/tests/cricket.test.ts`, `server/tests/database.config.test.ts`)

### Frontend Routes

| Route | Access | Purpose |
| --- | --- | --- |
| `/` | Public | Live Match Centre defaulting to match `demo` |
| `/match/:id` | Public | Live Match Centre for a specific match ID |
| `/login` | Public | Fan/admin sign-in page |
| `/signup` | Public | Public fan registration page |
| `/live-test` | Direct dev route | Diagnostic WebSocket test page (hidden from public navigation) |

### Planned for Later Phases (Not Implemented Yet)
- AI-generated commentary & match-based AI Q&A
- Fan chat & interactive leaderboard
- Cloud deployment & cookie-based session persistence

## Technology Stack

### Installed
- **Frontend:** React, Vite, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), React Router, Axios, Lucide React
- **Backend:** Node.js, Express 5, TypeScript, Zod, Helmet, CORS, dotenv
- **Database & ORM:** PostgreSQL (Neon), Prisma ORM `7.10.1`, `@prisma/client@7.10.1`, `@prisma/adapter-pg@7.10.1`, `pg`, `@types/pg`
- **Testing & Tooling:** npm workspaces, concurrently, tsx, ESLint, Prettier, Vitest, Supertest

### Planned Dependencies (Future Phases)
- `ws` and `@types/ws` (native WebSockets — intentionally used instead of Socket.IO)
- `jsonwebtoken` and `@types/jsonwebtoken` (JWT authentication)
- `bcrypt` and `@types/bcrypt` (password hashing)
- AI provider SDK or REST client (configured via `AI_PROVIDER` and `AI_API_KEY`)

## Prerequisites

- **Node.js** `>= 20.0.0` (verified with `v24.18.0`)
- **npm** `>= 10.0.0` (verified with `11.16.0`)
- A **Neon PostgreSQL** project (or local PostgreSQL instance)

## Installation

Install all workspace dependencies from the repository root:

```bash
npm install
```

> **Windows PowerShell note:** If PowerShell execution policy blocks `npm.ps1`, use `npm.cmd` and `npx.cmd` instead (for example, `npm.cmd install`).

## Environment Configuration

Copy the example environment files before customizing local settings:

- **Backend (`server/.env.example` → `server/.env`):**
  ```env
  PORT=5000
  NODE_ENV=development
  CLIENT_URL=http://localhost:5173

  # PostgreSQL / Neon database configuration
  DATABASE_URL=postgresql://USER:PASSWORD@HOST-pooler.REGION.aws.neon.tech/DBNAME?sslmode=require
  DIRECT_URL=postgresql://USER:PASSWORD@HOST.REGION.aws.neon.tech/DBNAME?sslmode=require

  # Future phases
  JWT_SECRET=
  AI_PROVIDER=
  AI_API_KEY=
  ```
- **Frontend (`client/.env.example` → `client/.env`):**
  ```env
  VITE_API_URL=http://localhost:5000/api
  ```

### Neon Configuration Notes
- **`DATABASE_URL`**: Use Neon's **pooled** connection string (contains `-pooler` in the hostname) for runtime Express queries through `@prisma/adapter-pg` and `pg.Pool`.
- **`DIRECT_URL`**: Use Neon's **direct (unpooled)** connection string for Prisma CLI migrations (`prisma migrate deploy`) to avoid pooler limitations with DDL and advisory locks.
- **TLS / SSL**: Keep TLS certificate verification enabled (`sslmode=require` or `sslmode=verify-full` for forward compatibility with `pg` v9 / `pg-connection-string` v3). Never disable TLS verification.
- Never commit `server/.env` or expose credentials in logs, screenshots, or code.

## Database Setup & Workflow

Run all database commands from the repository root:

1. **Validate the Prisma schema:**
   ```bash
   npm.cmd run db:validate
   ```
2. **Generate Prisma Client** (outputs CommonJS-compatible TypeScript client into `server/src/generated/prisma/`):
   ```bash
   npm.cmd run db:generate
   ```
3. **Apply version-controlled migrations** using `DIRECT_URL`:
   ```bash
   npm.cmd run db:migrate
   ```
4. **Seed the database** (idempotent — safe to run repeatedly):
   ```bash
   npm.cmd run db:seed
   ```
5. **Verify database connectivity, counts, relationships, and migration state:**
   ```bash
   npm.cmd run db:check
   ```
6. **Optional — inspect data visually in Prisma Studio:**
   ```bash
   npm.cmd run db:studio
   ```

> **Non-destructive policy:** Never run `prisma migrate reset` or `prisma db push` against a shared or production database. Always review SQL files under `server/prisma/migrations/` before deploying.

## Local Development

Start both the frontend (`http://localhost:5173`) and backend (`http://localhost:5000`) concurrently from the root directory:

```bash
npm.cmd run dev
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
| `npm run db:generate` | Generates Prisma Client into `server/src/generated/prisma` |
| `npm run db:validate` | Validates `server/prisma/schema.prisma` |
| `npm run db:migrate` | Applies pending migrations using `prisma migrate deploy` |
| `npm run db:seed` | Runs the idempotent seed script (`server/prisma/seed.ts`) |
| `npm run db:check` | Verifies PostgreSQL connectivity, seed data, relationships, and migration state |
| `npm run db:studio` | Opens Prisma Studio to browse database tables |

## Authentication Setup & Usage

Generate missing local JWT environment variables (never overwrites existing secrets):

```bash
npm.cmd run auth:setup-env
```

Provision an administrator account locally (hidden interactive prompt, never promotes existing fans):

```bash
npm.cmd run auth:create-admin
```

### Auth Environment Variables (`server/.env`)
- `JWT_SECRET` — minimum 32 random bytes (generated locally with `crypto.randomBytes(48).toString('base64url')`)
- `JWT_EXPIRES_IN` — access token lifetime (default `1h`)
- `JWT_ISSUER` — expected `iss` claim (default `krikbuzz-live`)
- `JWT_AUDIENCE` — expected `aud` claim (default `krikbuzz-live-users`)
- `COOKIE_SAME_SITE` — refresh cookie `SameSite` policy (`lax` default, `strict`, or `none` with HTTPS `Secure`)
- `REFRESH_TOKEN_TTL_DAYS` — refresh cookie lifetime in days (default `7`)

### Simulator Environment Variables (`server/.env`)
- `SIMULATOR_ENABLED` — `true` (default in development/production) or `false` (automatically disabled in `NODE_ENV=test`)
- `SIMULATOR_INTERVAL_MS` — target delivery cadence in milliseconds (default `2000`, giving a 1000ms safety margin below the 3-second ceiling)

### WebSocket Configuration
- **Endpoint:** `/ws?matchId=<id>&since=<seq>` (public read-only live stream; client-to-server publishing is rejected)
- **Frontend URL:** defaults to `ws://` (local HTTP) or `wss://` (HTTPS) derived from `VITE_API_URL`; override with optional `VITE_WS_URL`
- **Load test:** `npm.cmd run test:ws-load` (50 clients × 20 live deliveries; exits non-zero on any miss, dup, out-of-order, or `>1000ms` latency)
- **Replay test:** `npm.cmd run test:ws-replay` (disconnects, waits for 5+ new deliveries, verifies exact REST match + live continuation)
- **Reverse proxy note:** Behind HTTPS/cloud proxies, enable WebSocket upgrade forwarding (`Upgrade` / `Connection` headers) so `wss://` reaches `/ws`.
- **Single-instance note:** Room management uses in-memory `Map<string, Set<ClientConnection>>`. Multi-instance scaling requires replacing the local `MatchEventPublisher` with Redis Pub/Sub or PostgreSQL `LISTEN/NOTIFY`.

## Implemented API Endpoints

| Method | Path | Auth | Status | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `200` | `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | Public (rate limited) | `201` | `{ "token": "...", "user": { "id", "email", "name", "role": "fan" } }` |
| `POST` | `/api/auth/login` | Public (rate limited) | `200` | `{ "token": "...", "user": { "id", "email", "name", "role": "fan" \| "admin" } }` (sets `HttpOnly` refresh cookie) |
| `POST` | `/api/auth/refresh` | `HttpOnly` cookie + CSRF origin | `200` | `{ "token": "...", "user": { ... } }` (rotates refresh token family) |
| `POST` | `/api/auth/logout` | Cookie + CSRF origin | `200` | `{ "ok": true }` (revokes family, clears cookies) |
| `GET` | `/api/auth/me` | Bearer JWT | `200` | `{ "user": { "id", "email", "name", "role" } }` |
| `GET` | `/api/admin/status` | Bearer JWT (`admin`) | `200` | `{ "status": "ok", "message": "Admin access verified", "user": { ... } }` |
| `GET` | `/api/matches` | Public | `200` | `{ "matches": [ { "id": "demo", ... } ] }` |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `200` | `{ "balls": [ { "type": "ball", "seq": 1, ... } ] }` |
| `GET` | `/api/matches/:id/scoreboard` | Public | `200` | Full database-backed scoreboard snapshot |
| `GET` | `/api/matches/:id/scorecard` | Public | `200` | Active-cycle two-innings scorecard (batters, bowlers with maidens, extras, FoW, squads) |
| `GET` | `/api/matches/:id/leaderboard?category=predictions\|achievements&scope=current\|all&limit=50` | Public | `200` | Live match leaderboard (official M4 prediction rankings by default) |
| `POST` | `/api/matches/:id/predictions` | Bearer JWT | `201` | Submits free next-over run-range prediction (`409` if locked or duplicate) |
| `GET` | `/api/matches/:id/predictions/me` | Bearer JWT | `200` | Next open over, saved prediction, official M4 rank/points, and history |
| `GET` | `/api/matches/:id/participation/me` | Bearer JWT | `200` | Authenticated fan optional achievement rank, activities, and history |
| `POST` | `/api/matches/:id/participation` | Bearer JWT | `201` | Records free check-in / innings engagement (`409` on duplicate) |
| `GET` | `/api/matches/:id/chat?before=<id>&limit=30` | Public | `200` | Cursor-paginated approved fan chat messages + safe `moderationEnabled` boolean |
| `POST` | `/api/matches/:id/chat` | Bearer JWT (5/10s) | `201` | Moderates via server-side AI (`Ollama` + `qwen3:1.7b`), persists, and broadcasts chat message (`422` blocked, `429` rate limit, `503` AI unavailable) |
| `GET` | `/api/matches/:id/commentary?since=<seq>&limit=100` | Public | `200` | Persisted AI & factual ball-by-ball commentary (recovery without per-ball polling) |
| `POST` | `/api/matches/:id/ask` | Public (20/min) | `200` | Hybrid grounded Ask the Match AI (`{"answer":"..."}`; refuses unsupported/adversarial queries honestly) |
| `POST` | `/api/matches/:id/simulate` | Bearer JWT (`admin`) | `201` | Single committed `ball` event DTO |

### Local AI Moderation Setup (Phase 8B — Ollama + Qwen3)

Krikbuzz Live integrates **genuine local AI moderation** for fan chat using **Ollama** and **`qwen3:1.7b`** (never exposed directly to browsers or the public internet):

1. Install [Ollama](https://ollama.com) locally and pull the model:
   ```bash
   ollama pull qwen3:1.7b
   ```
2. Configure `server/.env` (see `server/.env.example`):
   ```env
   AI_PROVIDER=ollama
   OLLAMA_BASE_URL=http://127.0.0.1:11434
   OLLAMA_MODEL=qwen3:1.7b
   AI_MODERATION_TIMEOUT_MS=8000
   AI_MAX_CONCURRENT_REQUESTS=2
   AI_MAX_QUEUE_SIZE=10
   ```
3. Restart the backend server. `GET /api/matches/demo/chat` will report `"moderationEnabled": true` (without exposing the Ollama URL or model name).
4. Optional read-only evaluation (writes **nothing** to PostgreSQL):
   ```bash
   npm.cmd run eval:moderation --workspace=server
   ```

> **Deployment note:** Local Ollama requires the host machine running Ollama to remain online. For public cloud deployments (Render/Fly/Railway), configure a hosted or separately hosted private AI inference endpoint instead of `127.0.0.1`. Do **not** expose Ollama port `11434` directly to the public internet. If the AI provider is unconfigured, overloaded, returns malformed JSON, or times out, chat **fails closed with HTTP `503`** so unmoderated messages are never published.

Send Bearer tokens on protected endpoints using:

```http
Authorization: Bearer <token>
```

Unknown routes return HTTP `404` with `{ "error": "Route not found" }`. Malformed JSON payloads return HTTP `400` with `{ "error": "Invalid JSON payload" }` without exposing stack traces.

### Example Auth Requests

```bash
# Sign up (always assigns role "fan")
curl -X POST http://localhost:5000/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"name":"Example User","email":"user@example.com","password":"ExamplePassword123!"}'

# Log in
curl -X POST http://localhost:5000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","password":"ExamplePassword123!"}'

# Fetch current authenticated profile
curl http://localhost:5000/api/auth/me \
  -H "Authorization: Bearer <YOUR_TOKEN>"
```

## Single-Service Production Build & Docker (Phase 10B)

In production (`NODE_ENV=production`), Express serves the compiled React frontend (`client/dist`), REST API (`/api/*`), and native WebSocket server (`/ws`) from a **single origin & port** — avoiding cross-domain cookie/CORS issues and deriving `wss://` automatically from the browser location.

```bash
# Build client + server (single root command)
npm run build

# Apply pending database migrations (uses DIRECT_URL)
npm run db:migrate

# Start single-service production server
npm run start --workspace=server
```

### Health & Readiness Endpoints
- `GET /api/health` → `200 {"status":"ok"}` (DB-independent liveness probe; mandatory contract)
- `GET /api/ready` → `200 {"status":"ready"}` or `503 {"status":"not_ready"}` (lightweight PostgreSQL check)

### Docker Deployment
A multi-stage `Dockerfile` (`node:24-bookworm-slim`, `npm ci`, `prisma generate`, `npm run build`, non-root `node` user) and `.dockerignore` (never copies `.env` files) are provided at the repo root:

```bash
docker build -t krikbuzz-live .
docker run -p 5000:5000 --env-file server/.env krikbuzz-live
```

Key production environment variable **names**: `PORT`, `HOST` (`0.0.0.0`), `TRUST_PROXY` (`false`, hop count e.g. `1`, or `true`), `NODE_ENV` (`production`), `CLIENT_URL`, `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `COOKIE_SAME_SITE`, `SIMULATOR_ENABLED`, `SIMULATOR_INTERVAL_MS`, `AI_PROVIDER`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `AI_COMMENTARY_ENABLED`.

*(Note: 35 days at 1 delivery / 2s requires ~1.41 GB storage for `balls` + `commentaries` and ~16.6M tokens/day for 24×7 AI commentary. Hosted AI provider integration and cloud deployment are pending Phase 10C.)*

### Cloudflare Workers AI (Phase 10E.3 — Verified Hosted Free Tier Option)
Krikbuzz Live supports **Cloudflare Workers AI** (`10,000` free neurons/day) alongside local Ollama via the same backend-only AI abstraction:

- Required server environment variable **names**: `AI_PROVIDER=cloudflare`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_AI_MODEL` (default: **`@cf/meta/llama-3.3-70b-instruct-fp8-fast`** — verified 4/4 real smoke test: respectful mod `1853ms`, abusive mod `779ms`, Ask `TOP_SCORER` `1260ms`, commentary `1664ms`). `MODERATION_PROVIDER` does **not** need to be changed when `AI_PROVIDER=cloudflare` is set.
- Optional per-feature overrides: `CLOUDFLARE_MODERATION_MODEL`, `CLOUDFLARE_ASK_MODEL`, `CLOUDFLARE_COMMENTARY_MODEL`.
- Active verified alternative: `@cf/qwen/qwen3-30b-a3b-fp8` (`4,625` in / `30,475` out neurons per M tokens). *(Note: `llama-3.2-3b-instruct` and `llama-3.1-8b-instruct-fp8-fast` were deprecated/removed Nov 20, 2026 with HTTP `410`.)*
- **Quota safeguard:** Cloud AI commentary defaults to **disabled** (`AI_COMMENTARY_ENABLED=false`) on Cloudflare because 43,200 deliveries/day exceeds 10,000 neurons/day (`~741,250 neurons/day` on `llama-3.3-70b-instruct-fp8-fast`), while moderation (`~1,043 neurons/day`) and Ask the Match (`~2,287 neurons/day`) operate independently within **`~33.3%`** of the free allowance.
- Local isolated smoke test (max 4 API calls, zero DB writes, never prints secrets): `npm.cmd run smoke:cloudflare --workspace=server`

### Hybrid AI Commentary (Phase 10F.1 / 10F.2 — Option C)
To deliver grounded commentary on **every** committed delivery without exhausting Cloudflare Workers AI's `10,000` free neurons/day quota (`43,200` deliveries/day at 1 ball / 2s):

- **Supported modes (`AI_COMMENTARY_MODE`):**
  - `fresh`: Fresh per-ball LLM inference (default for local Ollama `qwen3:1.7b`).
  - `template`: Deterministic replay-stable rendering from the curated template bank (`server/src/services/commentary/templateBank.generated.ts`, v`2.0.0`, **`llm-generated-and-edited`**: base draft from offline local Ollama `qwen3:1.7b`, all `127` candidates reviewed individually and editorially rewritten into concise, accurate cricket lines; **0 ongoing cloud neurons**, zero runtime laptop dependency). Default for Cloudflare/other hosted providers.
  - `hybrid`: Always emits validated `ai_template` commentary and upgrades significant deliveries (`4`, `6`, wickets, innings/match end) to fresh LLM commentary **only** when `AI_COMMENTARY_ENABLED=true`, active viewers `> 0` (`AI_COMMENTARY_REQUIRE_VIEWERS=true`), a durable budget state file is configured in production on Cloudflare (`AI_BUDGET_STATE_PATH`), and the UTC `DailyCommentaryBudget` (`AI_COMMENTARY_DAILY_NEURON_BUDGET=2000`) approves reservation. Otherwise **fails closed** to `template` mode safely.
  - `factual`: Deterministic non-LLM fallback only.
- **Honest provenance badges:**
  - **`AI`** (emerald): Fresh per-ball LLM inference (`source: "ai_fresh"`, `isAiGenerated: true`).
  - **`AI Template`** (sky): Curated offline LLM-drafted & edited template bound to authoritative DB facts (`source: "ai_template"`, `isAiGenerated: false`).
  - **`Factual`** (slate): Deterministic fallback (`source: "fallback"`, `isAiGenerated: false`).
- **Storage & migration note:** Zero DB migration required (`commentaries.provider` stores provenance such as `llm-template-edited:qwen3:1.7b:v2.0.0`). Full-text commentary rows are still persisted per delivery — no storage reduction is claimed in Phase 10F.2.

## AI Usage Log

See [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) for the chronological log of AI-assisted work, verification steps, and manual review notes.
