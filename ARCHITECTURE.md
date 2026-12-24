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
