import { Hono } from 'hono';
import {
  generateDailyBundle,
  getDayNumber,
  getUtcDateKey,
  toPublicLevel,
  validateCustomLevel,
} from '../shared/daily.ts';
import { sanitizePlayerTracks, simulateDispatch } from '../shared/engine.ts';
import { buildSpoilerFreeComment } from '../shared/share.ts';
import type {
  CrashHeatmapData,
  InitPayload,
  LeaderboardEntry,
  LineResultRecord,
  PlayerProgressState,
  PublicLevelSpec,
  ServerDailyBundle,
  ServerLevelSpec,
  TrackType,
} from '../shared/types.ts';
import type { RedisLike, ServerDeps } from './store.ts';

// Process-level LRU cache for procedural daily bundles (~35ms first build, 0ms thereafter)
const bundleCache = new Map<string, ServerDailyBundle>();
function getCachedBundle(dateKey: string): ServerDailyBundle {
  const hit = bundleCache.get(dateKey);
  if (hit) return hit;
  const built = generateDailyBundle(dateKey);
  if (bundleCache.size >= 64) {
    const oldest = bundleCache.keys().next().value;
    if (oldest) bundleCache.delete(oldest);
  }
  bundleCache.set(dateKey, built);
  return built;
}

function previousUtcDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) - 86_400_000);
  return dt.toISOString().slice(0, 10);
}

const EMPTY_PROGRESS = (): PlayerProgressState => ({
  crashesByLine: {},
  hintsByLine: {},
  solvedByLine: {},
});

async function loadProgress(
  redis: RedisLike,
  scopeKey: string,
  username: string | null
): Promise<PlayerProgressState> {
  if (!username) return EMPTY_PROGRESS();
  const raw = await redis.get(`sy:prog:${scopeKey}:${username}`);
  if (!raw) return EMPTY_PROGRESS();
  try {
    const parsed = JSON.parse(raw) as Partial<PlayerProgressState>;
    return {
      crashesByLine: parsed.crashesByLine ?? {},
      hintsByLine: parsed.hintsByLine ?? {},
      solvedByLine: parsed.solvedByLine ?? {},
    };
  } catch {
    return EMPTY_PROGRESS();
  }
}

async function saveProgress(
  redis: RedisLike,
  scopeKey: string,
  username: string,
  prog: PlayerProgressState
): Promise<void> {
  await redis.set(`sy:prog:${scopeKey}:${username}`, JSON.stringify(prog));
}

/**
 * O(36) bounded read (at most 36 board coordinates A1..F6 exist in the hash).
 */
async function readHeatmap(redis: RedisLike, scopeKey: string): Promise<CrashHeatmapData> {
  const raw = await redis.hGetAll(`sy:hm:${scopeKey}`);
  const tiles: Record<string, number> = {};
  let totalCollisions = 0;
  let topCoord: string | null = null;
  let topCount = 0;

  for (const [coord, countStr] of Object.entries(raw)) {
    if (!/^[A-F][1-6]$/.test(coord)) continue;
    const n = Number(countStr) || 0;
    if (n <= 0) continue;
    tiles[coord] = n;
    totalCollisions += n;
    if (n > topCount) {
      topCount = n;
      topCoord = coord;
    }
  }

  return {
    totalCollisions,
    topCoord,
    topSharePct: totalCollisions > 0 ? Math.round((topCount / totalCollisions) * 100) : 0,
    tiles,
  };
}

/**
 * Strictly O(10) leaderboard fetch using ZRANGE(0, 9) + HMGET(top10Users) — never O(N)!
 */
async function readLeaderboard(redis: RedisLike, scopeKey: string): Promise<LeaderboardEntry[]> {
  const top = await redis.zRange(`sy:lb:${scopeKey}`, 0, 9, { by: 'rank', reverse: true });
  if (top.length === 0) return [];
  const members = top.map((e) => e.member);
  const crashesRaw = await redis.hMGet(`sy:crashes_sum:${scopeKey}`, members);
  return top.map((entry, idx) => ({
    username: entry.member,
    score: Math.round(entry.score),
    crashes: Number(crashesRaw[idx] ?? '0') || 0,
    rank: idx + 1,
  }));
}

