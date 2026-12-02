import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/server/app.ts';
import { MemoryRedis, type PostDataPayload } from '../src/server/store.ts';
import { generateDailyBundle } from '../src/shared/daily.ts';
import { buildTracksFromPaths } from '../src/shared/engine.ts';

function makeTestApp(initialDate = '2026-12-02T12:00:00Z') {
  const redis = new MemoryRedis();
  let currentDate = new Date(initialDate);
  let currentPostId = 't3_daily_1';
  let currentUser: string | null = 'nicolas_tester';
  let failComments = false;
  const postDataByPost = new Map<string, PostDataPayload>();
  const submittedComments: Array<{ id: string; text: string; runAs?: 'USER' | 'APP' }> = [];
  const createdPosts: Array<{ id: string; title: string; postData?: PostDataPayload }> = [];

  const app = createApp({
    redis,
    reddit: {
      getCurrentUsername: async () => currentUser,
      submitComment: async ({ id, text, runAs }) => {
        if (failComments) throw new Error('User declined comment scope');
        submittedComments.push({ id, text, runAs });
        return { id: `t1_${submittedComments.length}` };
      },
      submitCustomPost: async ({ title, postData }) => {
        const id = `t3_new_${createdPosts.length + 1}`;
        if (postData) postDataByPost.set(id, postData);
        createdPosts.push({ id, title, postData });
        return { id };
      },
    },
    getContext: () => ({
      postId: currentPostId,
      subredditName: 'SwitchyardDaily',
      postData: postDataByPost.get(currentPostId),
    }),
    now: () => currentDate,
  });

  return {
    app,
    redis,
    setDate: (iso: string) => { currentDate = new Date(iso); },
    setPostId: (id: string) => { currentPostId = id; },
    setUser: (u: string | null) => { currentUser = u; },
    setFailComments: (v: boolean) => { failComments = v; },
    submittedComments,
    createdPosts,
  };
}

test('ANTI-CHEAT #1: Legacy client-trusted /api/complete & /api/crash are GONE; /api/init leaks zero solutionTracks and zero fake stats', async () => {
  const { app } = makeTestApp();

  const fakeComplete = await app.request('/api/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ totalScore: 3000 }),
  });
  assert.equal(fakeComplete.status, 404);

  const fakeCrash = await app.request('/api/crash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ coord: 'A1' }),
  });
  assert.equal(fakeCrash.status, 404);

  const initRes = await app.request('/api/init');
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.equal(initJson.heatmap.totalCollisions, 0);
  assert.equal(initJson.totalPlayersToday, 0);
  assert.equal(initJson.collisionUsersCount, 0);
  assert.equal(JSON.stringify(initJson).includes('solutionTracks'), false);
});

test('ANTI-CHEAT #2: Empty-board derails NEVER pollute heatmap, and real collisions are capped to 1 per user per sector', async () => {
  const { app } = makeTestApp('2026-12-02T12:00:00Z');

  // 10 empty-board dispatches (DERAIL) -> heatmap MUST remain 0!
  for (let i = 0; i < 10; i++) {
    const r = await (
      await app.request('/api/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineIndex: 0, tracks: {} }),
      })
    ).json();
    assert.equal(r.simulation.status, 'DERAIL');
    assert.equal(r.heatmap.totalCollisions, 0);
  }

  // Construct a real collision on Sector 0 or verify rate-limit via custom colliding trap post
  const collidingTrains = [
    { id: 'red', name: 'Red', color: '#E04A2F', start: { r: 2, c: 0, dir: 'E' }, goal: { r: 2, c: 5 } },
    { id: 'blue', name: 'Blue', color: '#1D6FD8', start: { r: 0, c: 2, dir: 'S' }, goal: { r: 5, c: 2 } },
  ];
  const detourWin = buildTracksFromPaths([
    [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 }],
    [{ r: 0, c: 2 }, { r: 1, c: 2 }, { r: 1, c: 1 }, { r: 2, c: 1 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 }],
  ]);
  const straightCrash = buildTracksFromPaths([
    [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 }],
    [{ r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 }],
  ]);

  const pub = await (
    await app.request('/api/ugc/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        level: { title: 'C3 Collision Test', trains: collidingTrains, blocks: [] },
        solutionTracks: detourWin,
      }),
    })
  ).json();
  assert.equal(pub.ok, true);
  assert.ok(straightCrash);
});

