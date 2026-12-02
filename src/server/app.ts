import { Hono } from 'hono';
import { getDayNumber, getUtcDateKey, validateCustomLevel } from '../shared/daily.ts';
import { buildSpoilerFreeComment } from '../shared/share.ts';
import type {
  CrashHeatmapData,
  InitPayload,
  LeaderboardEntry,
  LevelSpec,
  LineResultRecord,
  TrackType,
} from '../shared/types.ts';
import type { RedisLike, ServerDeps } from './store.ts';

function previousUtcDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) - 86_400_000);
  return dt.toISOString().slice(0, 10);
}

async function readHeatmap(redis: RedisLike, scopeKey: string): Promise<CrashHeatmapData> {
  const raw = await redis.hGetAll(`sy:hm:${scopeKey}`);
  const tiles: Record<string, number> = {};
  let totalCrashes = 0;
  let topCoord: string | null = null;
  let topCount = 0;

  for (const [coord, countStr] of Object.entries(raw)) {
    const n = Number(countStr) || 0;
    if (n <= 0) continue;
    tiles[coord] = n;
    totalCrashes += n;
    if (n > topCount) {
      topCount = n;
      topCoord = coord;
    }
  }

  return {
    totalCrashes,
    topCoord,
    topSharePct: totalCrashes > 0 ? Math.round((topCount / totalCrashes) * 100) : 0,
    tiles,
  };
}

async function readLeaderboard(redis: RedisLike, scopeKey: string): Promise<LeaderboardEntry[]> {
  const top = await redis.zRange(`sy:lb:${scopeKey}`, 0, 9, { by: 'rank', reverse: true });
  const crashMap = await redis.hGetAll(`sy:uc:${scopeKey}`);
  return top.map((entry, idx) => ({
    username: entry.member,
    score: Math.round(entry.score),
    crashes: Number(crashMap[entry.member] ?? '0') || 0,
    rank: idx + 1,
  }));
}

