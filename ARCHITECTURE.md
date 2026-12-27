# Architecture — Krikbuzz Live

This document describes the **deployed production architecture** of Krikbuzz Live (single-service Node.js host on Render Free + Neon PostgreSQL + Cloudflare Workers AI), including data integrity, real-time fan-out, AI grounding, Web Push, offline PWA support, and the **proposed future scaling plan** for 100,000 concurrent fans.

- **Latest Validation:** `22/22` test files, `188/188` tests passing · `typecheck`, `lint`, and `build` passed · `7/7` production Prisma migrations applied
- **Production URL:** https://krikbuzz-live-700g.onrender.com

---

## 1. Current Single-Instance Production Deployment

Express 5 serves the compiled React SPA (`client/dist`), REST APIs (`/api/*`), and native WebSocket server (`/ws`) from a single Render Free container in Singapore, co-located with Neon PostgreSQL (AWS Singapore).

```mermaid
flowchart LR
    subgraph Clients["Clients (Desktop & Mobile PWA)"]
        Browser["React SPA + Service Worker (v5)"]
        PushAPI["Browser Push Service (FCM / Apple / Mozilla)"]
    end

    subgraph Render["Render Free — Single Service (Node.js 24)"]
        Express["Express 5 (client/dist + /api/*)"]
        WS["Native WebSocket Hub (/ws)"]
        Sim["SimulatorScheduler (2000ms)"]
        Pub["MatchEventPublisher (in-process)"]
        AIWorker["AI Workers (Moderation / Ask / Commentary / Summary)"]
        PushWorker["PushNotificationService (VAPID)"]
    end

    subgraph Data["Neon PostgreSQL (AWS Singapore)"]
        PG[("PostgreSQL (7 migrations)")]
    end

    subgraph CloudAI["Cloudflare Workers AI"]
        Llama["@cf/meta/llama-3.3-70b-instruct-fp8-fast"]
    end

    Browser -- "HTTPS REST (/api/*)" --> Express
    Browser -- "WSS (/ws?matchId&since)" --> WS
    Express --> PG
    Sim --> PG
    Sim -- "After COMMIT" --> Pub
    Pub --> WS
    Pub --> AIWorker
    Pub --> PushWorker
    AIWorker --> Llama
    AIWorker --> PG
    PushWorker --> PushAPI
    PushAPI --> Browser
```

---

## 2. Simulator Transaction & Post-Commit Event Flow

Every delivery commits atomically inside a short PostgreSQL transaction using `SELECT ... FOR UPDATE` on the `matches` row. External network work (WebSockets, AI commentary, innings summaries, prediction scoring, Web Push) executes **strictly after transaction commit**.

```mermaid
sequenceDiagram
    participant Sim as Simulator / Admin POST /simulate
    participant DB as PostgreSQL (Prisma $transaction)
    participant Pub as MatchEventPublisher
    participant WS as WebSocket Hub
    participant Pred as PredictionScorer
    participant AI as Commentary & Summary Workers
    participant Push as PushNotificationService

    Sim->>DB: BEGIN + SELECT matches FOR UPDATE
    DB-->>Sim: Locked match state (seq, innings, cycle)
    Sim->>DB: Increment seq, insert Ball, update Innings (or rollover MatchCycle)
    DB-->>Sim: COMMIT
    Sim->>Pub: Emit committed event (ball / innings_end / match_end)
    Pub->>WS: Serialize ONCE & broadcast ball frame (with publishedAtMs)
    Pub->>Pred: Score completed over / finalize innings (idempotent updateMany)
    Pub->>AI: Async post-commit commentary & innings summary (never blocks feed)
    Pub->>Push: Async wicket notification fan-out (bounded concurrency)
```

- **Sequence monotonicity:** `Match.lastSequence` never resets across match-cycle rollovers. Historical stats are isolated per `MatchCycle` under public `id = "demo"`.
- **Overs arithmetic:** Stored strictly as integer `Innings.legalBalls` and formatted via `formatOversFromLegalBalls(legalBalls)`. Wides and no-balls do not increment `legalBalls`.
- **Restart recovery:** `innings` stores `strikerId`, `nonStrikerId`, `currentBowlerId`, and `isFreeHit` for instant recovery after restarts without scanning historical archives.

---

## 3. Database Schema (7 Applied Migrations)

| Migration | Purpose |
| --- | --- |
| `20261224000000_init_cricket_schema` | Core 10 models (`users`, `teams`, `players`, `matches`, `match_cycles`, `innings`, `balls`, `commentaries`, `chat_messages`, `innings_summaries`), enums, `CHECK` constraints, cross-table ball→innings→match trigger. |
| `20261224160000_add_simulator_state_fields` | `matches.lastDeliveryAt`, `match_cycles.result`/`winnerTeamId`, active crease/bowler/free-hit state, and immutable `balls` score snapshots. |
| `20261225150000_add_refresh_sessions` | `refresh_sessions` table for `HttpOnly` refresh-token rotation, family reuse detection, and revocation. |
| `20261225233000_add_fan_participation_and_points` | Optional `fan_participations` and immutable `fan_point_ledger` (`CHECK >= 0`). |
| `20261226210000_add_predictions` | Official M4 `predictions` and `prediction_point_ledger` (`UNIQUE(userId, matchCycleId, innings, over)`). |
| `20261227173800_add_ai_daily_budgets` | Durable PostgreSQL `ai_daily_budgets` and `ai_inference_claims` for atomic daily summary budgeting and at-most-once inference. |
| `20261227181800_add_push_subscriptions` | `push_subscriptions` with unique `endpoint`, `userId`/`matchId` indexes, and atomic conditional ownership upsert. |

