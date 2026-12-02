import { serve } from '@hono/node-server';
import { context, createServer, getServerPort, reddit, redis } from '@devvit/web/server';
import { createApp } from './app.ts';

const app = createApp({
  redis: {
    get: (k) => redis.get(k),
    set: (k, v) => redis.set(k, v),
    incrBy: (k, n) => redis.incrBy(k, n),
    hIncrBy: (k, f, n) => redis.hIncrBy(k, f, n),
    hSet: (k, fv) => redis.hSet(k, fv),
    hGetAll: (k) => redis.hGetAll(k),
    zAdd: (k, ...m) => redis.zAdd(k, ...m),
    zRange: (k, s, e, o) =>
      redis.zRange(k, s, e, { by: o?.by ?? 'rank', reverse: o?.reverse }),
    zScore: (k, m) => redis.zScore(k, m),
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
    submitComment: async ({ id, text }) => {
      const targetId = (id.startsWith('t1_') || id.startsWith('t3_') ? id : `t3_${id}`) as `t3_${string}`;
      const res = await reddit.submitComment({ id: targetId, text });
      return { id: res.id };
    },
    submitCustomPost: async ({ subredditName, title }) => {
      const res = await reddit.submitCustomPost({
        subredditName,
        title,
      });
      return { id: res.id };
    },
  },
  getContext: () => ({
    postId: context.postId ?? '',
    subredditName: context.subredditName ?? 'SwitchyardDaily',
  }),
});

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});
