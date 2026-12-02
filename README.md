<p align="left">
  <img src="./docs/switchyard-logo.svg" alt="SWITCHYARD Daily Logo" width="460" />
</p>

# SWITCHYARD Daily v2 — Multi-Mechanic Rail Choreography Puzzle for Reddit

[![CI — SWITCHYARD Tests & Devvit Build](https://github.com/Nicolas6879/switchyard/actions/workflows/ci.yml/badge.svg)](https://github.com/Nicolas6879/switchyard/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/Reddit-Devvit%20Web%20v0.15-FF4500)](https://developers.reddit.com)
[![Storage](https://img.shields.io/badge/Server-100%25%20Authoritative%20Redis-16233B)](https://developers.reddit.com/docs/capabilities/server/redis)
[![Variety](https://img.shields.io/badge/Procedural%20Proof-907%20Unique%20Core%20Boards%20%2F%20Year-0D8A61)](#procedural-solver--canonical-uniqueness-proof)

> **Built for Reddit's "Game of the Day" Hackathon 2026 (`redditgameofday2026`)**
> **100% Native Devvit Web (`splash.html` + `game.html` + Authoritative Hono Server + Devvit Redis + Daily Cron Scheduler) · Zero External Servers · Zero Client-Side Solution Spoilers**

---

## Live Product Preview

### 1. Desktop & Mobile-First Dispatch Yard (`game.html`)
> Tactile 6×6 railway blueprint with drag-to-lay auto-curving, striped hazard barricades, escalating daily signal mechanics, in-board floating result toast (zero scroll required on `390×760` mobile), and an honest server-verified Collision Heatmap.

![SWITCHYARD Gameplay and Collision Heatmap](./docs/screenshot-gameplay-crash.png)

### 2. Pure CSS Inline Reddit Feed Splash (`splash.html`)
> Zero-JS-timer GPU CSS animation inside the Reddit feed, showing honest live post telemetry (`0` fake fallback stats) and launching expanded gameplay via `requestExpandedMode(e, 'game')`.

![SWITCHYARD Inline Reddit Feed Splash Screen](./docs/screenshot-inline-splash.png)

---

## 5 Escalating Railway Mechanics (3-Second Controls, Deep Emergent Choreography)

Players only ever **drag across tiles** (or tap to rotate)—yet each daily 3-sector run escalates from a fast 15-second crossing into multi-train co-op choreography:

1. **Diamond Crossings (`┼`):** Perpendicular rails merge automatically—trains pass straight through, so arrival tick order decides near-miss vs. collision.
2. **Staggered Departures (`T+1` / `T+2`):** Delayed depots hold their locomotive for `N` ticks before launch, flipping intuitive distance symmetry on its head.
3. **Cargo Checkpoints (`★`):** Matching locomotives must visit their `★` platform *before* entering their terminal ring.
4. **Linked Signal Gates (`PAD` → `LOCKED`):** One locomotive must roll across the brass `PAD` sensor on or before the tick another locomotive reaches the `LOCKED` barrier!
5. **Auto-Flip Mechanical Switches (`FLIP`):** Fixed turntable tiles toggle to their dashed alternate rail *every time a train crosses them*—so arrival order at the switch routes each train onto a different branch.

---

## Built Honesty-First for Reddit Communities (100% Server-Authoritative)

- **Zero Client-Side Spoilers or Score Spoofing:** `solutionTracks` never leave the server (`toPublicLevel` strips all witness routes, and the client bundle never imports the generator). `POST /api/dispatch` re-simulates every submitted rail map on the server, persists attempts and hints in Redis (`sy:prog:{scope}:{user}`) so reloading never resets crash/hint penalties, and computes leaderboard scores 100% server-side.
- **Honest Collision-Only Heatmap (`hSetNX` + `HINCRBY`):** Empty-board derails never count. Only genuine server-verified train/gate collisions (`COLLISION`, `HEAD_ON`, `GATE_CLOSED`) are recorded—capped atomically at 1 per user per sector so no single user can skew the map.
- **Post-Bound Daily Puzzles (`postData.dateKey`):** Every scheduled or mod-created post locks its own UTC `dateKey` inside `postData` and Redis (`sy:post_date:{postId}`). Opening Post #335 next week still plays #335 and comments `#335` on that thread.
- **Real User Attribution (`runAs: 'USER'`):** 1-click spoiler-free comment sharing posts directly from the player's Reddit account (`u/username`) and is generated strictly from server-verified Redis progress.
- **Moderated, Anti-Trivial UGC Trap Builder:** Logged-in Redditors (rate-limited to 2/day) can design custom traps—the server verifies both that a valid solution exists *and* that naive shortest paths collide/fail before creating a new Interactive Post.
- **O(1) / O(log N) Redis Scaling:** Uses `ZCARD`, `ZRANK`, `HLEN`, and `HMGET(top10)`—zero unbounded `HGETALL` or `ZRANGE(0, -1)` scans across user tables.

---

## System Architecture

![SWITCHYARD Devvit Web Architecture](./docs/switchyard-architecture.svg)

```mermaid
sequenceDiagram
    participant Feed as Reddit Feed (splash.html · CSS GPU)
    participant Game as Expanded Yard (game.html · 390px–1440px)
    participant API as Authoritative Hono Server (index.cjs)
    participant Redis as Devvit Redis (O(1) / O(log N))
    participant Reddit as Reddit API (runAs: USER)

    Feed->>API: GET /api/init (reads postData.dateKey)
    API->>Redis: ZRANGE top10 + HLEN collisions + user progress
    API-->>Feed: Public levels (0 solutionTracks) + honest live stats
    Feed->>Game: requestExpandedMode(e, 'game')
    Game->>API: POST /api/dispatch { lineIndex, tracks }
    API->>API: Server re-simulates ticks, switches, gates & checkpoints
    API->>Redis: Persist attempts/solve + hSetNX verified collision heatmap
    API-->>Game: Verified result, rank percentile (ZRANK) & streak
    Game->>API: POST /api/share-comment
    API->>Reddit: submitComment({ runAs: 'USER' }) with server-built card
```

---

## Procedural Solver & Canonical Uniqueness Proof

Unlike template-based daily games, `src/shared/daily.ts` uses **seeded procedural rejection-sampling backed by a bounded DFS multi-train path solver (`findCandidatePaths`)**:
- Every generated sector verifies that naive shortest paths fail (`COLLISION`, `HEAD_ON`, `GATE_CLOSED`, or switch diversion) and computes the minimum-rail winning witness (`parTracks`).
- **Audited across all 365 days of 2026 (`1,095` sectors) in `npm test`:**
  - **1,095 / 1,095** sectors mathematically proven solvable within `parTracks` and `budget`
  - **907 dihedral-unique core station/mechanic configurations** (even modulo all 8 board rotations/reflections *and* ignoring barricades completely!)
  - **1,094 / 1,095** unique full canonical boards.

---

## Local Development, Testing & Devvit Upload

```bash
# 1. Clean install (zero parent workspace dependencies)
npm ci

# 2. Strict client + server TypeScript check
npm run typecheck

# 3. Run all unit, 365-day canonical variety & red-team anti-cheat tests
npm test

# 4. Build Devvit client (dist/client) & server bundle (dist/server/index.cjs)
npm run build

# 5. Play locally in browser (clean zero-state in-memory Redis)
npm run dev:local
# -> http://127.0.0.1:4173/splash.html & http://127.0.0.1:4173/game.html

# 6. Upload privately to Reddit Devvit (do NOT run `devvit publish` during judging)
npx devvit login
npx devvit upload
npx devvit install r/<your_public_test_subreddit>
```

---

*License: MIT · Built by Nicolas Garcia (NG Labs)*
