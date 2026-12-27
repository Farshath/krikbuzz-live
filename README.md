# Krikbuzz Live

A real-time, full-stack cricket match centre built for the **AccioJob India AI Open — Round 2** using React, TypeScript, Express 5, PostgreSQL (Prisma 7 on Neon), native WebSockets (`ws`), Web Push (VAPID), Offline PWA APIs, and grounded AI powered by Cloudflare Workers AI (production) and local Ollama (`qwen3:1.7b`, local development).

- **Live Demo:** https://krikbuzz-live-700g.onrender.com
- **GitHub Repository:** https://github.com/Farshath/krikbuzz-live
- **Deployment:** Render Free (single-service Node.js host, Singapore) + Neon PostgreSQL (AWS Singapore)
- **Demo Match ID:** `demo` (`Chennai Strikers` vs. `Mumbai Titans`, T20, looping continuously)
- **Validation Status:** `22/22` test files, `188/188` tests passing · `typecheck`, `lint`, and `build` passed · `7/7` production Prisma migrations applied

> **Hosting Note:** Render Free spins down after `15` minutes without inbound HTTP or WebSocket traffic. The first visit after idle sleep may take `~30–60` seconds to wake.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React, Vite, TypeScript, Tailwind CSS v4, React Router, Axios, Lucide React, Web Speech API |
| **Backend** | Node.js 24, Express 5, TypeScript, native WebSockets (`ws`), Zod, Helmet, CORS, `express-rate-limit`, `web-push` |
| **Database** | PostgreSQL (Neon serverless, AWS Singapore), Prisma 7.10.1 (`@prisma/adapter-pg`, `pg`) |
| **Security & Auth** | Argon2id password hashing, HS256 JWT access tokens, `HttpOnly` rotating refresh cookies (`refresh_sessions`), server-enforced `FAN` / `ADMIN` RBAC |
| **AI & Grounding** | Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) in production; local Ollama (`qwen3:1.7b`) for local development and fresh per-ball commentary |
| **Offline & Push** | Production Service Worker (`sw.js` `v5`), Web App Manifest, IndexedDB snapshot storage, VAPID Web Push |
| **Testing & Tooling** | Vitest, Supertest, ESLint, Prettier, npm workspaces |

---

## Feature Overview

- **Live Match Centre:** Real-time scoreboard, batter/bowler cards, Fall of Wickets, inline SVG match charts, ball-by-ball feed, and active-cycle scorecard updated via WebSockets with zero per-ball REST polling.
- **Authentication & Role Enforcement (M1):** Signup, login, rotating `HttpOnly` refresh cookies, cross-tab logout sync, and server-enforced `fan`/`admin` RBAC.
- **Continuous Transactional Simulator (M2):** Looping T20 match (`id="demo"`) persisted inside PostgreSQL `FOR UPDATE` row-locked transactions with monotonic `seq`, integer `legalBalls`, automatic match-cycle rollover, and restart recovery.
- **Low-Latency WebSocket Delivery & Replay (M3):** Shared once-per-ball serialization, 200-delivery ring buffer, race-safe `replay_complete` boundary, and ordered missed-ball recovery on reconnect.
- **Over Predictions & Live Leaderboard (M4):** Free prediction game (`0-5`, `6-10`, `11+`) with DB-level uniqueness per `(userId, matchCycleId, innings, over)`, locked when an over starts, scored post-commit (`+10` exact, `+3` adjacent, `0` other), and separated from optional achievement points (`?category=achievements`).
- **Moderated Real-Time Fan Chat (M5):** Per-match chat with atomic rolling rate limit (`5` msgs / `10s`, HTTP `429`), Cloudflare Workers AI moderation blocking abusive messages (`HTTP 422`, never stored or broadcast), and fail-closed `HTTP 503` on provider failure.
- **Grounded AI Features (M6 & G2):**
  - **Ask the Match:** Hybrid LLM intent classification + deterministic database fact computation + explicit refusal for unsupported/adversarial questions.
  - **AI Innings Summary:** Automatic post-commit summary with three deterministic statistical highlights and durable PostgreSQL daily budget accounting (`ai_daily_budgets`, `ai_inference_claims`).
  - **Ball-by-Ball Commentary:** Non-blocking post-commit commentary with semantic grounding validation and transparent provenance badges (`AI`, `AI Template`, `Factual`).