All historical foreign keys use `ON DELETE RESTRICT`.

---

## 4. WebSocket Fan-Out & Race-Safe Reconnect Replay

```mermaid
sequenceDiagram
    participant Client as React Client (useMatchSocket)
    participant WS as ws Server (/ws)
    participant Ring as 200-Ball Ring Buffer
    participant DB as PostgreSQL (balls)

    Client->>WS: Connect /ws?matchId=demo&since=103
    WS->>WS: Register in room (mode = REPLAYING)
    Note over WS: Live balls (e.g. 107) queue in liveBuffer
    alt Within 200-ball ring buffer
        WS->>Ring: Read contiguous seq 104..106 with original publishedAtMs
        Ring-->>WS: [104, 105, 106]
    else Older gap
        WS->>DB: Indexed scan WHERE matchId=$1 AND seq > 103 AND seq <= boundary
        DB-->>WS: Paginated balls [104, 105, 106]
    end
    WS-->>Client: Send missed balls [104, 105, 106]
    WS->>WS: Drain liveBuffer sorted, skip dupes, emit replay_complete
    WS-->>Client: Stream live 107, 108...
```

- **Shared heartbeat & backpressure:** Single 25-second ping/pong interval, `1 MiB` `bufferedAmount` cap, `100` replay page size, `500` live buffer cap, and slow-client close code `1013`.
- **Calibrated latency verification (`GET /api/time`):** Uses DB-independent `Date.now()` (`Cache-Control: no-store`) paired with `benchmarkWsLatency.ts` (`latencyCalibration.ts`) to intersect `[serverTimeMs - clientReceiveMs - 1, serverTimeMs - clientSendMs + 1]` without assuming symmetric RTT. Latest production run (`50` clients × `30` balls): `1500/1500` received, `0` missing/duplicates/out-of-order, `5/5` replay PASS, offset uncertainty `109.09 ms`, p50 `80.6 ms` (upper `135.1 ms`), max `398.3 ms` (upper `452.9 ms`), **`0` exceeding `1000 ms`**.

---

## 5. AI Grounding & Fallback Processing

```mermaid
flowchart TD
    subgraph Moderation["Fan Chat Moderation (M5)"]
        MIn["POST /api/matches/:id/chat"] --> MRate["RollingChatRateLimiter (5 / 10s)"]
        MRate --> MLLM["Cloudflare Llama 3.3 70B (<message> wrapped)"]
        MLLM -- "ALLOW" --> MSave["Persist + WS chat_message"]
        MLLM -- "BLOCK" --> M422["HTTP 422 (never stored/broadcast)"]
        MLLM -- "Timeout / Error" --> M503["Fail closed: HTTP 503"]
    end

    subgraph Ask["Ask the Match (M6)"]
        AIn["POST /api/matches/:id/ask"] --> AGuard["Pre-AI adversarial/scope guard"]
        AGuard --> ALLM["Intent classifier (strict JSON allowlist)"]
        ALLM -- "Supported intent" --> ACalc["Deterministic ScorecardService math"]
        ALLM -- "UNSUPPORTED" --> ARefuse["Explicit refusal"]
        ACalc --> AOut["Grounded { answer }"]
    end

    subgraph Commentary["Ball-by-Ball Commentary (M6)"]
        CBall["Committed Ball Event"] --> CMode{"AI_COMMENTARY_MODE"}
        CMode -- "template (prod)" --> CTpl["83 curated llm-generated-and-edited templates (AI Template)"]
        CMode -- "fresh (local Ollama)" --> CLLM["qwen3:1.7b + semantic validator"]
        CLLM -- "Valid" --> CAI["AI badge"]
        CLLM -- "Rejected / Timeout" --> CFall["Factual fallback"]
    end

    subgraph Summary["Innings Summary (G2)"]
        SEnd["innings_end Event"] --> SCalc["Deterministic 3 highlights from stored balls"]
        SCalc --> SBudget["DurablePostgresAiBudget (atomic TX)"]
        SBudget -- "Approved" --> SLLM["Cloudflare Llama 3.3 70B + prose validation"]
        SBudget -- "Denied / Disabled / 0 viewers" --> SFall["Factual Summary fallback"]
        SLLM -- "Valid" --> SOut["AI Summary + 3 highlights"]
        SLLM -- "Invalid / Error" --> SFall
    end
```

