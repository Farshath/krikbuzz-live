# Phase 5C Audit Report — Krikbuzz Live

- **Audit date:** 2026-12-25
- **Audited baseline commit:** `69dc33a` (`main`, in sync with `origin/main`: `0` ahead / `0` behind)
- **Environment:** Windows, Node.js `v24.18.0`, Neon PostgreSQL (AWS Singapore), localhost verification
- **Overall verdict:** **READY WITH DOCUMENTED LIMITATIONS**

---

## 1. Completed Checks

| Area | Status | Evidence |
| --- | --- | --- |
| Git & repo integrity | PASS | `main` synced with `origin/main` (`69dc33a`); clean working tree; zero tracked `.env`, `dist/`, `node_modules/`, or `generated/`; redacted secret scan: `0` hits |
| Env config & SSL | PASS | All required vars present (values redacted); `DATABASE_URL` pooled + SSL, `DIRECT_URL` unpooled + SSL, `JWT_SECRET` 64 chars (48 random bytes) |
| Database & Prisma | PASS | `db:validate`, `db:generate`, `db:check`, `migrate status` all passed; 2 migrations applied; `users=1, teams=2, players=22, matches=1, match_cycles=6, innings=12, balls=1457` |
| Data integrity SQL | PASS | `0` duplicate `(matchId, seq)`, `0` sequence gaps (`1..1457`), `0` bad run sums, `0` invalid legality flags, `0` mismatched innings totals, `0` wrong-match balls, `0` identical teams, `0` `lastSequence` mismatches |
| Auth & RBAC | PASS | 23 automated test blocks covering signup/login, Argon2id, HS256 JWT (`exp`/`iss`/`aud`), `FAN` vs `ADMIN`, deleted user rejection, rate limiting, and `passwordHash` exclusion |
| Cricket engine | PASS | 22 unit tests across `cricket.test.ts` (10) and `simulator.engine.test.ts` (12) covering all 11 outcomes, overs, CRR/RRR/SR/econ, free-hit rules, strike & bowler rotation, and lifecycle transitions |
| Match REST APIs | PASS | Live verified: `GET /api/health` (`200 {"status":"ok"}`), `404` unknown routes, `400` bad JSON, `GET /api/matches`, `GET /api/matches/demo/scoreboard`, `GET /api/matches/demo/balls?since=...`, `400` bad `since`, `404` unknown match, `401` unauth `POST /simulate` |
| WebSocket & Ring Buffer | PASS | 11 real local WS integration tests (including exact boundaries `199`, `200`, `201`, and non-contiguous external writer reset + DB fallback) |
| 50-Client Load Test | PASS (localhost) | `1000/1000` received, `0` missing/dup/out-of-order, avg `3.16ms`, median `3ms`, P95 `6ms`, P99 `7ms`, max `8ms` (`100%` ≤1000ms), simulator `min=1844ms, avg=2007ms, median=2015ms, max=2168ms, >3000ms=0, zero=0` |
| Reconnection & Replay | PASS (localhost) | Disconnected at `1537`, recovered `1538..1542` matching REST prefix exactly, continued live `1543..1544`, `0` dups, `0` out-of-order |
| Browser Automation UI | NOT VERIFIED | No browser automation tool run in this session; manual desktop/mobile check remains pending |

---

## 2. Issues Discovered & Fixes Applied

### Fixed During Phase 5C
1. **MEDIUM — Potential ring-buffer gap skip on external multi-process writes (`server/src/websocket/websocketServer.ts`):**
   - **Root cause:** If another process committed a delivery between local ticks (e.g., local saw `1, 2, 4, 5`), the ring buffer stored `[1, 2, 4, 5]` with a hidden hole at `3`. Fast-path `canServeFromRing` skipped `4` and `5` on `gapDetected` and then blindly set `lastSentSeq = cachedSeq (5)` and `mode = 'LIVE'`, silently skipping `3, 4, 5`.
   - **Fix:** Enforce strict contiguity on ring insertion (reset ring to `[event]` on any gap) AND fall back to `replayService.replayAndGoLive()` if `result.gapDetected` occurs during ring playback.
   - **Regression test:** Added `resets ring buffer when a non-contiguous external seq appears and falls back to DB safely` + exact `199 / 200 / 201` boundary tests in `server/tests/websocket.test.ts`.