- **Additional Verified Production Features:**
  - **Multi-Device Wicket Web Push:** Independent laptop/mobile subscriptions (`POST /api/matches/:id/push/status`), desktop, Android, and lock-screen delivery verified, SSRF allowlisting, atomic ownership protection (`HTTP 403`), and automatic `404`/`410` cleanup.
  - **Offline Scorecard PWA:** Installable app shell, `sw.js` (`v5`), IndexedDB snapshot persistence with monotonic sequence checks, amber `Offline snapshot` banner with last-updated timestamp, and strict cache exclusion for auth/admin/chat/ask/push/time routes.
  - **Voice Ask the Match:** Browser-native speech recognition (`en-IN` default, explicit click only) and optional spoken answers (`speechSynthesis`) with cricket score pronunciation formatting.
  - **Server-Time Calibration Endpoint:** DB-independent `GET /api/time` (`Cache-Control: no-store`) for defensible clock-offset-bounded latency benchmarking.

---

## Verified Production WebSocket Performance

Measured directly against the deployed production service using bracketed `/api/time` clock calibration without assuming symmetric network latency:

| Metric | Measured Value |
| --- | --- |
| Production target | `https://krikbuzz-live-700g.onrender.com` |
| Match ID | `demo` |
| Simultaneous clients | `50` |
| Consecutive live deliveries | `30` |
| Expected / received messages | `1500` / `1500` |
| Missing / duplicate / out-of-order messages | `0` / `0` / `0` |
| Missing `publishedAtMs` | `0` |
| Reconnect replay (`5` clients) | `5/5 PASS` |
| Clock calibration samples (accepted / rejected) | `20` / `0` |
| Offset bounds (server − client) | `291.11–400.20 ms` (uncertainty width `109.09 ms`) |
| Observed drift / minimum RTT | `12.87 ms` / `109.38 ms` |
| Estimated delivery latency | min `69.2 ms` · p50 `80.6 ms` · p95 `148.4 ms` · p99 `279.4 ms` · max `398.3 ms` |
| Conservative upper latency bounds | min `123.8 ms` · p50 `135.1 ms` · p95 `202.9 ms` · p99 `334.0 ms` · max `452.9 ms` |
| Messages exceeding `1000 ms` upper bound | `0` |
| Simulator intervals | min `1852 ms` · p50 `2000 ms` · p95 `2013 ms` · max `2143 ms` |
| Health & readiness (before / after) | `PASS` / `PASS` |
| Benchmark verdict | **`PASS`** |

Reproducible command:

```bash
npm run bench:ws-latency --workspace=server -- --base-url=https://krikbuzz-live-700g.onrender.com
```

> **Measurement Scope & Assumptions:** Latency is measured from server publication (`publishedAtMs`, generated via `Date.now()` after transaction commit) to client receipt. It excludes unmeasured pre-publication DB/engine processing time and browser DOM rendering. Clock bounds are derived by intersecting `[serverTimeMs - clientReceiveMs - 1, serverTimeMs - clientSendMs + 1]` across `20` `/api/time` probes using a monotonic client clock anchored to epoch milliseconds. These results reflect the observed run under prevailing network conditions and do not guarantee identical latency under all external network or cold-start conditions.

---

## Evaluator Quick-Start Guide

1. **Open the live app:** Visit https://krikbuzz-live-700g.onrender.com. Allow `~30–60` seconds if the free hosting instance is waking from sleep.
2. **Observe live updates:** The dashboard opens directly on match `demo`. Scores, wickets, overs, run rates, charts, and commentary update over WebSockets without manual refresh or per-ball REST polling.
3. **Create a fan account:** Go to `/signup` and register (public signup always assigns role `fan`). Sessions persist across reloads and synchronize logout across tabs.
4. **Test over predictions (M4):** Open the **Leaderboard** tab, pick an open over bucket (`0-5`, `6-10`, or `11+`), and confirm lock/scoring updates (`+10` exact / `+3` adjacent / `0` other).
5. **Test fan chat & AI moderation (M5):** Send a respectful message (accepted and broadcast), send an abusive message (blocked with HTTP `422`), or send 6 messages within 10 seconds (rate-limited with HTTP `429` and `Retry-After`).
6. **Test Ask the Match & Voice (M6):** Ask `"Who is the top scorer?"` or `"What happened on the last ball?"`. Try an unsupported question (e.g., weather or player salary) to verify refusal. On Chrome/Edge, click the microphone icon to dictate a question and the speaker icon to hear the grounded answer.
7. **Test innings summaries (G2):** Check completed innings summaries with three deterministic highlights on the **Live** and **Scorecard** tabs.
8. **Test offline scorecard PWA:** Visit online once so the scorecard loads and `sw.js` activates → toggle **Offline** in DevTools Network → reload to verify the saved scorecard and amber **Offline snapshot** banner → restore connectivity to resume live updates.
9. **Test wicket Web Push:** Sign in and tap the wicket alert bell on desktop or installed mobile PWA to subscribe that device independently.
10. **Local admin account provisioning (optional):** There is no public admin signup endpoint or hardcoded admin password. Locally, run:
    ```bash
    npm run auth:create-admin
    ```

