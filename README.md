# Krikbuzz Live

**AccioJob India AI Open — Round 2**

A real-time, full-stack cricket match centre built with React, TypeScript, Express 5, PostgreSQL (Prisma 7 on Neon), native WebSockets (`ws`), and grounded AI powered by Cloudflare Workers AI (production) and local Ollama (`qwen3:1.7b`, local development).

- **Live Demo:** https://krikbuzz-live-700g.onrender.com
- **GitHub Repository:** https://github.com/Farshath/krikbuzz-live
- **Deployment Status:** Live (Render Free single-service host, Singapore + Neon PostgreSQL, Singapore)
- **Demo Match ID:** `demo` (`Chennai Strikers` vs. `Mumbai Titans`, T20, looping continuously)
- **Automated Tests:** `17/17` test files, `151/151` tests passing (Vitest + Supertest)

> **Note:** On the Render Free tier, the instance spins down after `15` minutes without inbound HTTP/WebSocket traffic. The first visit after sleep may take `~30–60` seconds to cold-start.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React, Vite, TypeScript, Tailwind CSS v4, React Router, Axios, Lucide React |
| **Backend** | Node.js 24, Express 5, TypeScript, native WebSockets (`ws`), Zod, Helmet, CORS, `express-rate-limit` |
| **Database** | PostgreSQL (Neon serverless, AWS Singapore), Prisma 7.10.1 (`@prisma/adapter-pg`, `pg`) |
| **Security & Auth** | Argon2id password hashing, HS256 JWT access tokens, `HttpOnly` rotating refresh cookies (`refresh_sessions`), server-enforced `FAN` / `ADMIN` RBAC |
| **AI** | Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) in production; local Ollama (`qwen3:1.7b`) for development and fresh per-ball commentary |
| **Testing & Tooling** | Vitest, Supertest, ESLint, Prettier, npm workspaces |

---

## Evaluator Quick-Start Guide

1. **Open the live app:** Visit https://krikbuzz-live-700g.onrender.com. Allow `~30–60` seconds if the free hosting instance is waking from sleep.
2. **Observe live match updates:** The public dashboard opens directly on match `demo`. Scores, wickets, overs, run rates, ball feed, charts, and commentary update over WebSockets without page refreshes or per-ball REST polling.
3. **Create a fan account:** Navigate to `/signup` and register a fan account (public signup always assigns role `fan`). Sessions persist across refreshes and sync logout across browser tabs.
4. **Explore Live, Scorecard, Stats, Leaderboard & Match Info tabs:** Check live batting/bowling cards, maidens, extras, Fall of Wickets, inline SVG charts, and the live **Over Predictions** leaderboard.
5. **Submit an over prediction (M4):** Select the next open over's run bucket (`0-5`, `6-10`, or `11+`). Submissions lock once the over begins and score automatically after the over finishes (`+10` exact, `+3` adjacent, `0` other).
6. **Test fan chat & AI moderation (M5):** Post a respectful message (accepted, persisted, broadcast to connected clients), post an abusive message (blocked with HTTP `422`, never stored or broadcast), or send 6 messages within 10 seconds (rate-limited with HTTP `429` and `Retry-After`).
7. **Test grounded Ask the Match (M6):** Ask factual questions such as `"Who is the top scorer?"`, `"What happened on the last ball?"`, or `"What is the required run rate?"`. Ask unsupported questions (e.g., player salary, weather, future predictions) to verify explicit refusal.
8. **Verify reconnection & ordered replay (M3):** Disconnect briefly or inspect `/ws?matchId=demo&since=<seq>` to confirm missed deliveries replay in ascending sequence order before transitioning back to live updates.
9. **Local admin account provisioning (optional):** There is no public admin signup endpoint and no hardcoded admin password in this repository. To test admin-only endpoints (`GET /api/admin/status`, `POST /api/matches/:id/simulate`) locally:
   ```bash
   npm run auth:create-admin
   ```

---

## Competition Mandatory Requirements Status

