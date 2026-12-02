import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/server/app.ts';
import { MemoryRedis } from '../src/server/store.ts';
import { generateDailyBundle } from '../src/shared/daily.ts';

function makeTestApp(initialDate = '2026-12-02T12:00:00Z') {
  const redis = new MemoryRedis();
  let currentDate = new Date(initialDate);
  let currentPostId = 't3_daily_1';
  let currentUser = 'nicolas_tester';
  let failComments = false;
  const submittedComments: Array<{ id: string; text: string }> = [];
  const createdPosts: Array<{ id: string; title: string }> = [];

  const app = createApp({
    redis,
    reddit: {
      getCurrentUsername: async () => currentUser,
      submitComment: async ({ id, text }) => {
        if (failComments) throw new Error('User declined comment scope');
        submittedComments.push({ id, text });
        return { id: `t1_${submittedComments.length}` };
      },
      submitCustomPost: async ({ title }) => {
        const id = `t3_new_${createdPosts.length + 1}`;
        createdPosts.push({ id, title });
        return { id };
      },
    },
    getContext: () => ({ postId: currentPostId, subredditName: 'SwitchyardDaily' }),
    now: () => currentDate,
  });

  return {
    app,
    redis,
    setDate: (iso: string) => { currentDate = new Date(iso); },
    setPostId: (id: string) => { currentPostId = id; },
    setUser: (u: string) => { currentUser = u; },
    setFailComments: (v: boolean) => { failComments = v; },
    submittedComments,
    createdPosts,
  };
}

test('API /api/init & /api/crash track Redis Crash Heatmap accurately and reject invalid coords', async () => {
  const { app } = makeTestApp();

  const badJson = await app.request('/api/crash', { method: 'POST', body: '{bad' });
  assert.equal(badJson.status, 400);

  const badCoord = await app.request('/api/crash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ coord: 'Z9' }),
  });
  assert.equal(badCoord.status, 400);

  // Record 2 crashes on C3 and 1 on D4
  for (const coord of ['c3', 'C3', 'D4']) {
    const res = await app.request('/api/crash', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coord }),
    });
    assert.equal(res.status, 200);
  }

  const initRes = await app.request('/api/init');
  assert.equal(initRes.status, 200);
  const data = await initRes.json();
  assert.equal(data.heatmap.totalCrashes, 3);
  assert.equal(data.heatmap.topCoord, 'C3');
  assert.equal(data.heatmap.topSharePct, 67);
  assert.equal(data.subreddit, 'SwitchyardDaily');
});

test('API /api/complete manages streaks across consecutive days, same-day replays, skipped days, and score guards', async () => {
  const { app, setDate, setUser } = makeTestApp('2026-12-01T15:00:00Z');

  // Reject out-of-bounds scores
  const badScore = await app.request('/api/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ totalScore: 9999 }),
  });
  assert.equal(badScore.status, 400);

  // Day 1 completion -> streak 1
  const d1 = await (
    await app.request('/api/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totalScore: 2600, totalCrashes: 2 }),
    })
  ).json();
  assert.equal(d1.streak, 1);
  assert.equal(d1.bestToday, 2600);

  // Same-day replay with LOWER score keeps higher score and does NOT double-increment streak
  const d1Replay = await (
    await app.request('/api/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totalScore: 2100, totalCrashes: 4 }),
    })
  ).json();
  assert.equal(d1Replay.streak, 1);
  assert.equal(d1Replay.bestToday, 2600);

  // Consecutive Day 2 completion -> streak 2
  setDate('2026-12-02T10:00:00Z');
  const d2 = await (
    await app.request('/api/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totalScore: 2900, totalCrashes: 0 }),
    })
  ).json();
  assert.equal(d2.streak, 2);
  assert.equal(d2.bestStreak, 2);

  // Another player on Day 2 -> verify leaderboard sorting & percentile
  setUser('rival_player');
  const rival = await (
    await app.request('/api/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totalScore: 2400, totalCrashes: 3 }),
    })
  ).json();
  assert.equal(rival.leaderboard[0].username, 'nicolas_tester');
  assert.equal(rival.leaderboard[1].username, 'rival_player');

  // Skipped 2 days (Dec 5) -> streak resets to 1, bestStreak stays 2
  setUser('nicolas_tester');
  setDate('2026-12-05T10:00:00Z');
  const d5 = await (
    await app.request('/api/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ totalScore: 2750, totalCrashes: 1 }),
    })
  ).json();
  assert.equal(d5.streak, 1);
  assert.equal(d5.bestStreak, 2);
});