---

## AI Implementation & Honest Disclosures

Krikbuzz Live uses a backend-only, provider-agnostic AI layer (`server/src/services/ai/`) supporting **Cloudflare Workers AI** (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) in production and **local Ollama** (`qwen3:1.7b`) in development.

- **Fan Chat Moderation (M5):** Production uses Cloudflare Workers AI with strict Zod JSON validation (`ALLOW` / `BLOCK`), prompt-injection delimiter wrapping, bounded concurrency, and fail-closed `HTTP 503` on errors or timeouts.
- **Ask the Match Q&A (M6):** Production uses Cloudflare Workers AI solely to classify natural-language intent into an allowlisted set of cricket intents (plus `UNSUPPORTED`). **100% of statistics are computed deterministically on the server** from PostgreSQL/scorecard data.
- **Innings Summaries (G2):** Eligible innings use Cloudflare Workers AI backed by durable PostgreSQL daily budget accounting (`ai_daily_budgets` + `ai_inference_claims`) to generate concise prose around **three deterministic statistical highlights**. Invalid, over-budget, zero-viewer, or failed calls fall back honestly to `Factual Summary`.
- **Ball-by-Ball Commentary (M6):**
  - **Production (Cloudflare free tier):** Uses `AI_COMMENTARY_MODE=template` (`83` curated, **`llm-generated-and-edited`** templates across `21` outcome categories, version `v2.0.0`, `0` ongoing cloud neurons). Originally drafted offline via local Ollama `qwen3:1.7b` (`127` candidates reviewed individually; defective lines rejected and remaining lines editorially polished). Displayed honestly with the **`AI Template`** badge (`isAiGenerated: false`).
  - **Local development (Ollama):** Supports fresh per-ball LLM commentary (`AI_COMMENTARY_MODE=fresh`, **`AI`** badge, `isAiGenerated: true`).
  - **Free-tier quota trade-off:** Cloudflare Workers AI provides `10,000` free neurons/day. Continuous 24×7 fresh commentary (`43,200` balls/day at `2000ms`) would require `~741k–946k` neurons/day on Llama 3.3 70B. Template mode preserves `100%` of the daily quota for real-time moderation, Ask the Match, and budgeted innings summaries.
- **Transparent UI Provenance Labels:** `AI` (fresh per-ball LLM), `AI Template` (curated offline LLM-drafted & edited template bound to DB facts), `AI Summary` (budgeted cloud summary), and `Factual` / `Factual Summary` (deterministic fallback).

---

## Mandatory Requirements Summary

