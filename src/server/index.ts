import { serve } from '@hono/node-server';
import { context, createServer, getServerPort, reddit, redis } from '@devvit/web/server';
import { createApp } from './app.ts';
import type { PostDataPayload } from './store.ts';

const app = createApp({
  redis: {
    get: (k) => redis.get(k),
    set: (k, v) => redis.set(k, v),
    incrBy: (k, n) => redis.incrBy(k, n),
    hGet: (k, f) => redis.hGet(k, f),
    hMGet: (k, fields) => redis.hMGet(k, fields),
    hIncrBy: (k, f, n) => redis.hIncrBy(k, f, n),
    hSet: (k, fv) => redis.hSet(k, fv),
    hSetNX: (k, f, v) => redis.hSetNX(k, f, v),
    hGetAll: (k) => redis.hGetAll(k),
    hLen: (k) => redis.hLen(k),
    zAdd: (k, ...m) => redis.zAdd(k, ...m),
    zRange: (k, s, e, o) =>
      redis.zRange(k, s, e, { by: o?.by ?? 'rank', reverse: o?.reverse }),
    zScore: (k, m) => redis.zScore(k, m),
    zRank: (k, m) => redis.zRank(k, m),
    zCard: (k) => redis.zCard(k),
  },
  reddit: {
    getCurrentUsername: () => reddit.getCurrentUsername(),
    getSnoovatarUrl: async (username: string) => {
      try {
        const user = await reddit.getUserByUsername(username);
        return (await user?.getSnoovatarUrl()) ?? undefined;
      } catch {
        return undefined;
      }
    },
    submitComment: async ({ id, text, runAs }) => {
      const targetId = (id.startsWith('t1_') || id.startsWith('t3_') ? id : `t3_${id}`) as `t3_${string}`;
      try {
        const res = await reddit.submitComment({
          id: targetId,
          text,
          runAs: runAs ?? 'USER',
        });
        return { id: res.id };
      } catch (err) {
        // Fallback to APP account only if USER scope was not granted in playtest environment
        if (runAs === 'USER') {
          const fallback = await reddit.submitComment({ id: targetId, text, runAs: 'APP' });
          return { id: fallback.id };
        }
        throw err;
      }
    },
    submitCustomPost: async ({ subredditName, title, postData }) => {
      const res = await reddit.submitCustomPost({
        subredditName,
        title,
        postData: postData ? { ...postData } : undefined,
      });
      return { id: res.id };
    },
  },
  getContext: () => ({
    postId: context.postId ?? '',
    subredditName: context.subredditName ?? 'SwitchyardDaily',
    postData: (context.postData as PostDataPayload | undefined) ?? undefined,
  }),
});

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});
