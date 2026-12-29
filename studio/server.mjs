#!/usr/bin/env node
/** Cloud Ultra Studio engine: API, live events, media files and the built UI. No cloud services and no API keys. */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { DIST_DIR, HOST, MODELS_DIR, PORT, STUDIO_HOME } from './lib/config.mjs';
import { CAPTION_FONTS } from './lib/captions.mjs';
import { createApi } from './lib/api.mjs';
import { Studio } from './lib/pipeline.mjs';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.mp4': 'video/mp4', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.ico': 'image/x-icon', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };

export async function createApp({ country, dataDir } = {}) {
  const studio = await new Studio().init({ country, dataDir });
  const clients = new Set();
  const send = (event, data) => { const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); };
  for (const name of ['job', 'project', 'production', 'asset', 'system']) studio.on(name, (d) => send(name, d));
  const ticker = setInterval(async () => { if (clients.size) send('usage', await studio.usageSnapshot()); }, 2000);
  ticker.unref();

  const json = (res, code, body, headers = {}) => { const s = JSON.stringify(body); res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(s); return true; };

  function serveFile(req, res, file, { cache = 'no-cache', download } = {}) {
    let st;
    try { st = statSync(file); } catch { return json(res, 404, { error: 'Not found' }); }
    if (!st.isFile()) return json(res, 404, { error: 'Not found' });
    const head = { 'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': cache, 'x-content-type-options': 'nosniff', ...(download ? { 'content-disposition': `attachment; filename="${download}"` } : {}) };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
      if (start >= st.size || end < start) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...head, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${st.size}` });
      return req.method === 'HEAD' ? res.end() : createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
    }
    res.writeHead(200, { ...head, 'content-length': st.size });
    return req.method === 'HEAD' ? res.end() : createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  const route = createApi(studio, { send, clients, json });
  const dist = resolve(DIST_DIR);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const p = decodeURIComponent(url.pathname);
      const parts = p.split('/').filter(Boolean);
      const name = (url.searchParams.get('download') || '').replace(/[^\w. -]/g, '').slice(0, 80);
      const opts = { cache: 'private, max-age=60', download: name || undefined };
      if (parts[0] === 'api') return await route(req, res, url, parts.slice(1));
      if (parts[0] === 'media') return serveFile(req, res, studio.store.assetPath(parts[1], parts.slice(2).join('/')), opts);
      if (parts[0] === 'assets-media') return serveFile(req, res, studio.assetFile(parts[1], parts[2]), opts);
      if (parts[0] === 'libmedia') return parts[2] === 'ref.png' ? serveFile(req, res, join(studio.store.libraryDir(parts[1]), 'ref.png'), opts) : json(res, 404, { error: 'Not found' });
      if (parts[0] === 'caption-fonts') { // the preview draws its captions with the fonts of the export
        const font = Object.values(CAPTION_FONTS).find((f) => f.file === parts[1]);
        return font ? serveFile(req, res, join(MODELS_DIR, font.model, font.file), { cache: 'public, max-age=86400' }) : json(res, 404, { error: 'Not found' });
      }
      if (parts[0] === 'preview') return serveFile(req, res, join(studio.dataDir, 'previews', (parts[1] || '').replace(/[/\\]/g, '').replace(/^\.+/, '')));
      // the built UI
      let file = resolve(dist, `.${normalize(p)}`);
      if (file !== dist && !file.startsWith(dist + sep)) return json(res, 400, { error: 'Bad path' });
      if (!existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
      if (!existsSync(file)) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<h1>Cloud Ultra Studio engine is running</h1><p>The interface is not built yet. Run <code>npm run build</code>, or <code>npm run dev</code> while developing. API: <a href="/api/system">/api/system</a></p>'); }
      return serveFile(req, res, file, { cache: file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' });
    } catch (e) {
      if (res.headersSent) return res.end();
      return json(res, e.status || 500, { error: e.message, ...(e.missing ? { missing: e.missing } : {}) });
    }
  });
  server.on('close', () => clearInterval(ticker));
  return { server, studio, send };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { server, studio } = await createApp();
  server.listen(PORT, HOST, () => console.log(`Cloud Ultra Studio on http://${HOST}:${PORT}  (files: ${STUDIO_HOME})`));
  const stop = async () => { server.close(); await studio.shutdown(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