| Requirement | Status | Summary |
| --- | --- | --- |
| **M1 — Authentication & Roles** | Implemented | Signup/login/refresh/logout/me, Argon2id, HS256 JWT, `HttpOnly` refresh cookies, server-enforced `fan`/`admin` RBAC, admin-only `POST /api/matches/:id/simulate`. |
| **M2 — Live Feed & Data Model** | Implemented | Looping simulated T20 match (`demo`), `FOR UPDATE` transactional persistence, monotonic `seq`, integer `legalBalls`, rollover, and restart recovery. |
| **M3 — Real-Time Delivery** | Implemented & Verified | Native `ws` hub, ordered reconnect replay, `replay_complete` boundary, and verified 50-client production benchmark (`PASS`, max upper bound `452.9 ms`). |
| **M4 — Predictions & Leaderboard** | Implemented | Free over-run predictions (`0-5`, `6-10`, `11+`), locked when over begins, scored post-commit (`+10`/`+3`/`0`), live leaderboard (`GET /api/matches/:id/leaderboard`). |
| **M5 — Fan Chat & Moderation** | Implemented & Verified | Real-time per-match chat, `5` msgs / `10s` rate limit (`429`), Cloudflare AI moderation (`422`), fail-closed `503`. |
| **M6 — AI Commentary & Grounded Q&A** | Implemented (disclosed) | Grounded Cloudflare Ask the Match (`200`/`503`), honest `AI Template` commentary in production (`83` curated templates) + fresh per-ball Ollama commentary locally. |
| **M7 — Engineering & Product Quality** | Implemented | Responsive `320px–1920px` UI, accessibility (`ArrowLeft`/`ArrowRight` tabs, `aria-live`), `188/188` tests, clean TypeScript/ESLint/Prettier checks, and complete documentation. |

---

## REST API & WebSocket Contracts

### Core, Health & Calibration
- `GET /api/health` → `200 {"status":"ok"}` (DB-independent liveness probe)
- `GET /api/ready` → `200 {"status":"ready"}` or `503 {"status":"not_ready"}` (lightweight PostgreSQL check)
- `GET /api/time` → `200 {"serverTimeMs": <epochMs>}` (`Cache-Control: no-store`, DB-independent)

### Authentication & Admin
- `POST /api/auth/signup` — `{ name, email, password }` → `201 { token, user }` (sets `HttpOnly` refresh cookie)
- `POST /api/auth/login` — `{ email, password }` → `200 { token, user }`
- `POST /api/auth/refresh` — rotates refresh cookie (CSRF `Origin`/`Referer` checked) → `200 { token, user }`
- `POST /api/auth/logout` — revokes refresh session and clears cookies
- `GET /api/auth/me` (`Bearer`) → `200 { user }`
- `GET /api/admin/status` (`Bearer`, role `admin`) → `200 { status: "ok", ... }`

### Matches, Scoring & Predictions
- `GET /api/matches` — lists matches including `demo`
- `GET /api/matches/:id/scoreboard` — live snapshot, recent balls, `lastSequence`
- `GET /api/matches/:id/scorecard` — active-cycle two-innings scorecard (batters, bowlers, maidens, extras, Fall of Wickets, squads)
- `GET /api/matches/:id/balls?since=<seq>&limit=<n>` — ordered ball history (`seq > since`)
- `POST /api/matches/:id/simulate` (`Bearer`, role `admin`) — commits one simulated delivery transactionally
- `POST /api/matches/:id/predictions` (`Bearer`) — `{ "innings": 1, "over": 5, "bucket": "6-10" }`
- `GET /api/matches/:id/predictions/me` (`Bearer`) — open/locked overs, rank, points, history
- `GET /api/matches/:id/leaderboard` — live leaderboard (defaults to `category=predictions`, optional `?category=achievements`)

### Fan Chat, AI & Summaries
- `GET /api/matches/:id/chat` — cursor-paginated chat history + safe boolean `moderationEnabled`
- `POST /api/matches/:id/chat` (`Bearer`) — `{ "text": "What a shot!" }` (`422` blocked, `429` rate limit, `503` unavailable)
- `GET /api/matches/:id/commentary?since=<seq>&limit=<n>` — persisted commentary with `source` provenance
- `POST /api/matches/:id/ask` — `{ "question": "Who is the top scorer?" }` → `200 { "answer": "..." }` (`503` unavailable)
- `GET /api/matches/:id/summaries` — persisted innings summaries with three highlights

### Wicket Web Push (VAPID)
- `GET /api/matches/:id/push/key` — public push configuration (`enabled`, `publicKey`)
- `GET /api/matches/:id/push/status` (`Bearer`) — account-level status check
- `POST /api/matches/:id/push/status` (`Bearer`) — `{ "endpoint": "..." }` device-specific status check (keeps endpoints out of URLs/logs)
- `POST /api/matches/:id/push/subscribe` (`Bearer`) — registers/updates push subscription (`403` on cross-user conflict)
- `DELETE /api/matches/:id/push/subscribe` (`Bearer`) — removes subscription for the current device endpoint

