import { serve } from '@hono/node-server';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getUtcDateKey } from '../shared/daily.ts';
import { createApp } from './app.ts';
import { MemoryRedis } from './store.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(__dirname, '../../dist/client');

const mem = new MemoryRedis();
const today = getUtcDateKey();
const scope = `daily:${today}`;

// Seed realistic subreddit telemetry for local QA & demo preview
await mem.hSet(`sy:hm:${scope}`, { C3: '41', D3: '14', C4: '9', B3: '5' });
await mem.hSet(`sy:uc:${scope}`, {
  metro_architect: '1',
  rail_ninja99: '2',
  signal_witch: '0',
  loop_builder: '3',
  switch_owl: '1',
});
await mem.zAdd(
  `sy:lb:${scope}`,
  { member: 'signal_witch', score: 2940 },
  { member: 'metro_architect', score: 2815 },
  { member: 'switch_owl', score: 2740 },
  { member: 'rail_ninja99', score: 2590 },
  { member: 'loop_builder', score: 2410 }
);

let commentSeq = 1;
let postSeq = 1;

const app = createApp({
  redis: mem,
  reddit: {
    getCurrentUsername: async () => 'u_nicolas_dev',
    submitComment: async () => ({ id: `t1_local_${commentSeq++}` }),
    submitCustomPost: async () => ({ id: `t3_local_${postSeq++}` }),
  },
  getContext: () => ({
    postId: 't3_switchyard_local',
    subredditName: 'SwitchyardDaily',
  }),
});

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

app.get('*', (c) => {
  const reqPath = c.req.path === '/' ? '/game.html' : c.req.path;
  const fullPath = path.join(clientDir, reqPath.replace(/^\/+/, ''));
  if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    const ext = path.extname(fullPath);
    return new Response(fs.readFileSync(fullPath), {
      headers: { 'Content-Type': MIME[ext] ?? 'application/octet-stream' },
    });
  }
  return c.text('Not Found', 404);
});

const port = Number(process.env.PORT ?? 4173);
console.log(`SWITCHYARD local preview running at http://127.0.0.1:${port}/game.html (and /splash.html)`);
serve({ fetch: app.fetch, port });
