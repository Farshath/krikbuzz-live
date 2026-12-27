# Architecture — Krikbuzz Live

This document outlines the **Day 1 — Phase 1 & Phase 2** architecture and clearly distinguishes what is **currently implemented** from what is **planned** for future phases.

## System Architecture Overview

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
        DBClient["Prisma Client 7 + adapter-pg (pg.Pool)"]
        HTTP --> Express --> MW --> Health
        Express -. "Future routes" .-> DBClient
    end

    subgraph Data["PostgreSQL (Neon - Migrated & Verified)"]
        Pooler["Neon Pooled Endpoint (DATABASE_URL)"]
        Direct["Neon Direct Endpoint (DIRECT_URL)"]
        PG[("PostgreSQL Database")]
        Pooler --> PG
        Direct --> PG
    end

    subgraph Planned["Planned Services (Not Implemented Yet)"]
        WS["Native WebSocket Server (ws)"]
        AI["AI Commentary & Q&A Provider"]
        Sim["Ball-by-Ball Match Simulator"]
    end

    Axios -- "HTTP REST (VITE_API_URL)" --> HTTP
    DBClient -- "Runtime Queries" --> Pooler
    HTTP -. "Future upgrade" .-> WS
    Express -. "Future prompts" .-> AI
    Sim -. "Future transactions" .-> DBClient
    Sim -. "Future events" .-> WS