### Native WebSocket Protocol
- **Endpoint:** `/ws?matchId=demo&since=<seq>` (`wss://` automatically in HTTPS production)
- **Server events:** `ball` (with `seq`, `scoreAfter`, `publishedAtMs`), `replay_complete` (`boundarySeq`, `replayedCount`), `commentary`, `chat_message`, `leaderboard_update`, `innings_summary`

---

## Local Setup, Testing & Deployment

### Prerequisites
- Node.js `>= 20` (tested on Node `24.18.0`), npm `>= 10`
- PostgreSQL database (Neon or local)
- Optional: [Ollama](https://ollama.com) with `qwen3:1.7b` for local AI features

### Installation & Environment
```bash
npm install
cp server/.env.example server/.env
cp client/.env.example client/.env
npm run auth:setup-env
```
Configure `DATABASE_URL`, `DIRECT_URL`, `CLIENT_URL`, and either local Ollama (`AI_PROVIDER=ollama`, `OLLAMA_MODEL=qwen3:1.7b`) or Cloudflare Workers AI (`AI_PROVIDER=cloudflare`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_AI_MODEL=@cf/meta/llama-3.3-70b-instruct-fp8-fast`). Never commit `.env` files.

To enable Wicket Web Push locally, generate VAPID keys with:
```bash
npm run push:generate-vapid --workspace=server
```

### Database Setup (7 Migrations)
```bash
npm run db:generate
npm run db:validate
npm run db:migrate
npm run db:seed
npm run db:check
```

### Development & Validation Commands
```bash
npm run dev              # Start client (5173) and server (5000)
npm run typecheck        # Type-check client and server
npm run lint             # Run ESLint across workspaces
npm run test             # Run Vitest suite (22 files, 188 tests)
npm run build            # Build client/dist and server/dist
npm run test:ws-replay   # Local missed-ball replay verification
npm run test:ws-load     # Local 50-client WebSocket load test
npm run bench:ws-latency --workspace=server -- --base-url=https://krikbuzz-live-700g.onrender.com
```
*(On Windows PowerShell, use `npm.cmd` / `npx.cmd` if `.ps1` execution is restricted.)*

### Production Deployment
In production (`NODE_ENV=production`), Express serves the compiled React frontend (`client/dist`), REST API (`/api/*`), and native WebSocket server (`/ws`) from a single service:
```bash
NODE_ENV=production npm run start --workspace=server
```
A multi-stage `Dockerfile` and `.dockerignore` are included at the repository root (note: local Docker CLI build was not run on the Windows development machine because Docker was not installed).

---

## Known Limitations

- **Render Free cold starts:** Sleeps after `15` minutes idle; first request takes `~30–60s` to wake.
- **Neon Free compute & storage:** `1 GB` storage and `100 CU-hours`/month. Idle sleep keeps usage within free limits, whereas continuous 24×7 writes prevent autosuspend and accelerate storage growth due to full-text `commentaries` rows.
- **Cloudflare shared AI quota:** `10,000` free neurons/day shared across moderation, Ask the Match, and budgeted innings summaries; production commentary uses curated `AI Template` mode to preserve quota.
- **Dependency advisories:** `npm audit --omit=dev` reports `5` high transitive advisories in `prisma@7` (`effect`, unused `mysql2`) and `zod@3` (mitigated by `100kb` JSON limits and strict max-length validation). Fixes require breaking major upgrades (`prisma@8`, `zod@4`), deferred post-submission.
- **Browser-specific support:** Web Speech API (`SpeechRecognition`) and Web Push (`PushManager`) vary across browsers/devices; typed Ask and live in-app scoring remain fully available everywhere.
- **Single-instance real-time state:** `MatchEventPublisher`, `MatchRoomManager`, and `RollingChatRateLimiter` are in-process. Horizontal scaling via Redis Pub/Sub and Redis sorted sets is documented as future work in [ARCHITECTURE.md](./ARCHITECTURE.md).
- **Wicket push cooldown:** A server-side cooldown (`PUSH_NOTIFICATION_COOLDOWN_MS=60000`) throttles rapid consecutive wicket alerts to avoid notification spam.

---

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — system architecture, Mermaid diagrams, database schema, WebSocket replay, AI grounding, push, offline PWA, and future scaling plan.
- [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) — chronological AI-assisted development log, validation results, template provenance, and human review notes.