test('API /api/share-comment posts spoiler-free markdown and handles comment API errors gracefully', async () => {
  const { app, submittedComments, setFailComments } = makeTestApp();

  const empty = await app.request('/api/share-comment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ results: [], totalScore: 0 }),
  });
  assert.equal(empty.status, 400);

  const okRes = await (
    await app.request('/api/share-comment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        totalScore: 2880,
        streak: 3,
        results: [
          { lineIndex: 0, crashes: 1, tracksUsed: 10, parTracks: 10, nearMisses: 1, hintsUsed: 0, score: 985, medal: 'GOLD' },
        ],
      }),
    })
  ).json();
  assert.equal(okRes.ok, true);
  assert.equal(submittedComments.length, 1);
  assert.match(submittedComments[0].text, /CLEAN DISPATCH/);

  // Graceful fallback if Reddit permission fails
  setFailComments(true);
  const fallback = await (
    await app.request('/api/share-comment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        totalScore: 2880,
        streak: 3,
        results: [
          { lineIndex: 0, crashes: 1, tracksUsed: 10, parTracks: 10, nearMisses: 1, hintsUsed: 0, score: 985, medal: 'GOLD' },
        ],
      }),
    })
  ).json();
  assert.equal(fallback.ok, false);
  assert.match(fallback.markdown, /SWITCHYARD/);
});

test('API /api/ugc/publish rejects unsolvable traps, publishes verified traps, and serves them on /api/init', async () => {
  const { app, setPostId, createdPosts } = makeTestApp();
  const sampleLine = generateDailyBundle('2026-12-02').lines[0];

  // Unsolvable troll attempt rejected server-side
  const rejected = await app.request('/api/ugc/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level: sampleLine, solutionTracks: {} }),
  });
  assert.equal(rejected.status, 400);

  // Verified trap accepted and persisted to new postId
  const published = await (
    await app.request('/api/ugc/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        level: { ...sampleLine, title: 'Subreddit Killer C3' },
        solutionTracks: sampleLine.solutionTracks,
      }),
    })
  ).json();
  assert.equal(published.ok, true);
  assert.equal(createdPosts.length, 1);

  // Opening /api/init on the new postId loads the custom UGC trap
  setPostId(published.postId);
  const ugcInit = await (await app.request('/api/init')).json();
  assert.equal(ugcInit.customLevel.title, 'Subreddit Killer C3');
  assert.equal(ugcInit.customLevel.author, 'nicolas_tester');
});

test('Devvit internal endpoints (mod menu, install trigger, daily cron scheduler) create posts cleanly', async () => {
  const { app, createdPosts } = makeTestApp();

  const menuRes = await app.request('/internal/menu/post-create', { method: 'POST' });
  assert.equal(menuRes.status, 200);
  const menuJson = await menuRes.json();
  assert.match(menuJson.navigateTo, /reddit\.com\/r\/SwitchyardDaily\/comments\//);

  const installRes = await app.request('/internal/triggers/on-app-install', { method: 'POST' });
  assert.equal(installRes.status, 200);

  const schedRes = await app.request('/internal/scheduler/daily-dispatch', { method: 'POST' });
  assert.equal(schedRes.status, 200);

  assert.equal(createdPosts.length, 3);
});

test('Devvit manifest & hackathon compliance check (devvit.json schema, splash, scheduler, permissions)', () => {
  const root = path.resolve(process.cwd(), 'exp6-switchyard');
  const manifestPath = fs.existsSync(path.join(root, 'devvit.json'))
    ? path.join(root, 'devvit.json')
    : path.resolve(process.cwd(), 'devvit.json');

  const cfg = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  assert.equal(cfg.post.entrypoints.default.inline, true);
  assert.equal(cfg.post.entrypoints.default.entry, 'splash.html');
  assert.equal(cfg.post.entrypoints.game.entry, 'game.html');
  assert.equal(cfg.server.entry, 'index.cjs');
  assert.equal(cfg.permissions.reddit.enable, true);
  assert.equal(cfg.permissions.reddit.scope, 'user');
  assert.equal(cfg.scheduler.tasks['daily-dispatch'].cron, '0 0 * * *');
});