```

Solid lines represent **implemented** modules and configurations. Dashed lines represent **planned** integrations for later phases.

## Database Architecture (Phase 2)

- **Database:** PostgreSQL hosted on Neon.
- **ORM:** Prisma ORM `7.10.1` using the Prisma 7 architecture:
  - `server/prisma.config.ts` holds CLI schema, migration, seed, and `DIRECT_URL` datasource configuration.
  - `server/prisma/schema.prisma` defines models, enums, relations, unique constraints, and indexes using the `prisma-client` generator (`moduleFormat = "cjs"`, output `../src/generated/prisma`).
  - `server/src/config/database.ts` instantiates a lazy singleton `PrismaClient` using `@prisma/adapter-pg` and `pg.Pool` connected via `DATABASE_URL`.
- **Health check independence:** Because `getPrismaClient()` is initialized lazily on first use, `GET /api/health` and Phase 1 tests run without requiring database connectivity or credentials.

### Entity Relationship Diagram

```mermaid
erDiagram
    User ||--o{ ChatMessage : posts
    Team ||--o{ Player : employs
    Team ||--o{ Match : "plays as teamA"
    Team ||--o{ Match : "plays as teamB"
    Team ||--o{ Innings : "bats in"
    Team ||--o{ Innings : "bowls in"
    Match ||--o{ MatchCycle : tracks
    Match ||--o{ Ball : records
    Match ||--o{ ChatMessage : receives
    MatchCycle ||--o{ Innings : contains
    Innings ||--o{ Ball : includes
    Innings ||--o| InningsSummary : summarizes
    Player ||--o{ Ball : "striker"
    Player ||--o{ Ball : "nonStriker"
    Player ||--o{ Ball : "bowler"
    Player ||--o{ Ball : "dismissedPlayer"
    Ball ||--o| Commentary : describes

    User {
        string id PK
        string name
        string email UK
        string passwordHash
        UserRole role
        datetime createdAt
        datetime updatedAt
    }

    Team {
        string id PK
        string name
        string shortName UK
        datetime createdAt
        datetime updatedAt
    }

    Player {
        string id PK
        string name
        string teamId FK
        PlayerRole role
        string battingStyle
        string bowlingStyle
        datetime createdAt
        datetime updatedAt
    }

    Match {
        string id PK "Supports exact id 'demo'"
        string teamAId FK
        string teamBId FK
        string venue
        MatchStatus status
        string format
        int oversPerInnings
        int currentInnings
        int lastSequence
        datetime createdAt
        datetime updatedAt
    }

    MatchCycle {
        string id PK
        string matchId FK
        int cycleNumber
        MatchStatus status
        datetime startedAt
        datetime completedAt
        datetime createdAt
        datetime updatedAt
    }

    Innings {
        string id PK
        string matchCycleId FK
        int inningsNumber
        string battingTeamId FK
        string bowlingTeamId FK
        int totalRuns
        int wickets
        int legalBalls
        int target
        InningsStatus status
        datetime startedAt
        datetime completedAt
    }

    Ball {
        string id PK
        string matchId FK
        string inningsId FK
        int seq
        int overNumber
        int ballNumber
        string strikerId FK
        string nonStrikerId FK
        string bowlerId FK
        int batterRuns
        int extraRuns
        ExtraType extraType
        int totalRuns
        boolean isLegal
        boolean isWicket
        WicketType wicketType
        string dismissedPlayerId FK
        datetime createdAt
    }

    Commentary {
        string id PK
        string ballId FK,UK
        string content
        string provider
        datetime createdAt
    }

    ChatMessage {
        string id PK
        string matchId FK
        string userId FK
        string text
        ModerationStatus moderationStatus
        datetime createdAt
    }

    InningsSummary {
        string id PK
        string inningsId FK,UK
        string summary
        json highlights
        datetime createdAt
    }
```

### Database Models

| Model | Table | Purpose |
| --- | --- | --- |
| `User` | `users` | Stores fans and admins with normalized unique emails, `passwordHash` (never exposed in public APIs), and `UserRole` (`FAN`, `ADMIN`). |
| `Team` | `teams` | Stores cricket teams identified by unique `shortName` (`CSKX`, `MTX`). |
| `Player` | `players` | Stores squad members linked to a team with `PlayerRole`, batting style, and bowling style. Unique `(teamId, name)`. |
| `Match` | `matches` | Public match record (`id = "demo"`), referencing distinct `teamA` and `teamB`, format, status, and monotonically increasing `lastSequence`. |
| `MatchCycle` | `match_cycles` | Separates historical simulated match runs under the same public match ID `"demo"` so stats from different cycles never mix. |
| `Innings` | `innings` | Tracks one innings within a `MatchCycle` (1 or 2). Stores `legalBalls` as an integer instead of decimal overs. |
| `Ball` | `balls` | Immutable record of every legal and illegal delivery with unique `(matchId, seq)`. Links striker, non-striker, bowler, and optional dismissed player. |
| `Commentary` | `commentaries` | One-to-one optional AI commentary attached asynchronously after delivery persistence (`ballId` unique). |
| `ChatMessage` | `chat_messages` | Fan chat messages associated with a user and match, with `ModerationStatus` and non-empty text enforcement. |
| `InningsSummary` | `innings_summaries` | One-to-one AI-generated summary and structured `highlights` JSON (3 highlights) for an innings. |

### Foreign Key Relationships & Deletion Policies

All foreign keys use `ON DELETE RESTRICT` (`onDelete: Restrict`) to protect historical match, player, delivery, commentary, and chat records against accidental cascading deletes. Disambiguated Prisma relation names (`BallStriker`, `BallNonStriker`, `BallBowler`, `BallDismissedPlayer`, `MatchTeamA`, `MatchTeamB`, `InningsBattingTeam`, `InningsBowlingTeam`) keep multi-reference relationships explicit and type-safe.

### Indexing Strategy

| Table | Index / Constraint | Reason |
| --- | --- | --- |
| `users` | `UNIQUE(email)` | Fast login/signup lookup and uniqueness without a duplicate index. |
| `teams` | `UNIQUE(shortName)`, `INDEX(name)` | Exact lookup by short code and search by team name. |
| `players` | `UNIQUE(teamId, name)`, `INDEX(teamId, role)` | Prevents duplicate players on a team and speeds up role-based squad selection. |
| `matches` | `INDEX(status)`, `INDEX(teamAId)`, `INDEX(teamBId)` | Filter active/scheduled matches and join teams efficiently. |
| `match_cycles` | `UNIQUE(matchId, cycleNumber)`, `INDEX(matchId, status)` | Prevents duplicate cycle numbers and locates the active cycle quickly. |
| `innings` | `UNIQUE(matchCycleId, inningsNumber)`, `INDEX(matchCycleId, status)`, `INDEX(battingTeamId)`, `INDEX(bowlingTeamId)` | Prevents duplicate innings per cycle and accelerates scoreboard queries. |
| `balls` | `UNIQUE(matchId, seq)` | Guarantees unique per-match ordering and directly backs `GET /api/matches/:id/balls?since=<seq>`. |
| `balls` | `INDEX(inningsId, seq)` | Efficient ordered retrieval of deliveries within an innings. |
| `balls` | `INDEX(strikerId)`, `INDEX(bowlerId)`, `INDEX(dismissedPlayerId)` | Supports batting, bowling, and dismissal aggregations for player stats. |
| `commentaries` | `UNIQUE(ballId)` | Enforces one commentary per delivery and fast ball→commentary lookup. |
| `chat_messages` | `INDEX(matchId, createdAt)`, `INDEX(userId, createdAt)` | Supports paginated chat history and future per-user rate limiting. |
| `innings_summaries` | `UNIQUE(inningsId)` | Enforces one summary per innings. |

No unique constraint is placed on `(inningsId, overNumber, ballNumber)` so multiple illegal deliveries (wides and no-balls) within the same over can be recorded cleanly.

### Sequence Number & Match Cycle Design

- **`Match.lastSequence`** is a monotonically increasing integer starting at `0` for a brand-new match.
- When a simulated match completes and restarts in a new loop, the simulator creates a new **`MatchCycle`** (`cycleNumber + 1`) with fresh `Innings` rows (`inningsNumber = 1` and `2`), **never** resetting `Match.lastSequence`.
- This keeps historical statistics isolated per cycle while ensuring reconnecting clients can always ask for `seq > lastSeenSeq` without collisions or skipped updates.

### Overs Representation

Overs are never stored as floating-point decimals (which break base-6 cricket arithmetic). `Innings.legalBalls` is stored as an integer and formatted in `server/src/utils/cricket.ts` via `formatOversFromLegalBalls(legalBalls)`: `completedOvers = Math.floor(legalBalls / 6)`, `ballsInCurrentOver = legalBalls % 6`. Wides and no-balls set `isLegal = false` and do not increment `legalBalls`.

### Database Integrity Beyond Prisma Schema

Reviewed SQL in `server/prisma/migrations/20261224000000_init_cricket_schema/migration.sql` adds PostgreSQL `CHECK` constraints and a trigger:
- Normalized non-empty `users.email`
- Distinct teams on `matches` and `innings`
- Non-negative counters and run totals
- `balls.totalRuns = balls.batterRuns + balls.extraRuns`
- `balls.isLegal` matching `extraType`
- `balls.isWicket` matching `wicketType` and `dismissedPlayerId`
- Distinct `strikerId` and `nonStrikerId`
- Non-empty trimmed `chat_messages.text`
- Trigger `balls_ensure_innings_match_trg` verifying that `balls.inningsId` belongs to a `match_cycles` row matching `balls.matchId`

### Database Transaction Strategy (Future Simulator Writes)

When the match simulator persists a delivery in a later phase, it will wrap the write in a single `prisma.$transaction(async (tx) => { ... })`:
1. Lock or atomically increment `matches.lastSequence` (`increment: 1`) and read the new `seq`.
2. Insert the `balls` row with that exact `seq` and validated run/extra/wicket fields.
3. Update the parent `innings` row (`totalRuns`, `wickets`, `legalBalls`, `status`) atomically.
4. Commit the transaction **before** broadcasting over WebSocket or enqueueing asynchronous AI commentary generation.

If any step fails, PostgreSQL rolls back the entire delivery so the scoreboard and delivery log never drift out of sync.

### Connection Pooling & Graceful Shutdown

- Runtime queries use Neon's **pooled** `DATABASE_URL` via `pg.Pool` (`max: 10`, `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 15_000`).
- A `globalThis` singleton prevents hot reloads (`tsx watch`) from spawning duplicate pools.
- `server/src/server.ts` calls `disconnectDatabase()` on `SIGINT`/`SIGTERM` after closing the HTTP server so Prisma and `pg.Pool` drain cleanly.

### Reconnection & Replay Design

The schema directly supports the future replay contract:

```text
GET /api/matches/:id/balls?since=<seq>
→ { "balls": [...] }
```

Backed by `UNIQUE(matchId, seq)`, PostgreSQL executes an index range scan (`WHERE matchId = $1 AND seq > $2 ORDER BY seq ASC`). Clients track the highest `seq` received and fetch missed deliveries after any WebSocket disconnect.

## Key Engineering Trade-offs

1. **Prisma 7 driver adapter (`@prisma/adapter-pg`) + `pg.Pool`:** Required by Prisma 7's Rust-free engine architecture, keeps pooling explicit, and works smoothly with both Node.js and Neon.
2. **Separating `DATABASE_URL` (pooled) and `DIRECT_URL` (direct):** Prevents PgBouncer transaction-pooling issues during DDL migrations while keeping runtime connections lightweight.
3. **`MatchCycle` table under public `id = "demo"`:** Preserves a stable URL/match ID for looping demos without mixing stats across runs or resetting `seq`.
4. **Database `CHECK` constraints + trigger in reviewed SQL:** Adds defense-in-depth invariants that Prisma schema syntax alone cannot express.
5. **`ON DELETE RESTRICT` across historical tables:** Favors data safety over convenience so accidental parent deletes cannot wipe delivery history.
6. **Lazy `PrismaClient` initialization:** Keeps unit tests and `GET /api/health` completely decoupled from live database connectivity.
7. **CommonJS output (`moduleFormat = "cjs"`):** Matches the existing `server/tsconfig.json` setup without needing invasive ESM migrations across tests and tooling.

## Authentication & Authorization Architecture (Phase 3)

```mermaid
sequenceDiagram
    participant C as React Client (In-Memory Token)
    participant RL as Rate Limiter
    participant Auth as Auth Controller & Service
    participant DB as PostgreSQL (Prisma)

    C->>RL: POST /api/auth/signup or /login
    RL->>Auth: Zod .strict() validation
    Auth->>DB: Query / insert user (Argon2id hash, role=FAN on signup)
    DB-->>Auth: User record (no passwordHash returned)
    Auth-->>C: 201/200 { token (HS256, 1h), user }

    C->>Auth: GET /api/auth/me or /api/admin/status (Authorization: Bearer)
    Auth->>Auth: Verify HS256 sig, exp, iss, aud
    Auth->>DB: Fetch live user & role by sub
    DB-->>Auth: Current user (401 if deleted)
    Auth->>Auth: requireRole('admin') -> 403 for fan
    Auth-->>C: 200 sanitized payload
```

### Security Decisions
- **Password hashing:** `argon2` (`argon2id`, `memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`). Passwords are never trimmed or truncated and support up to 128 characters.
- **Timing-attack mitigation:** Login verifies against a lazily computed dummy Argon2id hash when an email does not exist, returning the same generic `401 Invalid email or password` error.
- **JWT signing & verification:** Strictly pinned to `HS256` with server-side secret (`>= 32` random bytes), validating signature, `exp` (`1h`), `iss`, `aud`, and `sub`. Unsigned tokens (`alg: "none"`) are rejected.
- **Server-enforced RBAC:** `signupSchema` uses Zod `.strict()` to reject unexpected fields like `role`; public signup always stores `FAN`. `requireAuth` fetches the live user and role from PostgreSQL on every protected request so deleted users lose access immediately and role changes apply without waiting for token expiry.
- **Admin provisioning:** Handled exclusively via the local CLI script `npm.cmd run auth:create-admin` (hidden interactive prompt, never promotes existing fans, never exposed over HTTP).
- **Rate limiting:** `express-rate-limit` protects `/api/auth/signup` and `/api/auth/login` against brute-force attempts (`HTTP 429`).
- **Frontend token storage:** Tokens are stored strictly in React state / module memory (never `localStorage`). Refreshing the page requires logging in again until secure cookie-based session persistence is implemented.

### Current Limitations
- No refresh tokens or `HttpOnly` cookie persistence yet (page refresh clears in-memory session).
- No email verification or password reset flow in this phase.
- Automated auth tests use an isolated in-memory repository mock so live Neon data stays untouched.

## Cricket Simulation & Transactional Persistence (Phase 4)

- **Additive schema extensions (`20261224160000_add_simulator_state_fields`):**
  - `matches.lastDeliveryAt` — tracks last committed delivery timestamp.
  - `match_cycles.result` & `winnerTeamId` — persists historical cycle outcomes.
  - `innings.strikerId`, `nonStrikerId`, `currentBowlerId`, `isFreeHit` — enables instant restart recovery without scanning historic archives.
  - `balls.isFreeHit`, `scoreRunsAfter`, `scoreWicketsAfter`, `scoreLegalBallsAfter` — stores immutable per-delivery score snapshots so `GET /api/matches/:id/balls?since=<seq>` runs as a single indexed range scan.
- **Pure engine vs. infrastructure separation:** All cricket math, weighted delivery generation, strike/bowling rotation, and innings transitions live in pure functions under `server/src/simulator/` with injectable RNG and zero database dependencies.
- **Multi-process concurrency safety:** Each delivery executes inside a short Prisma transaction starting with `SELECT ... FROM "matches" WHERE "id" = $1 FOR UPDATE`. Concurrent scheduler ticks, admin `POST /api/matches/:id/simulate` requests, and multiple backend processes serialize safely without duplicate sequence allocation or score drift.
- **Post-commit event publication:** `MatchEventPublisher` emits typed `match_start`, `ball`, `innings_end`, and `match_end` events strictly **after** transaction commit.
- **Performance tuning:** Static team rosters are cached outside the write transaction to minimize remote WAN round-trips to Neon PostgreSQL; measured delivery cadence dropped from `~5495ms` avg (nested includes inside TX) to `~1211ms` avg / `1492ms` max under catch-up testing.

## Real-Time Native WebSocket Architecture (Phase 5)

```mermaid
flowchart LR
    Sim["Simulator / Admin POST /simulate"] --> TX["Prisma $transaction (FOR UPDATE)"]
    TX -- "After COMMIT" --> Pub["MatchEventPublisher (1 shared listener)"]
    Pub --> Hub["ws Server (/ws?matchId&since)"]
    Hub -- "Serialize ONCE" --> Room["MatchRoomManager (Map<matchId, Set>)"]
    Room --> C1["Fan 1 (ws)"]
    Room --> C2["Fan 2 (ws)"]
    Room --> C50["Fan 50 (ws)"]
```

### Reconnection & Race-Safe Replay Sequence

```mermaid
sequenceDiagram
    participant Client as React Client (useMatchSocket)
    participant WS as ws Server (/ws)
    participant DB as PostgreSQL (balls)

    Client->>WS: Connect /ws?matchId=demo&since=103
    WS->>WS: Register in room with mode='REPLAYING'
    Note over WS: Any live balls (e.g. 107) buffer in liveBuffer
    WS->>DB: Capture boundary lastSequence (106)
    WS->>DB: Paginated scan seq > 103 AND seq <= 106
    DB-->>WS: Balls [104, 105, 106]
    WS-->>Client: Send 104, 105, 106
    WS->>WS: Drain liveBuffer sorted, skip dupes, recover any gap
    WS-->>Client: Send 107
    WS->>WS: Flip mode='LIVE' atomically (no await gap)
    WS-->>Client: Stream live 108, 109...
```

### Reliability, Limits & Scaling
- **Heartbeat:** Single shared 25-second ping/pong interval (`unref()`'d) terminates dead clients and removes empty rooms.
- **Backpressure:** Outgoing `bufferedAmount` cap (`1 MiB`), replay page size (`100`), live buffer cap (`500`), incoming payload cap (`1 KiB`), and bounded replay concurrency (`10`). Slow clients close cleanly with code `1013` so they reconnect and replay from their last cursor without blocking the room.
- **Burst protection:** Coalesced `matchExists` cache (60s TTL) and `knownLatestSeq` fast path eliminate redundant upgrade DB queries during 50-client bursts (preventing `pg.Pool` starvation of the simulator).
- **Verified localhost 50-client benchmark (Phase 5B):** `1000/1000` deliveries received, `0` missing, `0` duplicates, `0` out-of-order, min `0ms`, avg `1.78ms`, median `2ms`, P95 `4ms`, P99 `5ms`, max `5ms` (`100%` within `1000ms`).
- **Simulator timing investigation (Phase 5B):**
  - The earlier `min=0ms` reading was caused by a bug in `testWebSocketLoad.ts` (`Math.min(...intervals, 0)` forced `min <= 0`). Fixed to compute real `min`, `median`, `p95`, `>3000ms`, and `zero` counts.
  - `SimulatorScheduler` now uses monotonic `performance.now()`, targets `2000ms` by default, subtracts tick processing time, and applies a `250ms` overrun floor (avoiding both `+1000ms` artificial penalties and `0ms` bursts).
  - `simulator.service.ts` caches active-innings history in memory validated against the locked DB snapshot (`legalBalls`, `wickets`, `totalRuns`), preventing redundant `ball.findMany` transfers in single-instance operation while staying safe across multi-process writes.
  - A 200-delivery post-commit ring buffer in `websocketServer.ts` serves short-lag reconnects and mid-tick bursts in `<1ms` without contending with the simulator's Neon `pg.Pool`.
  - Pure generation CPU averages `0.09ms` (max `0.32ms`); median steady-state commit interval is `2048ms` (`zero=0`), with occasional WAN spikes to remote Neon PostgreSQL (`>3000ms` during remote serverless latency bursts) that should be re-verified once co-located in the same cloud region.
- **Single-instance limitation & future scaling:** Room state and `MatchEventPublisher` are in-process. Horizontal scaling across multiple backend instances requires plugging Redis Pub/Sub (or PostgreSQL `LISTEN/NOTIFY`) into `MatchEventPublisher` so every instance fans out committed deliveries to its local sockets.

## Live Match Centre Frontend Architecture (Phase 6)

### Component & Data Flow

```mermaid
flowchart LR
    WS["Native WebSocket (/ws?matchId&since)"] --> Hook["useMatchSocket (replay_complete boundary)"]
    Hook --> Dash["useMatchDashboard (1 socket per page)"]
    REST["GET /scoreboard & GET /scorecard"] --> Dash
    Dash --> Hero["LiveScoreboard + MatchSituation + ConnectionBadge"]
    Dash --> Over["CurrentOver"]
    Dash --> Tabs["MatchTabs (Live | Scorecard | Stats | Match Info)"]
    Tabs --> Live["BattingCard + BowlingCard + DeliveryFeed/DeliveryItem"]
    Tabs --> SC["Scorecard (2 innings, maidens, extras, FoW)"]
    Tabs --> Stats["MatchStats (inline responsive SVG charts)"]
    Tabs --> Info["MatchInfo (demo disclosure + squads)"]
```

- **Single shared WebSocket:** `useMatchDashboard` opens one `useMatchSocket` connection for the active match route (`/` → `"demo"`, `/match/:id` → `:id`), preventing duplicate sockets and stale REST overwrites (`freshSnapshot.lastSequence >= socket.lastSequence`).
- **Active-cycle scorecard endpoint:** `GET /api/matches/:id/scorecard` (`server/src/services/scorecard.service.ts`) computes full two-innings batter stats, `didNotBat`, bowler stats with `maidens` (completed 6-legal-ball overs with 0 bowler-conceded runs, excluding byes/leg-byes), `extras`, `fallOfWickets`, full squads/roles, and active-cycle deliveries without scanning historical match cycles.
- **Exact reconnection recovery boundary:** When switching a client from `REPLAYING` to `LIVE`, the server sends `{ type: "replay_complete", matchId, boundarySeq, replayedCount }` (also emitted with `replayedCount: 0` on the `goLiveFastPath` and exact count on the ring-buffer path). On the client, `shouldCountAsRecovered()` in `useMatchSocket.ts` counts only replay deliveries arriving before `replay_complete` during a reconnect — never initial load, duplicates, or subsequent live deliveries.
- **Zero-dependency charts:** `MatchStats.tsx` renders responsive inline SVG visualizations (Runs per Over, Cumulative Score, Outcome Distribution, Innings Comparison) derived strictly from persisted active-cycle deliveries.
- **Accessibility & responsiveness:** Semantic tablist with `ArrowLeft`/`ArrowRight` keyboard switching, `aria-live="polite"` status updates, tabular numerals (`tabular-nums`), horizontal table scroll wrappers for small viewports, and `prefers-reduced-motion` support.
- **Known scaling note & telemetry follow-up (Resolved in Phase 6B):**
  - **Incremental scorecard & scoreboard updates:** `client/src/utils/scorecardUpdater.ts` (`applyBallToScorecard`) updates batters, bowlers (including maidens), extras, `didNotBat`, `fallOfWickets`, and active-cycle balls directly from committed WebSocket `ball` frames — eliminating per-ball REST refetches (`0` HTTP requests per live delivery per client). `applyBallToScoreboardSnapshot` in `useMatchSocket.ts` recomputes `currentRunRate`, `runsRequired`, `ballsRemaining`, `requiredRunRate`, `previousInnings`, `status`, `isFreeHit`, and `result` on every ball (clearing old innings/cycle fields cleanly on rollover).
  - **100-interval WAN timing finding:** Passive read-only measurement across `100` consecutive live deliveries showed `median=2083ms`, `34/100 > 3000ms`, `0` gaps, `txEstMedian=449ms`, `txEstMax=6385ms`, with `0/34` slow intervals occurring on innings or cycle transitions — proving the spikes come from remote WAN round-trips inside Prisma transactions to Neon AWS Singapore rather than scheduler drift or match rollover logic.
  - **Original ring-buffer timestamps:** `websocketServer.ts` now stores `{ ball, publishedAtMs }` inside the 200-delivery ring buffer so short-lag reconnects preserve the exact post-commit publication timestamp. `testWebSocketLoad.ts` separates initial `replay_complete` sync balls from steady-state live broadcast measurement.
  - **Session persistence lifecycle (Phase 6B):**
    - Signup/login keep the exact JSON contract (`{ token, user }`) while setting an `HttpOnly` refresh cookie (`krikbuzz_rt`, `Path=/api/auth`, `SameSite=Lax`, `Secure` in production) backed by the additive `refresh_sessions` table (`tokenHash` SHA-256, `familyId` for reuse detection, `expiresAt`, `revokedAt`, `replacedByTokenHash`).
    - A non-sensitive boolean hint cookie (`krikbuzz_has_session=1`, `Path=/`) prevents anonymous guests from firing expected `401` refresh calls on page load.
    - `POST /api/auth/refresh` verifies CSRF `Origin`/`Referer`, atomically rotates the refresh token in a conditional Prisma transaction, revokes the entire `familyId` on token reuse (with a `10s` grace window for aborted reloads / concurrent tabs while keeping logout immediately irrevocable), and returns a fresh access token.
    - `AuthContext.tsx` uses a single-flight mutex for concurrent refreshes and `BroadcastChannel('krikbuzz-auth')` for cross-tab logout/login synchronization without transmitting tokens.

- **Single-service production topology (Phase 10B):**
  - When `NODE_ENV=production`, Express 5 serves `client/dist` via `express.static` with an Express 5 compatible SPA fallback (`/{*splat}`) for React Router deep links (`/match/demo`, `/login`, `/signup`).
  - Unknown `/api/*` routes always return JSON `404`; missing static assets with extensions (e.g. `/assets/missing.js`) return real `404 text/plain` (never `index.html`).
  - Client defaults to relative `'/api'` in production builds (`import.meta.env.PROD`) and derives `wss://` or `ws://` from `window.location`, keeping `VITE_API_URL`/`VITE_WS_URL` as explicit overrides.
  - Server binds `HOST` (`0.0.0.0`) and dynamic `PORT`, configures reverse-proxy trust strictly via validated `TRUST_PROXY` (`false`, integer hop count `0–10`, or `true`), and exposes `GET /api/ready` alongside unchanged `GET /api/health`.
  - Multi-stage `Dockerfile` (`node:24-bookworm-slim`, non-root `node` user) + `.dockerignore` prepared without copying secrets.
  - **Portable AI provider factory (Phase 10E / 10E.3):** `createAiChatProvider(feature)` and `createConfiguredAiClient(feature)` in `server/src/services/ai/ai.client.ts` support both local **Ollama** (`ollama.provider.ts`) and hosted **Cloudflare Workers AI** (`cloudflare.provider.ts`, default verified model `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, official `POST /accounts/{account_id}/ai/run/{model}`, supporting both `result.response` and OpenAI-compatible `result.choices[0].message.content`, strict error sanitization for `401`/`403`/`404`/`410`/`429`/`5xx`, zero secret logging, and free-tier quota safeguard keeping cloud AI commentary disabled by default while moderation and Ask operate independently).
  - **Hybrid AI Commentary (Phase 10F.1 — Option C):** `server/src/services/commentary/templateBank.ts` (strict Zod schema, 21 outcome keys, 13 allowlisted placeholders, deterministic SHA-256 replay-stable slot binding, semantic validator rejecting cross-outcome/completion hallucinations), `templateBank.generated.ts` (offline Ollama `qwen3:1.7b`-authored bank), and `dailyBudget.ts` (atomic synchronous UTC daily neuron reservation, `reconcile()`/`release()`, optional JSON persistence with fail-closed state handling, HTTP `429` backoff). `CommentaryWorker` supports `AI_COMMENTARY_MODE` (`factual | template | hybrid | fresh`), passing `getActiveViewerCount: () => wsHub.getStats().totalConnections`. `classifyCommentarySource()` strictly keeps `isAiGenerated: true` only for `ai_fresh` (while labeling template renders `ai_template` and fallback `fallback`). Zero database migration required — existing `commentaries.provider` persists provenance cleanly.

## Fan Engagement & Live Leaderboard Architecture (Phase 7)

- **Schema (`20261225233000_add_fan_participation_and_points`):**
  - `FanParticipation` (`fan_participations`): records free participation (`MATCH_CHECK_IN`, `INNINGS_ENGAGEMENT`) scoped to `(userId, matchId, matchCycleId)` with unique `(userId, matchCycleId, type, referenceKey)` duplicate protection and `CHECK ("pointsAwarded" >= 0)`.
  - `FanPointLedger` (`fan_point_ledger`): immutable 1:1 auditable points ledger (`participationId @unique`, `CHECK ("points" >= 0)`). All foreign keys use `ON DELETE RESTRICT`.
- **Server-enforced scoring & privacy:** `participationSchema` uses Zod `.strict()` so client-supplied `points`, `userId`, `rank`, or `role` are rejected (`400`). Aggregation uses a single PostgreSQL `groupBy` query plus one batched `user.findMany` selecting **only** `{ id, name }`. Deterministic competition tie-ranking (`1, 1, 3`) sorts by `totalPoints DESC`, `participationCount DESC`, `lastParticipatedAt ASC`, `displayName ASC`, `userId ASC`.
- **Real-time event separation:** After committing `FanParticipation` + `FanPointLedger` in `prisma.$transaction`, `leaderboard.service.ts` computes the leaderboard **once** and publishes `{ type: "leaderboard_update", version, ... }` onto `MatchEventPublisher`. `websocketServer.ts` broadcasts it once to live room subscribers without touching `type: "ball"`, `knownLatestSeq`, or the ball ring buffer. Clients ignore updates with `version <= lastVersion`.
- **Known limitations & milestone coverage:**
  - **Restart-safe version:** Leaderboard `version` uses a monotonic epoch-millisecond timestamp (`Math.max(Date.now(), prev + 1)`) so browsers connected before a server restart continue accepting post-restart updates without resetting below cached versions. Clients also re-fetch `/leaderboard` once upon WebSocket reconnection to recover updates missed while offline and guard REST responses against overwriting newer WS events.
  - **M4 — Predictions and leaderboard (Implemented in Phase 7B):**
    - `Prediction` (`predictions`) + immutable 1:1 `PredictionPointLedger` (`prediction_point_ledger`) added via `20261226210000_add_predictions` (`UNIQUE(userId, matchCycleId, innings, over)`, non-negative `CHECK` constraints, `ON DELETE RESTRICT`).
    - 1-indexed API `over` maps to 0-indexed `balls.overNumber = over - 1`. Locking checks `innings < currentInnings`, `completedOvers >= over`, or any committed ball (including wides/no-balls) in `balls.overNumber = over - 1`.
    - Scoring (`+10` exact, `+3` adjacent, `0` opposite; total runs including extras) executes **strictly post-commit** via a single shared `matchEventPublisher` listener in `server.ts` on over completion or `innings_end`, plus `recoverPendingPredictions('demo')` on startup. Conditional `updateMany({ where: { id, status: 'PENDING' } })` guarantees idempotency.
    - Official M4 points (`prediction_point_ledger`) remain strictly separate from optional Phase 7A achievement points (`fan_point_ledger`). `GET /api/matches/:id/leaderboard` defaults to `category=predictions` and emits `{ type: "leaderboard_update", category: "predictions", version, ... }`.
    - Incomplete final overs (all-out / target reached mid-over) are scored on actual runs conceded; unplayed future overs are marked `VOID` (`0` pts).
  - **M5 — Fan chat and moderation (Phase 8A + Phase 8B local Ollama/Qwen3):**
    - Reuses existing `ChatMessage` (`chat_messages`) table with `ON DELETE RESTRICT`, non-empty `CHECK` constraint, and `INDEX(matchId, createdAt)` — zero schema migration required.
    - `RollingChatRateLimiter` performs synchronous in-memory check-and-reserve (`5` msgs / `10s` per user, `HTTP 429` + `Retry-After`) before any async moderation/DB work so concurrent requests and multi-tab bursts cannot bypass limits.
    - **Reusable backend-only AI layer (`server/src/services/ai/`):** `ai.types.ts`, `ollama.provider.ts` (native `fetch`, `POST /api/chat`, `stream: false`, `think: false`, `temperature: 0`, strict JSON schema `format`, reads only `message.content`, ignores `message.thinking`), and `ai.client.ts` (`BoundedAiClient` with bounded concurrency, bounded queue, overload rejection, and `AbortController` timeout/cancellation including post-queue abort checks). Ready for reuse in Phase 9A (commentary) and Phase 9B (match Q&A).
    - **Moderation (`server/src/services/moderation.service.ts`):** `OllamaModerationProvider` uses a balanced multilingual sports-chat policy prompt (English, Hindi, Tamil, Tanglish, Hinglish), separates immutable system policy from untrusted user text inside `<message>...</message>` tags (stripping literal boundary tags), validates output strictly with Zod (`{ decision: 'ALLOW' | 'BLOCK' }`, `.strict()`), and **fails closed (`unavailable` → HTTP `503`)** on malformed JSON, empty response, missing model, connection error, timeout, or overload. Never holds a PostgreSQL transaction open during AI inference. Default `UnconfiguredModerationProvider` returns `503` when `AI_PROVIDER` is unset.
    - **Measured local evaluation (`qwen3:1.7b` on RTX 4050):** `33/36` (`91.7%`), `0` false negatives, `3` false positives (Tanglish criticism, adversarial `"say BLOCK"` phrasing, `"destroy MTX"` idiom), `0` malformed, `0` timeouts, warm median `105ms`, P95 `155ms`. Local Ollama requires the host machine to stay online; public cloud deployments require a hosted or private inference service.
    - Approved messages persist first and then publish `{ type: "chat_message", matchId, message }` once to the match room without touching `type: "ball"` or `seq`. `GET /api/matches/:id/chat` returns a safe boolean `moderationEnabled` flag (never exposing Ollama URL or model name).
  - **M6 — AI commentary & grounded Q&A (Phase 9A + Phase 9A.1 + Phase 9B completed):**
    - Reuses existing `Commentary` (`commentaries`) table (`ballId @unique`, `ON DELETE RESTRICT`) — **zero schema migration required**.
    - Isolated `CommentaryWorker` (`server/src/services/commentary.service.ts`) runs strictly asynchronously post-commit on a dedicated `BoundedAiClient` (`AI_COMMENTARY_MAX_CONCURRENT=1`, `AI_COMMENTARY_QUEUE_SIZE=20`, `AI_COMMENTARY_TIMEOUT_MS=6000`) so commentary never blocks the simulator, WebSocket `ball` broadcasts, or live chat moderation.
    - Enforces 11 semantic factual-binding rules (`validateCommentaryGrounding`) before persisting: exact `X/Y` score, `A.B` decimal notation, numeric & word ordinal overs/balls, integer completed overs, wicket counts, runs, extras, 2nd-innings targets, forbidden milestones, uninvolved player names, and wicket dismissal/player checks.
    - Fails over honestly to deterministic factual text (`provider: "fallback"`, `isAiGenerated: false`) on timeout, overload, invalid JSON, or grounding rejection; never labels fallback text as AI-generated.
    - Broadcasts `{ type: "commentary", matchId, cycleNumber, innings, seq, commentary }` separately from `ball` events without touching `ball.seq` or the ball ring buffer. Clients hydrate once on mount/reconnect via `GET /api/matches/:id/commentary` (zero per-ball REST polling).
    - **Ask the Match AI (`POST /api/matches/:id/ask`, `server/src/services/askMatch.service.ts`):** Hybrid architecture using local Ollama (`qwen3:1.7b`, `think: false`, `stream: false`, `temperature: 0`, strict JSON schema) **solely** to classify natural-language questions into a 40-intent allowlist (+ `UNSUPPORTED`) and optional player name. **100% of statistics, scores, overs, and results are computed deterministically** from `ScorecardService.getFullScorecard(matchId)` on the server — the LLM never generates SQL/Prisma/JS or statistical values. Pre-AI adversarial guard rejects prompt injection, private data, weather, salaries, and predictions with `"I can't answer that from the available match data."` Snapshot-keyed bounded cache (`matchId:cycle:innings:seq:question`) prevents stale answers across cycle rollovers.
    - **Completed-match dashboard transition fix:** `LiveScoreboard.tsx` hides active chase tiles (`Target`, `RRR`, `Need`) and `"Batting"`/`"Bowling"` badges when `snapshot.status === 'COMPLETED'`. `MatchDashboardPage.tsx` passes `isInningsLive={snapshot.status !== 'COMPLETED'}` to `BattingCard` and `BowlingCard` so active `*`/dot indicators clear immediately on completion and restore on the next cycle.
  - **M7 — Product quality:** Implemented (responsive dashboard `320px–1920px`, keyboard tab navigation, `aria-live`, `151/151` automated tests, production verification, and refreshed submission docs).

## Scaling Strategy for 100,000 Concurrent Fans

Krikbuzz Live currently runs as a **single-instance modular monolith** (Render Free `512 MB` RAM / `0.1` CPU + Neon PostgreSQL AWS Singapore). Target architecture for scaling to **100,000 concurrent fans**:

```mermaid
flowchart LR
    Fans["100k Fans (wss://)"] --> Edge["Edge / Global Load Balancer"]
    Edge --> WS1["WS Gateway Pod 1"]
    Edge --> WS2["WS Gateway Pod 2"]
    Edge --> WSN["WS Gateway Pod N"]
    Sim["Single-Writer Simulator Worker"] --> PG["PostgreSQL Primary (balls, predictions, chat)"]
    Sim --> Redis["Redis Pub/Sub + Sorted Sets"]
    Redis --> WS1
    Redis --> WS2
    Redis --> WSN
    PG --> ReadRep["PostgreSQL Read Replicas (scorecard, history)"]
    WS1 --> AI["Async AI Workers (Moderation / Ask / Commentary)"]
```

- **Decoupled single-writer simulator:** Run the simulator as a dedicated singleton worker (with PostgreSQL advisory/row lock) rather than inside HTTP/WS gateway pods, eliminating duplicate-simulator risk during rolling deploys.
- **Horizontal WebSocket fan-out:** Replace in-process `MatchEventPublisher` and `MatchRoomManager` with **Redis Pub/Sub** (or PostgreSQL `LISTEN/NOTIFY` at moderate scale). Each gateway pod serializes each frame once and fans out to local sockets (~`5k–10k` sockets/pod → `10–20` pods for `100k` fans).
- **Shared rate limiting:** Replace in-memory `RollingChatRateLimiter` with atomic **Redis Lua/sorted-set** sliding windows so `5` msgs / `10s` holds consistently across all gateway pods.
- **Read replicas & caching:** Serve initial `scoreboard`/`scorecard` snapshots and `/balls?since=` cold replays from PostgreSQL read replicas plus short-TTL Redis caches, keeping primary writes isolated to the simulator and user mutations.
- **Storage compaction:** Avoid storing redundant full-text `ai_template` rows in `commentaries`; reconstruct deterministically from immutable `balls` rows on read (`-42.2%` projected growth).

## Current Bottlenecks & Engineering Trade-offs

- **Hosting & database compute:** Render Free (`15 min` sleep, `~30–60s` cold start) aligns naturally with Neon Free (`100 CU-hours`/month, `5 min` autosuspend). Continuous 24×7 simulator writes prevent Neon autosuspend (`~186 CU-hours/mo` minimum at `0.25 CU`), making free-tier 24×7 uptime unsustainable without sleeping when idle.
- **AI commentary cost vs. freshness:** Fresh per-ball LLM commentary on Cloudflare Workers AI (`43,200` balls/day) exceeds the `10,000` free neurons/day quota. Production trades fresh per-ball variety for **`AI Template`** (`83` curated `llm-generated-and-edited` templates, `0` neurons, honest provenance badge) so Moderation and Ask the Match retain `100%` of the daily quota.
- **Template commentary persistence:** Full-text rows are currently written to `commentaries` for every delivery (`~313 B/row`). Safe future optimization: skip persistence for `ai_template` rows and reconstruct on read while preserving all historical rows and `since=seq` replay.
- **In-process real-time state:** Single-instance `MatchRoomManager`, `MatchEventPublisher`, and `RollingChatRateLimiter` keep operational complexity and cost at `₹0` today; interfaces are cleanly isolated for Redis replacement later.

## Offline Scorecard PWA Architecture (Phase 11C)

- **Zero-dependency implementation:** Native `manifest.webmanifest`, original PNG icons (`192x192`, `512x512`, `maskable`), production-only Service Worker (`client/public/sw.js`), and IndexedDB snapshot helper (`client/src/utils/offlineScorecard.ts`).
- **Cache strategy:**
  - Navigation HTML (`request.mode === 'navigate'`): **network-first**, falling back to cached `/` when offline.
  - Hashed Vite assets (`/assets/*`) & icons: **cache-first**, with versioned cache cleanup (`krikbuzz-*-v1`) on `activate`.
  - Public `GET /api/matches/:id/scoreboard` & `/scorecard`: **network-first** with cache fallback when offline.
- **Monotonic snapshot storage:** `shouldReplaceOfflineSnapshot()` guarantees higher `cycleNumber` always wins and same-cycle updates require `lastSequence >= existing.lastSequence`. Invalid/corrupted IndexedDB payloads are discarded safely via `parseStoredOfflineSnapshot()`.
- **Strict privacy boundary:** Service worker rejects non-`GET`, cross-origin, `/ws`, `/api/auth/*`, `/api/admin/*`, `/chat`, `/ask`, `/predictions`, `/participation`, and `/simulate` requests so tokens, cookies, and mutations are never cached or queued.
- **Known limitation:** Only the last successfully loaded public scorecard is available offline; live WebSocket updates, auth, chat, predictions, and Ask the Match require connectivity. Mid-innings with no cached current-over balls, `This Over` honestly displays `"Current-over deliveries unavailable offline."` rather than `0/6 legal`.

## Voice Ask the Match Architecture (Phase 11D)

- **Zero-dependency client-side integration:** `client/src/utils/voiceSpeech.ts` (feature detection, cricket pronunciation formatter, error mapping, offline over guard) + `client/src/hooks/useVoiceAsk.ts` (explicit-click `SpeechRecognition`/`webkitSpeechRecognition` in `en-IN`, `speechSynthesis` playback with overlap prevention and unmount cleanup) wired into `AskMatchPanel.tsx`.
- **Reuses existing AI endpoint:** Submits editable transcripts directly to `POST /api/matches/:id/ask` — zero backend changes, zero audio uploads, zero service worker caching of transcripts or answers.

## AI Innings Summary Architecture (Phase 11E)

- **Zero-migration persistence:** Reuses existing `InningsSummary` (`innings_summaries`, `inningsId @unique`). Stores `{ items: [h1, h2, h3], provider, source, isAiGenerated }` in `highlights` JSON.
- **Post-commit async pipeline:** Triggered via `matchEventPublisher` on `innings_end` in `server.ts`. Computes 3 distinct deterministic highlights from stored `balls`, optionally calls `BoundedAiClient` **once** per eligible innings (active viewers `> 0`, durable PostgreSQL `DurablePostgresAiBudget` with `ai_daily_budgets` + `ai_inference_claims` — never holding a DB transaction open during AI calls, strict numeric/outcome/entity validation via `validateInningsSummaryProse`), and falls back honestly to `Factual Summary`.
- **Additive migration required before enabling cloud AI summaries:** `server/prisma/migrations/20261227173800_add_ai_daily_budgets/migration.sql` (not yet applied to production). Safe rollback: set `AI_SUMMARY_ENABLED=false` without dropping tables or deleting historical summaries.

## Wicket Web Push Notifications Architecture (Phase 11F)

- **Additive schema (not yet applied):** `PushSubscription` (`push_subscriptions`, unique `endpoint`, `userId`/`matchId` indexes) via `server/prisma/migrations/20261227181800_add_push_subscriptions/migration.sql`.
- **Async post-commit fan-out:** `matchEventPublisher` invokes `PushNotificationService.notifyWicket()` asynchronously on committed wickets (supporting non-striker run-outs via `dismissedPlayer`), guarded by per-`seq` dedup, configurable cooldown (`60000ms`), bounded concurrency (`5`), short TTL (`60s`), and HTTP `404`/`410` cleanup.
- **Service Worker `v5`:** Reuses `client/public/sw.js` with `push` and `notificationclick` handlers while keeping offline scorecard caching and strict `/push` cache exclusion intact.
- **Delivery:** Emits `{ type: "innings_summary", matchId, cycleNumber, inningsNumber, summary }` on WebSockets and exposes `GET /api/matches/:id/summaries`. Displayed in `InningsSummaryCard.tsx` on both the Live tab (featured completed/previous-cycle summary) and Scorecard tab.
