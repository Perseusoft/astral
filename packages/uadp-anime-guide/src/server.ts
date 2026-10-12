import { createServer } from 'node:http';
import { AniListClient } from './anilist';
import { createApp } from './app';

// ---------------------------------------------------------------------------
// Process entry: `bun src/server.ts` (the reference services and the gateway
// run on Bun too; Node cannot load the workspace's extensionless TS imports).
// One listener, one upstream, no state beyond the coalescing cache.
// ---------------------------------------------------------------------------

const PORT = Number(process.env.ANIME_GUIDE_PORT ?? 4015);
const HOST = process.env.ANIME_GUIDE_HOST ?? '127.0.0.1';

const app = createApp({ client: new AniListClient() });

const server = createServer((req, res) => {
  app(req.method ?? 'GET', req.url ?? '/')
    .then((r) => {
      res.writeHead(r.status, r.headers);
      res.end(r.body);
    })
    .catch((e: unknown) => {
      console.error('[anime-guide] unhandled', e);
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal error' }));
    });
});

server.listen(PORT, HOST, () => {
  console.log(`[anime-guide] listening on http://${HOST}:${PORT} — manifest at /.well-known/uadp.json`);
});