| Requirement | Status | Summary of Implementation |
| --- | --- | --- |
| **M1 — Authentication & Roles** | Implemented | Signup/login/refresh/logout/me, Argon2id hashing, HS256 JWT, `HttpOnly` refresh cookies with rotation/reuse detection, server-enforced `fan`/`admin` RBAC (`GET /api/admin/status`, `POST /api/matches/:id/simulate`). |
| **M2 — Live Feed & Data Model** | Implemented | Looping simulated T20 match (`id="demo"`), transactional PostgreSQL persistence with `SELECT ... FOR UPDATE` row locking, monotonic `seq`, legal-ball over calculation, automatic match cycle rollover, and restart recovery. |
| **M3 — Real-Time Delivery** | Implemented | Native `ws` server (`/ws?matchId=demo&since=<seq>`), shared once-per-ball serialization, 200-delivery ring buffer, race-safe `replay_complete` boundary, duplicate/order protection, and verified 50-client production test. |
| **M4 — Predictions & Leaderboard** | Implemented | Free over-run prediction game (`0-5`, `6-10`, `11+`), DB-level uniqueness per `(userId, matchCycleId, innings, over)`, locked when over starts, post-commit scoring (`+10` exact / `+3` adjacent / `0` other), and live `GET /api/matches/:id/leaderboard`. Optional check-in/innings achievements remain strictly separate (`?category=achievements`). |
| **M5 — Fan Chat & Moderation** | Implemented | Per-match real-time chat (`POST` / `GET /api/matches/:id/chat`), cursor pagination, atomic rolling per-user rate limit (`5` msgs / `10s`, HTTP `429`), AI moderation blocking abusive content with HTTP `422`, and fail-closed HTTP `503` when moderation is unavailable. |
| **M6 — AI Commentary & Grounded Q&A** | Implemented (with honest free-tier disclosure) | **Ask the Match:** Cloudflare Llama 3.3 70B intent classification + deterministic DB fact computation + unsupported-question refusal. **Commentary:** Non-blocking post-commit pipeline with semantic grounding checks. Local dev supports fresh per-ball Ollama inference; production Render Free runs `AI_COMMENTARY_MODE=template` (`83` curated `llm-generated-and-edited` templates, `0` cloud neurons, labeled `AI Template`). See AI details below. |
| **M7 — Engineering & Product Quality** | Implemented | Mobile-first responsive dashboard (`320px–1920px`), loading/empty/error states, keyboard tab navigation (`ArrowLeft`/`ArrowRight`), `aria-live` updates, `151/151` automated tests, clean TypeScript/ESLint/Prettier checks, and complete documentation. |

---

## AI Implementation & Provenance