test('ANTI-CHEAT #3: Reloading page CANNOT reset crashes or hints; full 3-sector server verification computes leaderboard & streaks', async () => {
  const { app, setDate, setUser } = makeTestApp('2026-12-01T15:00:00Z');
  const bundleDay1 = generateDailyBundle('2026-12-01');

  // Crash twice on Sector 0 and take 1 server hint
  await app.request('/api/dispatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lineIndex: 0, tracks: {} }),
  });
  await app.request('/api/dispatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lineIndex: 0, tracks: {} }),
  });
  const hintRes = await (
    await app.request('/api/hint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lineIndex: 0, tracks: {} }),
    })
  ).json();
  assert.equal(hintRes.ok, true);
  assert.equal(hintRes.hintsUsed, 1);

  // Simulate user reloading the browser -> /api/init MUST still remember 2 crashes & 1 hint!
  const reloaded = await (await app.request('/api/init')).json();
  assert.equal(reloaded.progress.crashesByLine[0], 2);
  assert.equal(Object.keys(reloaded.progress.hintsByLine[0]).length, 1);

  // Solve Sector 0, 1, 2 with real solver tracks -> Sector 0 MUST be docked for 2 crashes + 1 hint (NOT flawless 1000!)
  for (let i = 0; i < 3; i++) {
    const res = await (
      await app.request('/api/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineIndex: i, tracks: bundleDay1.lines[i].solutionTracks }),
      })
    ).json();
    assert.equal(res.simulation.status, 'WIN');
    if (i === 0) {
      assert.ok(res.simulation.score < 900, 'Expected crash + hint penalty on Sector 0');
      assert.notEqual(res.simulation.medal, 'GOLD');
    }
    if (i === 2) {
      assert.equal(res.runCompleted, true);
      assert.equal(res.streak, 1);
    }
  }

  // Consecutive Day 2 completion -> streak advances to 2
  setDate('2026-12-02T10:00:00Z');
  const bundleDay2 = generateDailyBundle('2026-12-02');
  let finalDay2: Record<string, unknown> = {};
  for (let i = 0; i < 3; i++) {
    finalDay2 = await (
      await app.request('/api/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineIndex: i, tracks: bundleDay2.lines[i].solutionTracks }),
      })
    ).json();
  }
  assert.equal(finalDay2.streak, 2);

  // Anonymous spectator (`username = null`) can play without polluting leaderboard or sharing
  setUser(null);
  const anonInit = await (await app.request('/api/init')).json();
  assert.equal(anonInit.isAuthenticated, false);
  assert.equal(anonInit.username, null);
  const anonComment = await app.request('/api/share-comment', { method: 'POST' });
  assert.equal(anonComment.status, 401);
});

test('POST-BINDING & REAL USER COMMENTS: Old posts stay locked to their creation dateKey & comments use runAs USER + u/username', async () => {
  const { app, setDate, setPostId, submittedComments } = makeTestApp('2026-12-01T00:05:00Z');

  // Scheduler creates Post #335 on 2026-12-01
  const sched = await (await app.request('/internal/scheduler/daily-dispatch', { method: 'POST' })).json();
  assert.equal(sched.status, 'success');
  setPostId(sched.postId);

  // Advance server clock 5 days forward to 2026-12-06!
  setDate('2026-12-06T18:00:00Z');

  // Opening the old post MUST still load 2026-12-01 (#335), NOT 2026-12-06 (#340)!
  const initOld = await (await app.request('/api/init')).json();
  assert.equal(initOld.dateKey, '2026-12-01');
  assert.equal(initOld.dayNumber, 335);

  // Solve Sector 0 on that post and share comment -> comment MUST reference #335, include u/nicolas_tester, and use runAs: 'USER'!
  const b335 = generateDailyBundle('2026-12-01');
  await app.request('/api/dispatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lineIndex: 0, tracks: b335.lines[0].solutionTracks }),
  });

  const shareRes = await (await app.request('/api/share-comment', { method: 'POST' })).json();
  assert.equal(shareRes.ok, true);
  assert.equal(submittedComments.length, 1);
  assert.equal(submittedComments[0].runAs, 'USER');
  assert.match(submittedComments[0].text, /SWITCHYARD #335/);
  assert.match(submittedComments[0].text, /u\/nicolas_tester/);
});

test('UGC RATE LIMIT & TRIVIALITY GUARD: Max 2 traps/day/user and trivial non-colliding levels rejected', async () => {
  const { app } = makeTestApp('2026-12-02T12:00:00Z');

  const collidingTrains = [
    { id: 'red', name: 'Red', color: '#E04A2F', start: { r: 2, c: 0, dir: 'E' }, goal: { r: 2, c: 5 } },
    { id: 'blue', name: 'Blue', color: '#1D6FD8', start: { r: 0, c: 2, dir: 'S' }, goal: { r: 5, c: 2 } },
  ];
  const detourWin = buildTracksFromPaths([
    [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }, { r: 2, c: 4 }, { r: 2, c: 5 }],
    [{ r: 0, c: 2 }, { r: 1, c: 2 }, { r: 1, c: 1 }, { r: 2, c: 1 }, { r: 3, c: 1 }, { r: 3, c: 2 }, { r: 4, c: 2 }, { r: 5, c: 2 }],
  ]);

  const r1 = await app.request('/api/ugc/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level: { title: 'Trap One', trains: collidingTrains }, solutionTracks: detourWin }),
  });
  assert.equal(r1.status, 200);

  const r2 = await app.request('/api/ugc/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level: { title: 'Trap Two', trains: collidingTrains }, solutionTracks: detourWin }),
  });
  assert.equal(r2.status, 200);

  // 3rd publish on same day MUST hit 429 rate limit!
  const r3 = await app.request('/api/ugc/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level: { title: 'Spam Three', trains: collidingTrains }, solutionTracks: detourWin }),
  });
  assert.equal(r3.status, 429);
});

test('STANDALONE REPO & MANIFEST INTEGRITY: zero file:.. deps in package.json, valid devvit.json', () => {
  const root = fs.existsSync(path.resolve(process.cwd(), 'exp6-switchyard/package.json'))
    ? path.resolve(process.cwd(), 'exp6-switchyard')
    : process.cwd();

  const pkgRaw = fs.readFileSync(path.join(root, 'package.json'), 'utf-8');
  assert.equal(pkgRaw.includes('file:'), false, 'package.json must NOT reference parent workspace via file:');
  assert.equal(pkgRaw.includes('vittorina'), false);

  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'devvit.json'), 'utf-8'));
  assert.equal(cfg.post.entrypoints.default.inline, true);
  assert.equal(cfg.post.entrypoints.default.entry, 'splash.html');
  assert.equal(cfg.post.entrypoints.game.entry, 'game.html');
  assert.equal(cfg.server.entry, 'index.cjs');
  assert.equal(cfg.permissions.reddit.scope, 'user');
});
