import { serve } from '@hono/node-server';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { MemoryRedis, type PostDataPayload } from './store.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(__dirname, '../../dist/client');

// Clean, honest zero-state local store (no fake pre-seeded crash stats!)
const mem = new MemoryRedis();
const postDataStore = new Map<string, PostDataPayload>();
let commentSeq = 1;
let postSeq = 1;

const app = createApp({
  redis: mem,
  reddit: {
    getCurrentUsername: async () => process.env.LOCAL_USER ?? 'nicolas_dev',
    submitComment: async () => ({ id: `t1_local_${commentSeq++}` }),
    submitCustomPost: async ({ postData }) => {
      const id = `t3_local_${postSeq++}`;
      if (postData) postDataStore.set(id, postData);
      return { id };
    },
  },
  getContext: () => ({
    postId: 't3_switchyard_local',
    subredditName: 'SwitchyardDaily',
    postData: postDataStore.get('t3_switchyard_local'),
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
console.log(`SWITCHYARD v2 local server running at http://127.0.0.1:${port}/game.html (and /splash.html)`);
serve({ fetch: app.fetch, port });