Krikbuzz Live uses a backend-only, provider-agnostic AI layer (`server/src/services/ai/`) supporting both **Cloudflare Workers AI** (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`, default hosted model) and **local Ollama** (`qwen3:1.7b`, default local model).

### 1. Fan Chat Moderation (M5)
- Classifies messages (`ALLOW` / `BLOCK`) with strict Zod JSON validation, prompt-injection delimiter wrapping, bounded concurrency, and `AbortController` timeouts.
- Blocked messages return HTTP `422` and are never persisted or broadcast.
- Provider errors, timeouts, or overload fail closed with HTTP `503` so unmoderated messages are never published.

### 2. Grounded Ask the Match Q&A (M6)
- Uses a **hybrid architecture**: the LLM classifies natural-language intent across supported cricket query intents (plus `UNSUPPORTED`) using strict structured JSON.
- **100% of statistics are computed deterministically on the server** from authoritative PostgreSQL/scorecard data. The LLM never generates SQL, Prisma queries, JavaScript, or numeric answers.
- Unsupported, speculative, or adversarial questions (weather, salary, emails, future predictions, prompt injection) are explicitly refused.

### 3. Ball-by-Ball Commentary & Honest Provenance (M6)
- Commentary runs **strictly asynchronously after the ball transaction commits** and never blocks the simulator or live WebSocket score feed.
- **Supported modes (`AI_COMMENTARY_MODE`):**
  - `fresh`: Fresh per-ball LLM inference (default for local Ollama `qwen3:1.7b`).
  - `template`: Deterministic, replay-stable rendering from the curated versioned template bank (`server/src/services/commentary/templateBank.generated.ts`, `v2.0.0`, **`83` templates across `21` outcome categories**). Default for Cloudflare/hosted free-tier production (`0` ongoing cloud neurons).
  - `hybrid`: Emits `AI Template` commentary and upgrades significant deliveries (`4`, `6`, wickets, innings/match end) to fresh LLM inference **only** when `AI_COMMENTARY_ENABLED=true`, active viewers `> 0` (`AI_COMMENTARY_REQUIRE_VIEWERS=true`), a durable `AI_BUDGET_STATE_PATH` is configured in production on Cloudflare, and the UTC `DailyCommentaryBudget` approves reservation. Otherwise fails closed to `template` mode.
  - `factual`: Deterministic non-LLM fallback only.
- **Template provenance:** The base template bank was generated offline using local Ollama `qwen3:1.7b` (`127` candidates reviewed individually); defective entries were rejected and remaining lines were editorially rewritten into concise, accurate cricket English. Provenance is explicitly recorded as `llm-generated-and-edited` (`llm-template-edited:qwen3:1.7b:v2.0.0`) — never misrepresented as unedited fresh LLM output.
- **Honest UI provenance badges:**
  - **`AI`** (emerald): Fresh per-ball LLM inference (`source: "ai_fresh"`, `isAiGenerated: true`).
  - **`AI Template`** (sky): Curated offline LLM-drafted and edited template bound to authoritative DB facts (`source: "ai_template"`, `isAiGenerated: false`).
  - **`Factual`** (slate): Deterministic fallback (`source: "fallback"`, `isAiGenerated: false`).
- **Cloudflare free-tier quota safeguard:** Cloudflare Workers AI provides `10,000` free neurons/day. Continuous 24×7 fresh commentary (`43,200` balls/day at `2000ms`) would require `~741k–946k` neurons/day on Llama 3.3 70B. Running `AI_COMMENTARY_MODE=template` with `AI_COMMENTARY_ENABLED=false` preserves `100%` of the daily free quota for real-time Moderation and Ask the Match.

---

## Verified Production Performance Evidence (Phase 10H.1)

Measured directly against `https://krikbuzz-live-700g.onrender.com` (commit `2086fa4`) with 50 simultaneous WebSocket clients over `30` consecutive live deliveries (`seq 20924 → 20953`):

| Metric | Measured Result |
| --- | --- |
| Connected clients / unexpected disconnects / errors | **`50 / 50`** / **`0`** / **`0`** |
| Expected / received live messages | **`1,500 / 1,500`** |
| Missing / duplicate / out-of-order messages | **`0`** / **`0`** / **`0`** |
| Fan-out spread across all 50 clients (local clock) | min `1ms`, p50 **`10ms`**, p95 **`60ms`**, max **`256ms`** |
| Observed simulator intervals (server timestamps, `29` intervals) | min **`1997ms`**, p50 **`2000ms`**, p95 **`2004ms`**, max **`2005ms`**, `>3000ms`: **`0`** |
| Reconnection & replay (`5` disconnected clients, `5` missed balls) | **`5 / 5`** replayed exact gap (`20954–20958`), `0` duplicates, `0` out-of-order, matched REST `/balls`, resumed live at `20959` |
| Post-test health & readiness | `GET /api/health` → `200`, `GET /api/ready` → `200`, `lastSequence` advanced `20921 → 20960` |

> **Clock-offset disclosure:** Absolute one-way delivery latency (`clientReceipt - serverPublishedAtMs`) remains **unverified** as a strict clock-synced bound because the local test host clock differed from Render's UTC clock (`~1.2s` offset estimated from the 1-second-resolution HTTP `Date` header). However, the measured `256ms` max fan-out spread and `225ms` HTTP RTT (`~112ms` one-way) strongly indicate sub-second delivery under normal network conditions.

---

## API & WebSocket Contracts

### Core & Health
- `GET /api/health` → `200 {"status":"ok"}` (DB-independent liveness probe)
- `GET /api/ready` → `200 {"status":"ready"}` or `503 {"status":"not_ready"}` (lightweight PostgreSQL check)

### Authentication & Admin
- `POST /api/auth/signup` — body `{ name, email, password }` → `201 { token, user }` (sets `HttpOnly` refresh cookie)
- `POST /api/auth/login` — body `{ email, password }` → `200 { token, user }`
- `POST /api/auth/refresh` — rotates refresh cookie (CSRF `Origin`/`Referer` checked) → `200 { token, user }`
- `POST /api/auth/logout` — revokes refresh session and clears cookies
- `GET /api/auth/me` (`Authorization: Bearer <token>`) → `200 { user }`
- `GET /api/admin/status` (`Authorization: Bearer <token>`, role `admin`) → `200 { status: "ok", ... }`

### Matches & Live Scoring
- `GET /api/matches` → lists available matches including `demo`
- `GET /api/matches/:id/scoreboard` → live scoreboard snapshot, recent balls, `lastSequence`
- `GET /api/matches/:id/scorecard` → active-cycle two-innings scorecard (batters, bowlers, maidens, extras, Fall of Wickets, squads)
- `GET /api/matches/:id/balls?since=<seq>&limit=<n>` → ordered ball history (`seq > since`)
- `POST /api/matches/:id/simulate` (`Authorization: Bearer <token>`, role `admin`) → commits one simulated delivery transactionally

### Predictions & Leaderboard (M4)
- `POST /api/matches/:id/predictions` (`requireAuth`) — body `{ "innings": 1, "over": 5, "bucket": "6-10" }` (`"0-5" | "6-10" | "11+"`)
- `GET /api/matches/:id/predictions/me` (`requireAuth`) → current open/locked overs, rank, points, history
- `GET /api/matches/:id/leaderboard` (public; defaults to `category=predictions`, optional `?category=achievements`)

### Fan Chat & AI Features (M5 / M6)
- `GET /api/matches/:id/chat` → cursor-paginated chat history + safe boolean `moderationEnabled`
- `POST /api/matches/:id/chat` (`requireAuth`) — body `{ "text": "What a shot!" }` (`422` blocked, `429` rate limit, `503` moderation unavailable)
- `GET /api/matches/:id/commentary?since=<seq>&limit=<n>` → persisted commentary history with `source` provenance
- `POST /api/matches/:id/ask` — body `{ "question": "Who is the top scorer?" }` → `200 { "answer": "..." }` (`503` AI unavailable)

### Native WebSocket Protocol
- **Endpoint:** `/ws?matchId=demo&since=<seq>` (`wss://` automatically in HTTPS production)
- **Server events:**
  - `type: "ball"` — committed delivery payload with `seq`, `scoreAfter`, and `publishedAtMs`
  - `type: "replay_complete"` — exact boundary `{ matchId, boundarySeq, replayedCount }` before live streaming
  - `type: "commentary"` — async post-commit commentary payload attached to `seq` with `source`
  - `type: "chat_message"` — moderated public fan chat message
  - `type: "leaderboard_update"` — monotonic versioned leaderboard snapshot

---

## Local Development Setup

### Prerequisites
- Node.js `>= 20` (tested on Node `24.18.0`)
- npm `>= 10`
- PostgreSQL database (e.g., Neon or local PostgreSQL)
- Optional: [Ollama](https://ollama.com) with `qwen3:1.7b` for local AI features

### 1. Install Dependencies
```bash
npm install
```
*(On Windows PowerShell, use `npm.cmd` / `npx.cmd` if script execution policy restricts `.ps1` wrappers.)*

### 2. Configure Environment Variables
Copy the example templates and populate your own values (never commit `.env` files):

```bash
cp server/.env.example server/.env
cp client/.env.example client/.env
```

Key `server/.env` variables (placeholders only):
```env
PORT=5000
HOST=0.0.0.0
NODE_ENV=development
CLIENT_URL=http://localhost:5173
TRUST_PROXY=false

DATABASE_URL="postgresql://<USER>:<PASSWORD>@<POOLED_HOST>/<DB>?sslmode=verify-full"
DIRECT_URL="postgresql://<USER>:<PASSWORD>@<DIRECT_HOST>/<DB>?sslmode=verify-full"

JWT_SECRET="<RANDOM_32_PLUS_CHAR_SECRET>"
SIMULATOR_ENABLED=true
SIMULATOR_INTERVAL_MS=2000

# Local Ollama option
AI_PROVIDER=ollama
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:1.7b
AI_COMMENTARY_MODE=fresh
AI_COMMENTARY_ENABLED=true

# Hosted Cloudflare Workers AI option
# AI_PROVIDER=cloudflare
# CLOUDFLARE_ACCOUNT_ID="<YOUR_ACCOUNT_ID>"
# CLOUDFLARE_API_TOKEN="<YOUR_API_TOKEN>"
# CLOUDFLARE_AI_MODEL=@cf/meta/llama-3.3-70b-instruct-fp8-fast
# AI_COMMENTARY_MODE=template
# AI_COMMENTARY_ENABLED=false
```

To generate a local random `JWT_SECRET` automatically:
```bash
npm run auth:setup-env
```

### 3. Database Setup (Prisma 7)
```bash
npm run db:generate
npm run db:validate
npm run db:migrate
npm run db:seed
npm run db:check
```

### 4. Run Frontend & Backend
```bash
npm run dev
```
- Frontend: `http://localhost:5173`
- Backend: `http://localhost:5000`

### 5. Automated Checks & Production Build
```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

For single-service production execution (Express serves `client/dist` + `/api/*` + `/ws`):
```bash
NODE_ENV=production npm run start --workspace=server
```
A multi-stage `Dockerfile` and `.dockerignore` are also provided at the repository root (note: Docker image execution was not locally verified on the development Windows host because Docker CLI was unavailable).

---

## Known Limitations & Free-Tier Engineering Trade-offs

- **Render Free cold starts:** Services sleep after `15` minutes without inbound traffic and take `~30–60s` to wake. Artificial keep-alive pings are intentionally avoided to respect free-tier limits.
- **Neon Free compute & storage:** Neon Free provides `1 GB` storage, `100 CU-hours`/month, and `5 GB` egress/month. Continuous 24×7 writes prevent Neon's `5-min` autosuspend (`~186 CU-hours/mo` at `0.25 CU` minimum). Allowing Render to sleep when idle keeps both services within free limits.
- **Full-text commentary storage:** Full commentary rows are still written to `commentaries` per delivery (`~313 B/row`). At continuous 24×7 `2000ms` operation, projected 35-day storage reaches `~1.30 GB` (with 20% headroom). Skipping persistence for deterministic `ai_template` rows (reconstructing on read from immutable `balls`) is identified as the top non-destructive optimization (`-42.2%` growth).
- **Production commentary mode:** Production uses `AI_COMMENTARY_MODE=template` (`83` curated `llm-generated-and-edited` templates) to avoid exhausting Cloudflare's `10,000` free neurons/day quota; fresh per-ball LLM commentary runs locally via Ollama (`AI_COMMENTARY_MODE=fresh`).
- **Single-instance architecture:** `MatchEventPublisher`, `MatchRoomManager`, and `RollingChatRateLimiter` are in-process. Horizontal scaling requires backing them with Redis Pub/Sub and Redis sorted sets.
- **Proxy configuration (`TRUST_PROXY`):** Render emits `X-Forwarded-For`, triggering `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR` when `TRUST_PROXY` is unset. Setting `TRUST_PROXY=1` on Render (and verifying hop count across two networks without logging raw IPs) resolves this cleanly without blindly trusting arbitrary forwarded headers.
- **Database SSL warning:** `pg` logs a forward-compatibility warning when `sslmode=require` is used; switching Neon URLs to `sslmode=verify-full` preserves strict TLS verification and silences the warning.
- **Dependency advisories:** `npm audit` reports transitive advisories inside `prisma@7` (`effect`, unused `mysql2`), `zod@3` (mitigated by `100kb` JSON limit and strict max-length schemas), and dev-only `vitest@3` (`tinypool`, `@vitest/mocker`). All fixes require breaking major upgrades (`prisma@8`, `zod@4`, `vitest@5`) and are intentionally deferred post-submission.
- **Optional features not implemented:** Redis multi-instance WebSocket scaling.

---

## Wicket Web Push Notifications (Phase 11F)

- **Standard Web Push (VAPID):** Uses `web-push` on the backend (`server/src/services/push.service.ts`), additive `push_subscriptions` table (`20261227181800_add_push_subscriptions`, **not yet applied to production**), and extends the existing Service Worker (`v5`) with `push` and `notificationclick` handlers.
- **Security & abuse protection:** Subscription endpoints require authentication, strict Zod validation, trusted HTTPS push-provider allowlisting (SSRF defense), per-user ownership checks, rate limiting, bounded async concurrency, cooldown (`PUSH_NOTIFICATION_COOLDOWN_MS=60000`), and automatic HTTP `404`/`410` cleanup. Private VAPID keys and endpoints are never logged or cached.
- **Configuration (disabled by default):** Generate keys locally via `npm.cmd run push:generate-vapid --workspace=server` and set `PUSH_NOTIFICATIONS_ENABLED=true`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` on the server after applying `npm run db:migrate`.

---

## AI Innings Summary with Three Highlights (Phase 11E)

- **Automatic post-commit generation:** When either innings completes, `InningsSummaryService` computes deterministic batting, bowling, and highest-scoring over highlights from authoritative stored `balls` rows (handling tied top scorers, wicketless innings, short innings, chases, all-outs, and match ties) and persists **at most one summary per innings** inside the existing `innings_summaries` table (`inningsId @unique`, zero schema migration).
- **Real-time & REST delivery:** Broadcasts a separate `innings_summary` WebSocket event (never altering ball `seq` or replay) and exposes public `GET /api/matches/:id/summaries`.
- **Budget & honest fallback:** `AI_SUMMARY_ENABLED` defaults to `false` until the additive migration (`20261227173800_add_ai_daily_budgets`) is applied and explicitly activated. Uses **durable PostgreSQL budget accounting** (`ai_daily_budgets` + `ai_inference_claims` — no ephemeral disk required, atomic reservation, UTC rollover, HTTP `429` backoff, and at-most-once inference per innings). Fails closed to deterministic **`Factual Summary`** (`isAiGenerated: false`) if disabled, zero viewers, budget exhausted, DB unavailable, or AI validation fails.

---

## Voice Ask the Match (Phase 11D)

- **Browser-native Web Speech API:** Uses `SpeechRecognition` / `webkitSpeechRecognition` (`en-IN` default locale) for microphone input and `speechSynthesis` for optional spoken playback (`Auto-speak` defaults **off**). Zero external audio APIs, zero backend audio uploads, zero new dependencies.
- **User control & privacy:** The microphone activates **only** on explicit button click, shows clear listening/processing/idle states with Stop & Cancel controls, populates the editable input before submission, and includes a speaker Play/Stop toggle on every AI answer (pronouncing `142/4` as `"142 for 4"`, `15.4 ov` as `"15 point 4 ov"`, without altering displayed numbers). Speech recognition may use an external browser-provided service; Krikbuzz Live never records or stores audio.
- **Graceful fallbacks:** Unsupported browsers, denied microphone permissions, no-speech errors, and offline states show clear guidance while keeping typed Ask fully functional. Voice/Ask responses are never cached by the service worker.
- **Manual microphone testing:** Click the microphone button inside **Ask the Match** on Chrome/Edge, grant permission, speak `"Who is the top scorer?"`, edit if desired, tap **Send**, and click the speaker icon to hear the grounded answer.

---

## Offline Scorecard PWA (Phase 11C)

Krikbuzz Live ships a lightweight, zero-dependency Progressive Web App focused strictly on **offline scorecard viewing**:

- **Manifest & Icons:** `client/public/manifest.webmanifest` (`display: standalone`, `theme_color: #10B981`, `background_color: #070D18`) with original cricket-themed PNG icons (`192x192`, `512x512`, and `512x512` maskable).
- **Service Worker (`client/public/sw.js`):** Registered **only in production builds** (`import.meta.env.PROD`), preserving normal Vite dev HMR. Uses network-first for HTML navigation (preventing stale HTML/asset mismatches), cache-first for hashed Vite assets and icons, network-first with cache fallback for public `GET /api/matches/:id/scoreboard` and `/scorecard`, and versioned cache cleanup on activate.
- **IndexedDB Snapshot Persistence (`client/src/utils/offlineScorecard.ts`):** Saves the latest public scorecard snapshot with monotonic `(cycleNumber, lastSequence)` checks (never overwriting newer data with older data) and exact ISO timestamp. When offline, displays an accessible amber **Offline snapshot** banner with the last-updated time and restores live data automatically upon reconnection.
- **Privacy & Cache Safeguards:** Never caches `POST`/`PUT`/`PATCH`/`DELETE`, WebSockets, external origins, `/api/auth/*`, `/api/admin/*`, `/chat`, `/ask`, `/predictions`, `/participation`, or `/simulate`, and never queues offline mutations.
- **How evaluators can test offline mode:** Open the production site once while online so the scorecard loads and the service worker activates → open DevTools → Network → toggle **Offline** → reload the page → verify the saved scorecard and **Offline snapshot** banner appear → toggle online again to confirm live updates resume.

---

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — system design, diagrams, database integrity, WebSocket replay, AI grounding, and scaling strategy.
- [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) — chronological log of AI-assisted development, validation evidence, template curation, and human review notes.