export function createApp(deps: ServerDeps): Hono {
  const app = new Hono();

  const getScope = async () => {
    const ctx = deps.getContext();
    const now = deps.now ? deps.now() : new Date();
    const dateKey = getUtcDateKey(now);
    const dayNumber = getDayNumber(dateKey);
    const customRaw = ctx.postId ? await deps.redis.get(`sy:custom:${ctx.postId}`) : null;
    let customLevel: LevelSpec | null = null;
    if (customRaw) {
      try {
        customLevel = JSON.parse(customRaw) as LevelSpec;
      } catch {
        customLevel = null;
      }
    }
    const scopeKey = customLevel ? `ugc:${ctx.postId}` : `daily:${dateKey}`;
    return { ctx, dateKey, dayNumber, customLevel, scopeKey };
  };

  app.get('/api/init', async (c) => {
    try {
      const { ctx, dateKey, dayNumber, customLevel, scopeKey } = await getScope();
      const rawUser = await deps.reddit.getCurrentUsername();
      const username = rawUser || 'rail_guest';
      let snoovatarUrl: string | undefined;
      if (rawUser && deps.reddit.getSnoovatarUrl) {
        try {
          snoovatarUrl = (await deps.reddit.getSnoovatarUrl(rawUser)) ?? undefined;
        } catch {
          snoovatarUrl = undefined;
        }
      }

      const [userStats, todayScore, leaderboard, heatmap, totalPlayersToday, crashUsersMap] =
        await Promise.all([
          deps.redis.hGetAll(`sy:user:${username}`),
          deps.redis.zScore(`sy:lb:${scopeKey}`, username),
          readLeaderboard(deps.redis, scopeKey),
          readHeatmap(deps.redis, scopeKey),
          deps.redis.zCard(`sy:lb:${scopeKey}`),
          deps.redis.hGetAll(`sy:uc:${scopeKey}`),
        ]);

      const crashUsersCount = Object.values(crashUsersMap).filter((v) => Number(v) > 0).length;
      const denom = Math.max(totalPlayersToday, crashUsersCount);
      const crashRatePct = denom > 0 ? Math.min(99, Math.round((crashUsersCount / denom) * 100)) : 68;

      const payload: InitPayload = {
        dateKey,
        dayNumber,
        subreddit: ctx.subredditName || 'SwitchyardDaily',
        postId: ctx.postId || 'local_post',
        username,
        snoovatarUrl,
        streak: Number(userStats.streak ?? '0') || 0,
        bestStreak: Number(userStats.bestStreak ?? '0') || 0,
        totalWins: Number(userStats.totalWins ?? '0') || 0,
        alreadyCompletedToday: todayScore !== undefined && todayScore !== null,
        todayBestScore: todayScore ? Math.round(todayScore) : 0,
        customLevel,
        leaderboard,
        heatmap,
        totalPlayersToday,
        crashRatePct,
      };

      return c.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Init failed';
      return c.json({ status: 'error', message: msg }, 500);
    }
  });

  app.post('/api/crash', async (c) => {
    let body: { coord?: string; lineIndex?: number; kind?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ status: 'error', message: 'Invalid JSON body' }, 400);
    }

    const coord = String(body.coord ?? '').toUpperCase().trim();
    if (!/^[A-F][1-6]$/.test(coord)) {
      return c.json({ status: 'error', message: 'Invalid rail coordinate (expected A1-F6)' }, 400);
    }

    const { scopeKey } = await getScope();
    const username = (await deps.reddit.getCurrentUsername()) || 'rail_guest';

    const tileCrashes = await deps.redis.hIncrBy(`sy:hm:${scopeKey}`, coord, 1);
    await deps.redis.hIncrBy(`sy:uc:${scopeKey}`, username, 1);
    const heatmap = await readHeatmap(deps.redis, scopeKey);

    return c.json({
      ok: true,
      coord,
      tileCrashes,
      heatmap,
      callout: `You joined ${tileCrashes} crash${tileCrashes === 1 ? '' : 'es'} at ${coord} today!`,
    });
  });

  app.post('/api/complete', async (c) => {
    let body: { totalScore?: number; totalCrashes?: number; results?: LineResultRecord[] };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ status: 'error', message: 'Invalid JSON body' }, 400);
    }

    const totalScore = Math.round(Number(body.totalScore));
    const totalCrashes = Math.max(0, Math.min(500, Math.round(Number(body.totalCrashes ?? 0))));
    if (!Number.isFinite(totalScore) || totalScore < 0 || totalScore > 3000) {
      return c.json({ status: 'error', message: 'Invalid totalScore (0-3000)' }, 400);
    }

    const { dateKey, scopeKey, customLevel } = await getScope();
    const username = (await deps.reddit.getCurrentUsername()) || 'rail_guest';

    // Update highest score in ZSET
    const existingScore = await deps.redis.zScore(`sy:lb:${scopeKey}`, username);
    const bestToday = Math.max(existingScore ?? 0, totalScore);
    await deps.redis.zAdd(`sy:lb:${scopeKey}`, { member: username, score: bestToday });
    if (totalCrashes > 0) {
      await deps.redis.hSet(`sy:uc:${scopeKey}`, { [username]: String(totalCrashes) });
    }

    // Update personal streak (daily mode only)
    const userKey = `sy:user:${username}`;
    const stats = await deps.redis.hGetAll(userKey);
    let streak = Number(stats.streak ?? '0') || 0;
    let bestStreak = Number(stats.bestStreak ?? '0') || 0;
    let totalWins = Number(stats.totalWins ?? '0') || 0;
    const lastDate = stats.lastDate ?? '';

    if (!customLevel) {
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
    } else {
      totalWins += 1;
      await deps.redis.hSet(userKey, { totalWins: String(totalWins) });
    }

    const [leaderboard, heatmap, allEntries] = await Promise.all([
      readLeaderboard(deps.redis, scopeKey),
      readHeatmap(deps.redis, scopeKey),
      deps.redis.zRange(`sy:lb:${scopeKey}`, 0, -1, { by: 'rank', reverse: false }),
    ]);

    const lowerCount = allEntries.filter((e) => e.score < bestToday).length;
    const percentileBeat =
      allEntries.length <= 1 ? 100 : Math.max(5, Math.round((lowerCount / (allEntries.length - 1)) * 100));

    return c.json({
      ok: true,
      bestToday,
      streak,
      bestStreak,
      totalWins,
      percentileBeat,
      totalPlayersToday: allEntries.length,
      leaderboard,
      heatmap,
    });
  });

  app.post('/api/share-comment', async (c) => {
    let body: { results?: LineResultRecord[]; totalScore?: number; streak?: number };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ status: 'error', message: 'Invalid JSON body' }, 400);
    }

    const results = Array.isArray(body.results) ? body.results : [];
    if (results.length === 0) {
      return c.json({ status: 'error', message: 'Complete at least one line before sharing' }, 400);
    }

    const { ctx, dayNumber, scopeKey, customLevel } = await getScope();
    const heatmap = await readHeatmap(deps.redis, scopeKey);
    const text = buildSpoilerFreeComment({
      dayNumber,
      subreddit: ctx.subredditName || 'SwitchyardDaily',
      results,
      totalScore: Math.round(Number(body.totalScore ?? 0)),
      streak: Math.max(1, Math.round(Number(body.streak ?? 1))),
      topCrashCoord: heatmap.topCoord,
      customTitle: customLevel?.title ?? null,
    });

    try {
      const comment = await deps.reddit.submitComment({ id: ctx.postId, text });
      return c.json({ ok: true, commentId: comment.id, markdown: text });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Comment failed';
      return c.json({ ok: false, error: msg, markdown: text }, 200);
    }
  });

  app.post('/api/ugc/publish', async (c) => {
    let body: { level?: Partial<LevelSpec>; solutionTracks?: Record<string, TrackType> };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ status: 'error', message: 'Invalid JSON body' }, 400);
    }

    const username = (await deps.reddit.getCurrentUsername()) || 'rail_guest';
    const check = validateCustomLevel(
      { ...(body.level ?? {}), author: username },
      body.solutionTracks ?? {}
    );
    if (!check.ok) {
      return c.json({ status: 'error', message: check.error }, 400);
    }

    const { ctx } = await getScope();
    const post = await deps.reddit.submitCustomPost({
      subredditName: ctx.subredditName || 'SwitchyardDaily',
      title: `🚂 SWITCHYARD Trap: "${check.sanitized.title}" by u/${username}`,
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
    return deps.reddit.submitCustomPost({
      subredditName: ctx.subredditName || 'SwitchyardDaily',
      title: `🚂 SWITCHYARD #${dayNumber} (${dateKey}) — Can you dispatch all 3 lines without crashing?`,
    });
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
