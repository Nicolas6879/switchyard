<p align="left">
  <img src="./docs/switchyard-logo.svg" alt="SWITCHYARD Daily Logo" width="460" />
</p>

# SWITCHYARD Daily — Near-Miss Rail Timing Puzzle for Reddit

[![CI — SWITCHYARD Tests & Devvit Build](https://github.com/Nicolas6879/switchyard/actions/workflows/ci.yml/badge.svg)](https://github.com/Nicolas6879/switchyard/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/Reddit-Devvit%20Web%20v0.15-FF4500)](https://developers.reddit.com)
[![Storage](https://img.shields.io/badge/State-Devvit%20Redis-16233B)](https://developers.reddit.com/docs/capabilities/server/redis)
[![Tests](https://img.shields.io/badge/Proof-365%20Days%20%C3%97%203%20Lines%20Verified-0D8A61)](#automated-test-suite)

> **Built for Reddit's "Game of the Day" Hackathon 2026 (`redditgameofday2026`)**
> **100% Native Devvit Web (`splash.html` + `game.html` + Hono Server + Devvit Redis + Daily Cron Scheduler) · Zero External Servers · Zero CDN Dependencies**

---

## Live Product Preview

### 1. The "Deceptively Simple" Timing Trap + Live Subreddit Crash Heatmap
> Straight rails look obviously right—until both locomotives collide at the crossing on tick 2 (`💥 D3`), incrementing the **live Redis Subreddit Crash Heatmap** (`B3: 5`, `C3: 41`, `C4: 9`). Bend one route upstream by 2 tiles to slip past with a thrilling near-miss!

![SWITCHYARD Gameplay, Crash Starburst, and Redis Crash Heatmap](./docs/screenshot-gameplay-crash.png)

### 2. Live Inline Reddit Feed Splash (`splash.html`)
> Renders directly inside the Reddit feed with live animated trains approaching today's deadliest crossing, real-time Redis crash telemetry, and a 1-tap `requestExpandedMode(e, 'game')` launch.

![SWITCHYARD Inline Reddit Feed Splash Screen](./docs/screenshot-inline-splash.png)

---

## Why SWITCHYARD Hooks Players in 3 Seconds

Most daily puzzle games rely on word guessing or binary win/fail grids. **SWITCHYARD** turns **the psychology of the near-miss crash** into a 60-second daily Reddit ritual:

1. **Zero Tutorial — Instant Cognitive Trap:** Every 6×6 rail yard looks trivially solvable at first glance. Drag straight rails from each colored depot to its matching station (crossings automatically merge into a **Diamond Crossing `┼`**), press **▶ DISPATCH**, and **💥 CRASH!** — both trains arrive at the center crossing on the exact same tick.
2. **Aha! Moment & 60fps Near-Miss Dopamine:** Add a sleek 2-tile curved detour *upstream* to stagger one train by 2 ticks. Hit **▶ DISPATCH** again — the locomotives glide across the diamond right behind each other (`⚡ NEAR MISS! +40 bonus`) with harmonic Web Audio synth chords.
3. **3 Escalating Daily Lines (UTC Deterministic):**
   - **Line 1 · Local Line** (2 trains, 15s warm-up trap)
   - **Line 2 · Express Line** (2 trains + canyon rock barriers forcing an unconventional chicane)
   - **Line 3 · Grand Central** (3 simultaneous trains converging across multiple crossings)
4. **Built Deeply for Reddit Communities:**
   - **Live Redis Crash Heatmap (`HINCRBY`):** Turns everyone's hilarious first-try crashes into a shared community heat overlay (`"58% of r/... crashed at C3 today"`).
   - **Spoiler-Free Crash Story Comments (1-Click `asUser`):** Posts your crash-to-victory arc (`Line 1: 💥 → ✅ 🥇`) directly into the Reddit thread—sparking irresistible *"how did you crash there?!"* comment engagement with zero spoilers.
   - **15-Second Community UGC Trap Builder:** Any Redditor can design a custom 6×6 crossing trap, prove it solvable live via our deterministic simulator (server-side anti-troll verification!), and publish it directly as a **new Interactive Post** (`reddit.submitCustomPost`) with its own independent leaderboard and crash heatmap.
   - **Zero-Ops Daily Automation:** Built-in Devvit Scheduler (`0 0 * * *`), `onAppInstall` trigger, and Moderator Menu action (`Post Today's Switchyard`).

---

## System Architecture

![SWITCHYARD Devvit Web Architecture](./docs/switchyard-architecture.svg)

### Live Daily Loop & Redis Telemetry Flow

```mermaid
sequenceDiagram
    participant Feed as Reddit Feed (splash.html)
    participant Game as Expanded Yard (game.html)
    participant API as Devvit Hono Server (index.cjs)
    participant Redis as Devvit Redis
    participant Reddit as Reddit API (asUser / App)

    Feed->>API: GET /api/init (day #, deadliest tile, crash rate %)
    API->>Redis: HGETALL sy:hm:daily:YYYY-MM-DD + ZRANGE leaderboard
    API-->>Feed: Live crash hook ("71 crashes · Deadliest tile C3")
    Feed->>Game: requestExpandedMode(e, 'game')
    Game->>Game: Drag rails -> ▶ DISPATCH (60fps deterministic tick sim)
    alt Trains Collide
        Game->>API: POST /api/crash { coord: "D3" }
        API->>Redis: HINCRBY sy:hm:{scope} D3 1
        API-->>Game: Updated Crash Heatmap + social callout
    else All 3 Lines Clean Dispatch
        Game->>API: POST /api/complete { totalScore, totalCrashes }
        API->>Redis: ZADD leaderboard + update consecutive UTC streak
        API-->>Game: Rank, percentile beaten & streak
        Game->>API: POST /api/share-comment (1-click spoiler-free card)
        API->>Reddit: reddit.submitComment (asUser)
    end
```

---

## How the Daily Reset & 365-Day Mathematical Proof Works

- Every day at `00:00 UTC`, `generateDailyBundle(YYYY-MM-DD)` seeds a deterministic Mulberry32 PRNG from the UTC calendar date and selects 3 escalating trap archetypes transformed across 8 dihedral board symmetries (`rotations + mirrors`) plus non-blocking scenic rock formations.
- **Zero unsolvable puzzles & zero boring puzzles:** Our automated test suite mathematically simulates **all 365 days × 3 lines = 1,095 daily puzzles of 2026**, asserting that:
  1. Laying the obvious straight rails **ALWAYS triggers a timing `COLLISION`** (`1,095 / 1,095`), AND
  2. The verified detour solution **ALWAYS achieves `WIN` within `parTracks`** (`1,095 / 1,095`).

---

## Tech Stack

- **Platform:** Reddit Devvit Web (`@devvit/web@0.15.6`, `devvit@0.15.6`, `devvit.json` v1 schema)
- **Frontend:** React 19 + TypeScript + Vite 6 (inline `splash.html` + expanded `game.html`), pure crisp SVG railway canvas, zero-asset Web Audio API synthesizer
- **Backend:** Hono + `@hono/node-server` bundled to `dist/server/index.cjs` via `esbuild`
- **Persistence:** Devvit Redis (`ZSET` leaderboards, `HASH` crash heatmaps, `HASH` user streaks, `KV` UGC custom traps)
- **Testing:** Node 22 native test runner (`node --test`) — zero external test dependencies

---

## Local Development, Testing & Devvit Deployment

```bash
# 1. Install dependencies
npm install

# 2. Run strict client + server TypeScript checks
npm run typecheck

# 3. Run all 16 unit, edge-case, Redis API & 365-day mathematical proof tests
npm test

# 4. Build Devvit client (dist/client) & server bundle (dist/server/index.cjs)
npm run build

# 5. Play locally in your browser (with seeded in-memory Redis telemetry)
npm run dev:local
# -> Open http://127.0.0.1:4173/splash.html or http://127.0.0.1:4173/game.html

# 6. Upload privately to Reddit Devvit & playtest on your test subreddit (<200 members)
npx devvit login
npx devvit upload
npx devvit playtest <your_test_subreddit>
```

> **Hackathon Compliance Note:** Per Reddit's Game of the Day Hackathon rules, run `npx devvit upload` (do **not** run `devvit publish` for public directory review during judging) and link your public test subreddit post on Devpost.

---

## Automated Test Suite

Run `npm test` to verify **16/16 tests** covering:
- Every straight, curve, diamond crossing (`┼`), and derail transition
- Simultaneous same-tile `COLLISION`, opposing `HEAD_ON` edge swap, `DERAIL`, `WRONG_STATION`, and `TIMEOUT_LOOP` edge cases
- Tight `NEAR-MISS` detection and deterministic Gold/Silver/Bronze scoring
- **365-day × 3-line (1,095 puzzles) mathematical proof** of both trap collision and verified solvability
- Anti-troll UGC custom trap validator (rejects unsolvable/malformed maps server-side)
- Redis Crash Heatmap `HINCRBY`, consecutive-day & skipped-day streak rollovers, same-day replay high-score retention, spoiler-free comment fallback, Devvit internal endpoints (mod menu, install trigger, daily cron), and `devvit.json` manifest compliance.

---

*License: MIT · Built by Nicolas Garcia (NG Labs)*