export function createApp(deps: ServerDeps): Hono {
  const app = new Hono();

  /**
   * Resolves the exact puzzle bound to THIS Reddit post (`postData.dateKey` or `sy:post_meta:{postId}`),
   * so opening yesterday's post ALWAYS plays yesterday's puzzle and comments yesterday's #dayNumber!
   */
  const resolveScope = async () => {
    const ctx = deps.getContext();
    const now = deps.now ? deps.now() : new Date();
    const liveTodayKey = getUtcDateKey(now);

    // 1. Check if this post is a custom UGC Trap
    const customRaw = ctx.postId ? await deps.redis.get(`sy:custom:${ctx.postId}`) : null;
    if (customRaw) {
      try {
        const customServer = JSON.parse(customRaw) as ServerLevelSpec;
        return {
          ctx,
          liveTodayKey,
          dateKey: liveTodayKey,
          dayNumber: getDayNumber(liveTodayKey),
          isCustomPost: true,
          scopeKey: `ugc:${ctx.postId}`,
          serverLines: [customServer],
        };
      } catch {
        // fall through
      }
    }

    // 2. Resolve locked dateKey for this specific daily post
    let lockedDateKey = ctx.postData?.dateKey;
    if (!lockedDateKey && ctx.postId) {
      lockedDateKey = (await deps.redis.get(`sy:post_date:${ctx.postId}`)) ?? undefined;
    }
    const dateKey =
      lockedDateKey && /^\d{4}-\d{2}-\d{2}$/.test(lockedDateKey) ? lockedDateKey : liveTodayKey;

    const bundle = getCachedBundle(dateKey);
    return {
      ctx,
      liveTodayKey,
      dateKey: bundle.dateKey,
      dayNumber: bundle.dayNumber,
      isCustomPost: false,
      scopeKey: `daily:${bundle.dateKey}`,
      serverLines: bundle.lines as ServerLevelSpec[],
    };
  };

  app.get('/api/init', async (c) => {
    try {
      const { ctx, dateKey, dayNumber, isCustomPost, scopeKey, serverLines } = await resolveScope();
      const rawUser = await deps.reddit.getCurrentUsername();
      const username = rawUser && rawUser.trim() ? rawUser.trim() : null;
      let snoovatarUrl: string | undefined;
      if (username && deps.reddit.getSnoovatarUrl) {
        try {
          snoovatarUrl = (await deps.reddit.getSnoovatarUrl(username)) ?? undefined;
        } catch {
          snoovatarUrl = undefined;
        }
      }

      const [userStats, todayScore, progress, leaderboard, heatmap, totalPlayersToday, collisionUsersCount] =
        await Promise.all([
          username ? deps.redis.hGetAll(`sy:user:${username}`) : Promise.resolve({} as Record<string, string>),
          username ? deps.redis.zScore(`sy:lb:${scopeKey}`, username) : Promise.resolve(undefined),
          loadProgress(deps.redis, scopeKey, username),
          readLeaderboard(deps.redis, scopeKey),
          readHeatmap(deps.redis, scopeKey),
          deps.redis.zCard(`sy:lb:${scopeKey}`),
          deps.redis.hLen(`sy:uc:${scopeKey}`),
        ]);

      const payload: InitPayload = {
        dateKey,
        dayNumber,
        subreddit: ctx.subredditName || 'SwitchyardDaily',
        postId: ctx.postId || 'local_post',
        isAuthenticated: Boolean(username),
        username,
        snoovatarUrl,
        streak: Number(userStats.streak ?? '0') || 0,
        bestStreak: Number(userStats.bestStreak ?? '0') || 0,
        totalWins: Number(userStats.totalWins ?? '0') || 0,
        alreadyCompletedToday: todayScore !== undefined && todayScore !== null,
        todayBestScore: todayScore ? Math.round(todayScore) : 0,
        lines: serverLines.map(toPublicLevel),
        isCustomPost,
        progress,
        leaderboard,
        heatmap,
        totalPlayersToday,
        collisionUsersCount,
      };

      return c.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Init failed';
      return c.json({ status: 'error', message: msg }, 500);
    }
  });

  /**
   * 100% Server-Authoritative Dispatch Endpoint:
   *  - Re-simulates `tracks` against the server's locked level (never trusts client scores or crash coords!)
   *  - Logs ONLY real collisions (`COLLISION` / `HEAD_ON` / `GATE_CLOSED`), rate-limited via `hSetNX` (1 per user per line)
   *  - Persists per-line crash counters & solved lines in Redis so page reloads NEVER reset progress or allow flawless farming
   *  - Automatically finalizes leaderboard & streak in O(log N) once all sectors are solved!
   */
  app.post('/api/dispatch', async (c) => {
    let body: { lineIndex?: number; tracks?: Record<string, unknown> };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ status: 'error', message: 'Invalid JSON body' }, 400);
    }

    const { dateKey, isCustomPost, scopeKey, serverLines } = await resolveScope();
    const lineIndex = Number(body.lineIndex ?? 0);
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= serverLines.length) {
      return c.json({ status: 'error', message: 'Invalid lineIndex' }, 400);
    }

    const serverLevel = serverLines[lineIndex];
    const cleanTracks = sanitizePlayerTracks(serverLevel, body.tracks);
    const rawUser = await deps.reddit.getCurrentUsername();
    const username = rawUser && rawUser.trim() ? rawUser.trim() : null;

    const progress = await loadProgress(deps.redis, scopeKey, username);
    const priorCrashes = progress.crashesByLine[lineIndex] ?? 0;
    const hintsUsed = Object.keys(progress.hintsByLine[lineIndex] ?? {}).length;

    const sim = simulateDispatch(serverLevel, cleanTracks, {
      crashesBefore: priorCrashes,
      hintsUsed,
    });

    let callout: string | null = null;
    let runCompleted = false;
    let percentileBeat: number | null = null;
    let streak = 0;
    let bestStreak = 0;
    let totalWins = 0;

    if (sim.status !== 'WIN') {
      if (username && !progress.solvedByLine[lineIndex]) {
        progress.crashesByLine[lineIndex] = priorCrashes + 1;
        await saveProgress(deps.redis, scopeKey, username, progress);
      }

      // Honest Heatmap: ONLY count genuine train/gate collisions (never empty-board derails!)
      // Rate-limited atomically to 1 recorded heatmap mark per user per sector!
      const isRealCollision =
        sim.status === 'COLLISION' || sim.status === 'HEAD_ON' || sim.status === 'GATE_CLOSED';
      if (username && isRealCollision && sim.crash) {
        const firstForLine = await deps.redis.hSetNX(
          `sy:hm_once:${scopeKey}`,
          `${username}:L${lineIndex}`,
          sim.crash.coord
        );
        if (firstForLine === 1) {
          const tileCount = await deps.redis.hIncrBy(`sy:hm:${scopeKey}`, sim.crash.coord, 1);
          await deps.redis.hSetNX(`sy:uc:${scopeKey}`, username, '1');
          callout =
            tileCount > 1
              ? `${tileCount} dispatchers collided at ${sim.crash.coord} on this post!`
              : `First recorded collision at ${sim.crash.coord} on this post!`;
        }
      }
    } else if (username) {
      const prevSolved = progress.solvedByLine[lineIndex];
      const rec: LineResultRecord = {
        lineIndex,
        crashes: prevSolved ? prevSolved.crashes : priorCrashes,
        tracksUsed: sim.tracksUsed,
        parTracks: sim.parTracks,
        nearMisses: sim.nearMisses.length,
        hintsUsed,
        score: sim.score,
        medal: sim.medal === 'NONE' ? 'BRONZE' : sim.medal,
        solvedTracks: cleanTracks,
      };

      if (!prevSolved || rec.score > prevSolved.score) {
        progress.solvedByLine[lineIndex] = rec;
        await saveProgress(deps.redis, scopeKey, username, progress);
      }

      const allSolved = serverLines.every((_, idx) => Boolean(progress.solvedByLine[idx]));
      if (allSolved) {
        runCompleted = true;
        const ordered = serverLines.map((_, idx) => progress.solvedByLine[idx]);
        const totalScore = ordered.reduce((s, r) => s + r.score, 0);
        const totalCrashes = ordered.reduce((s, r) => s + r.crashes, 0);

        const prevBest = await deps.redis.zScore(`sy:lb:${scopeKey}`, username);
        if (prevBest === undefined || prevBest === null || totalScore > prevBest) {
          await deps.redis.zAdd(`sy:lb:${scopeKey}`, { member: username, score: totalScore });
          await deps.redis.hSet(`sy:crashes_sum:${scopeKey}`, { [username]: String(totalCrashes) });
        }

        // Update personal streak (daily posts only, anchored to the post's dateKey)
        const userKey = `sy:user:${username}`;
        const stats = await deps.redis.hGetAll(userKey);
        streak = Number(stats.streak ?? '0') || 0;
        bestStreak = Number(stats.bestStreak ?? '0') || 0;
        totalWins = Number(stats.totalWins ?? '0') || 0;
        const lastDate = stats.lastDate ?? '';

        if (!isCustomPost) {
          if (lastDate !== dateKey) {
            streak = lastDate === previousUtcDateKey(dateKey) ? streak + 1 : 1;
            bestStreak = Math.max(bestStreak, streak);
            totalWins += 1;
            await deps.redis.hSet(userKey, {
              streak: String(streak),
              bestStreak: String(bestStreak),
              totalWins: String(totalWins),
              lastDate: dateKey,
            });
          }
        } else if (prevBest === undefined || prevBest === null) {
          totalWins += 1;
          await deps.redis.hSet(userKey, { totalWins: String(totalWins) });
        }

        // O(log N) exact rank & percentile via ZRANK + ZCARD
        const [ascRank, card] = await Promise.all([
          deps.redis.zRank(`sy:lb:${scopeKey}`, username),
          deps.redis.zCard(`sy:lb:${scopeKey}`),
        ]);
        if (card <= 1) {
          percentileBeat = 100;
        } else if (ascRank !== undefined && ascRank !== null) {
          percentileBeat = Math.round((ascRank / (card - 1)) * 100);
        }
      }
    }

    const [heatmap, leaderboard, totalPlayersToday, collisionUsersCount] = await Promise.all([
      readHeatmap(deps.redis, scopeKey),
      readLeaderboard(deps.redis, scopeKey),
      deps.redis.zCard(`sy:lb:${scopeKey}`),
      deps.redis.hLen(`sy:uc:${scopeKey}`),
    ]);

    return c.json({
      ok: true,
      simulation: sim,
      progress,
      callout,
      runCompleted,
      percentileBeat,
      streak,
      bestStreak,
      totalWins,
      heatmap,
      leaderboard,
      totalPlayersToday,
      collisionUsersCount,
    });
  });

  /**
   * Server-Gated Hint Endpoint:
   * Reveals ONLY 1 missing rail from `serverLevel.solutionTracks` and permanently records the hint penalty in Redis!
   */
  app.post('/api/hint', async (c) => {
    let body: { lineIndex?: number; tracks?: Record<string, unknown> };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ status: 'error', message: 'Invalid JSON body' }, 400);
    }

    const { scopeKey, serverLines } = await resolveScope();
    const lineIndex = Number(body.lineIndex ?? 0);
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= serverLines.length) {
      return c.json({ status: 'error', message: 'Invalid lineIndex' }, 400);
    }

    const serverLevel = serverLines[lineIndex];
    const cleanTracks = sanitizePlayerTracks(serverLevel, body.tracks);
    const rawUser = await deps.reddit.getCurrentUsername();
    const username = rawUser && rawUser.trim() ? rawUser.trim() : null;
    const progress = await loadProgress(deps.redis, scopeKey, username);

    const lineHints = progress.hintsByLine[lineIndex] ?? {};
    let chosenKey: string | null = null;
    let chosenTrack: TrackType | null = null;

    for (const [k, solTrack] of Object.entries(serverLevel.solutionTracks)) {
      if (cleanTracks[k] !== solTrack) {
        chosenKey = k;
        chosenTrack = solTrack;
        break;
      }
    }

    if (!chosenKey || !chosenTrack) {
      return c.json({ ok: false, message: 'All solution rails are already placed!' }, 200);
    }

    lineHints[chosenKey] = chosenTrack;
    progress.hintsByLine[lineIndex] = lineHints;
    if (username) {
      await saveProgress(deps.redis, scopeKey, username, progress);
    }

    return c.json({
      ok: true,
      key: chosenKey,
      track: chosenTrack,
      hintsUsed: Object.keys(lineHints).length,
      progress,
    });
  });

  /**
   * Authoritative Spoiler-Free Comment Share:
   * Builds the scorecard strictly from server-verified `progress` in Redis, includes `u/username`,
   * and posts with `runAs: 'USER'`!
   */
  app.post('/api/share-comment', async (c) => {
    const rawUser = await deps.reddit.getCurrentUsername();
    const username = rawUser && rawUser.trim() ? rawUser.trim() : null;
    if (!username) {
      return c.json({ status: 'error', message: 'Sign in to Reddit to post your dispatch card.' }, 401);
    }

    const { ctx, dayNumber, scopeKey, serverLines, isCustomPost } = await resolveScope();
    const progress = await loadProgress(deps.redis, scopeKey, username);
    const solved = serverLines
      .map((_, idx) => progress.solvedByLine[idx])
      .filter((r): r is LineResultRecord => Boolean(r));

    if (solved.length === 0) {
      return c.json({ status: 'error', message: 'Solve at least one sector before sharing.' }, 400);
    }

    const [heatmap, userStats] = await Promise.all([
      readHeatmap(deps.redis, scopeKey),
      deps.redis.hGetAll(`sy:user:${username}`),
    ]);
    const totalScore = solved.reduce((s, r) => s + r.score, 0);
    const streak = Math.max(1, Number(userStats.streak ?? '1') || 1);

    const text = buildSpoilerFreeComment({
      username,
      dayNumber,
      subreddit: ctx.subredditName || 'SwitchyardDaily',
      results: solved,
      totalScore,
      streak,
      topCrashCoord: heatmap.topCoord,
      customTitle: isCustomPost ? serverLines[0].title : null,
    });

    try {
      const comment = await deps.reddit.submitComment({
        id: ctx.postId,
        text,
        runAs: 'USER',
      });
      return c.json({ ok: true, commentId: comment.id, markdown: text });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Comment failed';
      return c.json({ ok: false, error: msg, markdown: text }, 200);
    }
  });

  /**
   * Strict, Rate-Limited UGC Trap Publisher:
   *  - Requires authenticated Reddit user
   *  - Max 2 published traps per user per UTC day
   *  - Rejects trivial non-colliding levels, profanity, >10 blocks, or unsolved drafts
   *  - Stores `postData` atomically on `submitCustomPost`
   */
  app.post('/api/ugc/publish', async (c) => {
    const rawUser = await deps.reddit.getCurrentUsername();
    const username = rawUser && rawUser.trim() ? rawUser.trim() : null;
    if (!username) {
      return c.json({ status: 'error', message: 'Sign in to Reddit to publish community traps.' }, 401);
    }

    let body: { level?: Partial<PublicLevelSpec>; solutionTracks?: Record<string, unknown> };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ status: 'error', message: 'Invalid JSON body' }, 400);
    }

    const { ctx, liveTodayKey } = await resolveScope();
    const rlKey = `sy:ugc_rl:${liveTodayKey}:${username}`;
    const usedToday = Number((await deps.redis.get(rlKey)) ?? '0') || 0;
    if (usedToday >= 2) {
      return c.json(
        { status: 'error', message: 'Daily limit reached (max 2 published community traps per day).' },
        429
      );
    }

    const check = validateCustomLevel(
      { ...(body.level ?? {}), author: username },
      body.solutionTracks ?? {}
    );
    if (!check.ok) {
      return c.json({ status: 'error', message: check.error }, 400);
    }

    await deps.redis.incrBy(rlKey, 1);

    const post = await deps.reddit.submitCustomPost({
      subredditName: ctx.subredditName || 'SwitchyardDaily',
      title: `🚂 SWITCHYARD Trap: "${check.sanitized.title}" by u/${username}`,
      postData: {
        kind: 'ugc',
        author: username,
        title: check.sanitized.title,
      },
    });

    await deps.redis.set(`sy:custom:${post.id}`, JSON.stringify(check.sanitized));

    return c.json({
      ok: true,
      postId: post.id,
      parTracks: check.parTracks,
      url: `https://reddit.com/r/${ctx.subredditName || 'SwitchyardDaily'}/comments/${post.id}`,
    });
  });

  // Devvit Internal Routes: Mod Menu, Install Trigger, Daily Cron Scheduler
  const postDaily = async () => {
    const ctx = deps.getContext();
    const now = deps.now ? deps.now() : new Date();
    const dateKey = getUtcDateKey(now);
    const dayNumber = getDayNumber(dateKey);
    const post = await deps.reddit.submitCustomPost({
      subredditName: ctx.subredditName || 'SwitchyardDaily',
      title: `🚂 SWITCHYARD #${dayNumber} (${dateKey}) — 3 Daily Rail Choreography Sectors`,
      postData: {
        kind: 'daily',
        dateKey,
        dayNumber,
      },
    });
    await deps.redis.set(`sy:post_date:${post.id}`, dateKey);
    return post;
  };

  app.post('/internal/menu/post-create', async (c) => {
    try {
      const ctx = deps.getContext();
      const post = await postDaily();
      return c.json({
        navigateTo: `https://reddit.com/r/${ctx.subredditName}/comments/${post.id}`,
      });
    } catch (err) {
      return c.json({ showToast: `Failed to create Switchyard post: ${String(err)}` }, 400);
    }
  });

  app.post('/internal/triggers/on-app-install', async (c) => {
    try {
      const post = await postDaily();
      return c.json({ status: 'success', message: `Created Switchyard Daily post ${post.id}` });
    } catch (err) {
      return c.json({ status: 'error', message: String(err) }, 400);
    }
  });

  app.post('/internal/scheduler/daily-dispatch', async (c) => {
    try {
      const post = await postDaily();
      return c.json({ status: 'success', postId: post.id });
    } catch (err) {
      return c.json({ status: 'error', message: String(err) }, 500);
    }
  });

  return app;
}