2. **LOW — Missing `unhandledRejection` safety logger (`server/src/server.ts`):**
   - **Fix:** Added `process.on('unhandledRejection', ...)` logging only safe error messages (no secrets/stack leaks).

### Open / Documented Limitations
- **MEDIUM — Occasional WAN simulator spikes over mobile hotspot:** In the 50-ball passive single-instance benchmark (`1464..1513`), `46/49` intervals were tightly paced (median `2013ms`, min `1181ms`, `zero=0`), while `3/49` intervals spiked (`7428ms`, `8067ms`, `9460ms`) over the mobile hotspot → AWS Singapore Neon connection. In the subsequent 20-ball load test window (`1515..1534`), **0/19** intervals exceeded `3000ms` (`max=2168ms`). Co-locating the backend in AWS Singapore for deployment addresses remote RTT jitter.
- **LOW — `useMatchSocket` `recoveredCount` metric:** Continues incrementing after a reconnect for sequential deliveries until page reload rather than distinguishing replay boundary from subsequent live arrivals (does not affect scores, ordering, or deduplication).
- **LOW — `pg` v9 SSL warning:** Local `server/.env` uses `sslmode=require`, which triggers a forward-compatibility deprecation warning; switching locally to `sslmode=verify-full` is recommended.
- **LOW — In-memory JWT storage:** Frontend intentionally holds bearer tokens in memory (refresh requires re-login until cookie/refresh persistence is added).
- **LOW — Single-instance WebSocket state:** `MatchRoomManager`, `verifiedMatchCache`, `knownLatestSeq`, and `recentCommittedByMatch` are in-process; horizontal scaling requires Redis Pub/Sub (or PostgreSQL `LISTEN/NOTIFY`) behind `MatchEventPublisher`.
- **LOW — Dependency advisories (`npm audit`):** `8` total (`1` moderate, `5` high, `2` critical): dev-only `vitest`/`tinypool`/`@vitest/mocker`, `prisma`/`@prisma/config`/`effect`/`mysql2` (unused MySQL driver transitive), and `zod`. `npm audit --omit=dev` shows `5` high, `0` critical. No breaking upgrades applied.
- **NOT VERIFIED — Live browser UI & cloud deployment:** Desktop/mobile viewports (`360×800` through `1920×1080`), two-window browser check, and deployed `wss://` latency remain to be verified.

---

## 3. AccioJob Competition Requirement Compliance Matrix

| Requirement | Status | Notes |
| --- | --- | --- |
| **M1** — Authentication & roles | PASS | Argon2id, HS256 JWT, `FAN`/`ADMIN` enforced server-side, auth UI implemented (in-memory token) |
| **M2** — Live feed & persistent data model | PARTIAL | Persistent schema, continuous demo match, monotonic `seq`, REST APIs verified; 3/49 mobile-hotspot WAN spikes exceeded 3s in passive window (0/19 exceeded in load window) |
| **M3** — Real-time broadcasting & missed-ball replay | PASS (localhost) | Native `ws`, 50/50 clients received 1000/1000 in max `8ms`, replay matches REST exactly; deployed `wss://` test still pending |
| **M4** — Fan participation & leaderboard | NOT IMPLEMENTED | `POST /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard` pending |
| **M5** — Real-time fan chat & moderation | NOT IMPLEMENTED | `POST /api/matches/:id/chat` pending (`chat_messages` schema ready) |
| **M6** — AI commentary & grounded Q&A | NOT IMPLEMENTED | `POST /api/matches/:id/ask` & async commentary pending (`commentaries` & `innings_summaries` schemas ready) |
| **M7** — Responsive product quality & accessibility | PARTIAL | Auth pages & `/live-test` styled responsively; final cricket dashboard (Phase 6) & browser verification pending |

---

## 4. Phase 6 Readiness Decision

**Verdict: READY WITH DOCUMENTED LIMITATIONS**

All core foundations (monorepo, PostgreSQL/Prisma, Auth/RBAC, Cricket Simulator, REST APIs, Native WebSocket hub, Race-Safe Replay, Contiguous Ring Buffer) are verified with **67/67 passing automated tests**, spotless DB integrity across **1,457 live deliveries**, and **100% sub-10ms localhost broadcast latency across 50 clients**. Remaining limitations (remote WAN jitter on mobile hotspot, browser verification, `npm audit` review, single-instance WS scaling) are documented and non-blocking for starting Phase 6.