- **Zero DB transactions during AI calls:** External HTTP requests never hold PostgreSQL locks open.
- **Honest provenance:** `isAiGenerated: true` is reserved strictly for validated fresh LLM inference (`AI` / `AI Summary`). Curated offline templates carry `source: "ai_template"` (`isAiGenerated: false`); deterministic fallbacks carry `source: "fallback"`.
- **Voice Ask the Match:** Client-only browser Web Speech API (`SpeechRecognition` in `en-IN`, optional `speechSynthesis`) submits editable transcripts directly to `POST /api/matches/:id/ask` with zero backend audio uploads.

---

## 6. Multi-Device Wicket Web Push Delivery

```mermaid
flowchart LR
    Wicket["Committed Wicket Ball"] --> Dedup["Per-seq dedup + 60s cooldown"]
    Dedup --> List["Load push_subscriptions by matchId (actual batting team resolved once)"]
    List --> Queue["Bounded async fan-out (concurrency 5, TTL 60s)"]
    Queue --> WebPush["web-push (VAPID JWT)"]
    WebPush --> Vendor["FCM / Apple / Mozilla Push Service"]
    Vendor --> SW["Service Worker v5 (push + notificationclick)"]
    WebPush -- "HTTP 404 / 410" --> Clean["Delete expired subscription"]
```

- **Independent device status:** `WicketAlertButton.tsx` checks `serviceWorker.ready` → `pushManager.getSubscription()` first and verifies the current endpoint via `POST /api/matches/:id/push/status` (JSON body, never query strings/logs).
- **Security:** Trusted HTTPS host allowlist (SSRF defense), atomic conditional upsert preventing cross-user takeover (`HTTP 403`), rate limiting, and sanitized `[push]` summary logs.

---

## 7. Offline Scorecard PWA Architecture

```mermaid
flowchart LR
    App["React MatchDashboardPage"] --> Fetch["Fetch /scoreboard & /scorecard"]
    Fetch -- "Online" --> SW["Service Worker v5"]
    SW -- "Network-first" --> API["Express API"]
    API --> SW --> IDB["IndexedDB (monotonic cycleNumber, lastSequence)"]
    SW -- "Offline fallback" --> Cache["Cache API (X-Krikbuzz-Offline: 1)"]
    Cache --> Banner["Amber 'Offline snapshot' banner + timestamp"]
    IDB --> Banner
```

- **Strict cache exclusions:** `sw.js` (`v5`) never caches non-`GET`, cross-origin, `/ws`, `/api/time`, `/api/auth/*`, `/api/admin/*`, `/chat`, `/ask`, `/predictions`, `/participation`, `/simulate`, or `/push`.
- **Update safety:** `/sw.js` is served with `Cache-Control: no-cache` and registered with `updateViaCache: 'none'`.

---

## 8. Authentication & Authorization

- **Passwords:** Argon2id (`memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`), dummy-hash verification for unknown emails.
- **Tokens & sessions:** HS256 JWT access tokens (`1h`, in memory on client) + `HttpOnly` rotating refresh cookies (`refresh_sessions`, SHA-256 hash, reuse-detection `familyId` with `10s` grace window for concurrent reloads, CSRF `Origin`/`Referer` check) + `BroadcastChannel('krikbuzz-auth')` cross-tab sync.
- **RBAC:** Public signup always assigns `FAN`. `requireAuth` checks live DB user/role on every protected call; `requireRole('admin')` protects `GET /api/admin/status` and `POST /api/matches/:id/simulate`.

---

## 9. Proposed Future Scaling Architecture (100,000 Concurrent Fans — Not Yet Implemented)

> **Future Work:** The diagram below represents the **proposed** horizontal scaling target. Current production runs as a single Node.js instance without Redis.

```mermaid
flowchart LR
    Fans["100k Concurrent Fans (wss://)"] --> LB["Edge / Global Load Balancer"]
    LB --> GW1["WS Gateway Pod 1"]
    LB --> GW2["WS Gateway Pod 2"]
    LB --> GWN["WS Gateway Pod N"]
    Sim["Dedicated Single-Writer Simulator"] --> PG["PostgreSQL Primary"]
    Sim --> Redis["Redis Pub/Sub + Sorted Sets"]
    Redis --> GW1
    Redis --> GW2
    Redis --> GWN
    PG --> ReadRep["PostgreSQL Read Replicas"]
    GW1 --> AI["Async AI Workers"]
```

- **Decoupled simulator worker:** Separates the single-writer loop from HTTP/WS gateway pods during rolling deployments.
- **Redis Pub/Sub & sliding windows:** Replaces in-process `MatchEventPublisher`, `MatchRoomManager`, and `RollingChatRateLimiter` so fan-out and the `5` msgs / `10s` limit hold globally across all pods.
- **Read replicas & storage compaction:** Offloads initial scorecards and cold replays to read replicas and avoids persisting redundant full-text `ai_template` rows in `commentaries` (reconstructing deterministically from immutable `balls` rows).
