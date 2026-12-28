#!/usr/bin/env node
/** Cloud Ultra Studio engine: HTTP API + live events + media + the built UI. No cloud services, no API keys. */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { DIST_DIR, HOST, PORT, STUDIO_HOME } from './lib/config.mjs';
import { Studio } from './lib/pipeline.mjs';
import * as models from './lib/installer.mjs';
import { LANGUAGE_NAMES, VOICE_FAMILIES, makeBrief } from './lib/director.mjs';
import { KOKORO_VOICES, MODES, SFX_NAMES, MUSIC_STYLES, CAMERA_MOVES, SHOTS, TIMES, WEATHER, GRADES, describeVoice } from './lib/modes.mjs';
import { CAPTION_STYLES } from './lib/captions.mjs';
import { TRANSITIONS } from './lib/timeline.mjs';
import { PRESETS } from './lib/render.mjs';
import { detect } from './lib/hardware.mjs';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.mp4': 'video/mp4', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.txt': 'text/plain', '.ass': 'text/plain' };

export async function createApp({ country } = {}) {
  const studio = await new Studio().init({ country });
  const clients = new Set();
  const send = (event, data) => { const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); };
  studio.on('job', (j) => send('job', j));
  studio.on('project', (p) => send('project', p));
  studio.on('production', (p) => send('production', p));
  const installs = new Map();
  const ticker = setInterval(async () => { if (clients.size) send('usage', await studio.usageSnapshot()); }, 2000);
  ticker.unref();

  const json = (res, code, body, headers = {}) => { const s = JSON.stringify(body); res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(s); };
  const readBody = (req, limit = 30 << 20) => new Promise((resolveBody, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(Object.assign(new Error('Upload too large.'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolveBody(Buffer.concat(chunks)));
    req.on('error', reject);
  });
  const readJson = async (req) => { const b = await readBody(req, 2 << 20); if (!b.length) return {}; try { return JSON.parse(b.toString('utf8')); } catch { throw Object.assign(new Error('Invalid JSON.'), { status: 400 }); } };

  function serveFile(req, res, file, { cache = 'no-cache' } = {}) {
    let st;
    try { st = statSync(file); } catch { return json(res, 404, { error: 'Not found' }); }
    if (!st.isFile()) return json(res, 404, { error: 'Not found' });
    const type = MIME[extname(file).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m[1] ? Number(m[1]) : 0; let end = m[2] ? Number(m[2]) : st.size - 1;
      if (!m[1] && m[2]) { start = Math.max(0, st.size - Number(m[2])); end = st.size - 1; }
      if (start >= st.size || end >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${st.size}`, 'accept-ranges': 'bytes', 'cache-control': cache });
      return createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'content-type': type, 'content-length': st.size, 'accept-ranges': 'bytes', 'cache-control': cache });
    return createReadStream(file).pipe(res);
  }

  const system = async () => ({
    version: '1.0.0', country: studio.country, countryNote: studio.country ? null : 'Country unknown: licence territory checks (e.g. HunyuanVideo) cannot be applied; set it in Settings.',
    hardware: studio.hardware, budgetMB: studio.budgetMB, capabilities: studio.capabilities(), home: STUDIO_HOME,
  });

  async function route(req, res, url, parts) {
    const m = req.method;
    // ---- same-origin protection for anything that changes state
    if (m !== 'GET' && m !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) return json(res, 403, { error: 'Cross-origin request refused.' });
    }
    if (parts[0] === 'events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(`retry: 2000\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      res.write(`event: usage\ndata: ${JSON.stringify(await studio.usageSnapshot())}\n\n`);
      return;
    }
    if (parts[0] === 'system' && m === 'GET') return json(res, 200, await system());
    if (parts[0] === 'system' && parts[1] === 'country' && m === 'POST') {
      const b = await readJson(req);
      studio.country = String(b.country || '').toUpperCase().slice(0, 2);
      return json(res, 200, await system());
    }
    if (parts[0] === 'system' && parts[1] === 'recheck' && m === 'POST') { studio.hardware = await detect(); await studio.checkRuntime(); return json(res, 200, await system()); }
    if (parts[0] === 'usage' && m === 'GET') return json(res, 200, await studio.usageSnapshot());
    if (parts[0] === 'options' && m === 'GET') {
      return json(res, 200, { modes: MODES.map(({ id, name, blurb, arc, sceneSec, music, grade, cameras }) => ({ id, name, blurb, arc, sceneSec, music, grade, cameras })), languages: Object.keys(VOICE_FAMILIES).map((id) => ({ id, name: LANGUAGE_NAMES[id] })),
        voices: KOKORO_VOICES.map(describeVoice), sfx: SFX_NAMES, musicStyles: MUSIC_STYLES, cameraMoves: CAMERA_MOVES, shots: SHOTS, times: TIMES, weather: WEATHER, grades: GRADES, captionStyles: CAPTION_STYLES, transitions: TRANSITIONS,
        presets: Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label })), qualities: [{ id: 'draft', label: 'Draft (384x672, fastest)' }, { id: 'standard', label: 'Standard (512x896)' }, { id: 'high', label: 'High (512x896, more steps)' }] });
    }
    // ---- models
    if (parts[0] === 'models') {
      if (!parts[1] && m === 'GET') { const list = studio.modelList(); for (const x of list) if (installs.has(x.id)) x.progress = installs.get(x.id); return json(res, 200, { models: list, country: studio.country }); }
      const id = parts[1];
      if (parts[2] === 'install' && m === 'POST') {
        if (installs.has(id)) return json(res, 409, { error: 'Already installing.' });
        const entry = studio.modelList().find((x) => x.id === id);
        if (!entry || entry.integration !== 'implemented') return json(res, 400, { error: 'This model is not integrated, so it cannot be installed.' });
        installs.set(id, { pct: 0, message: 'Starting' });
        models.install(id, { onProgress: (p) => { installs.set(id, { pct: p.pct, message: p.message }); send('install', p); } })
          .then(() => send('install', { id, pct: 100, message: 'Installed', done: true }), (e) => send('install', { id, error: e.message, done: true }))
          .finally(() => { installs.delete(id); send('models', {}); });
        return json(res, 202, { started: true });
      }
      if (parts[2] === 'cancel' && m === 'POST') return json(res, 200, { cancelled: models.cancelInstall(id) });
      if (parts[2] === 'verify' && m === 'POST') {
        const r = await models.verify(id);
        if (r.ok) models.recordVerified(id, { method: 'sha256', files: r.files.length });
        return json(res, 200, r);
      }
      if (!parts[2] && m === 'DELETE') return json(res, 200, models.uninstall(id));
    }
    // ---- voices
    if (parts[0] === 'voices' && parts[1] === 'preview' && m === 'POST') {
      const b = await readJson(req);
      const r = await studio.previewVoice(String(b.voice), { text: b.text ? String(b.text).slice(0, 200) : undefined, speed: Number(b.speed) || 1 });
      return json(res, 200, { url: `/preview/${encodeURIComponent(r.path.split('/').pop())}` });
    }
    if (parts[0] === 'library' && parts[1] === 'characters') {
      if (m === 'GET' && !parts[2]) return json(res, 200, { characters: studio.store.libraryList() });
      if (m === 'DELETE' && parts[2]) { studio.store.libraryDelete(parts[2]); return json(res, 200, { ok: true }); }
    }
    // ---- jobs
    if (parts[0] === 'jobs') {
      if (m === 'GET') return json(res, 200, { ...studio.sched.snapshot(), history: studio.sched.history });
      if (parts[2] === 'cancel' && m === 'POST') return json(res, 200, { cancelled: studio.sched.cancel(parts[1]) });
    }
    // ---- projects
    if (parts[0] === 'projects') {
      if (!parts[1]) {
        if (m === 'GET') return json(res, 200, { projects: studio.store.list() });
        if (m === 'POST') { const b = await readJson(req); const p = studio.createProject(b); return json(res, 201, p); }
      }
      const pid = parts[1];
      const p = studio.store.get(pid);
      const sub = parts[2];
      if (!sub) {
        if (m === 'GET') return json(res, 200, { ...p, sizeMB: Math.round(studio.store.size(pid) / 1048576), producing: studio.productions.has(pid) });
        if (m === 'PATCH') { const b = await readJson(req); return json(res, 200, studio.updateBrief(pid, b.brief || b)); }
        if (m === 'DELETE') { studio.deleteProject(pid); return json(res, 200, { ok: true }); }
      }
      const accept = (promise) => { promise.catch(() => {}); return json(res, 202, { accepted: true }); };
      if (sub === 'plan' && m === 'POST') { const b = await readJson(req); const h = studio.plan(pid, { planner: b.planner || 'auto' }); return accept(h); }
      if (sub === 'plan' && m === 'PATCH') return json(res, 200, studio.patchPlan(pid, await readJson(req)));
      if (sub === 'produce' && m === 'POST') { const b = await readJson(req); return json(res, 202, studio.produce(pid, { planner: b.planner || 'auto', preset: b.preset || 'tiktok', autoFix: b.autoFix !== false, regenerate: Array.isArray(b.regenerate) ? b.regenerate : [] })); }
      if (sub === 'cancel' && m === 'POST') return json(res, 200, { cancelled: studio.cancelProduction(pid) });
      if (sub === 'characters' && parts[3]) {
        const cid = parts[3];
        if (parts[4] === 'reference' && m === 'POST') {
          const ct = req.headers['content-type'] || '';
          if (ct.startsWith('image/')) { const buf = await readBody(req); return accept(studio.characterReference(pid, cid, { upload: buf })); }
          const b = await readJson(req);
          return accept(studio.characterReference(pid, cid, { seedOffset: Number(b.seedOffset) || Math.floor(Math.random() * 1000) }));
        }
        if (parts[4] === 'save' && m === 'POST') { const c = p.plan.characters.find((x) => x.id === cid); return json(res, 200, studio.store.librarySave(pid, c)); }
      }
      if (sub === 'library' && parts[3] && m === 'POST') return json(res, 200, studio.addLibraryCharacter(pid, parts[3]));
      if (sub === 'scenes' && parts[3] && parts[4] && m === 'POST') {
        const sid = parts[3]; const b = await readJson(req);
        const act = parts[4];
        if (act === 'image') return accept(studio.sceneImage(pid, sid, { seedOffset: Number(b.seedOffset) || Math.floor(Math.random() * 5000) + 1 }));
        if (act === 'voice') return accept(studio.sceneVoice(pid, sid));
        if (act === 'motion') return accept(studio.sceneMotion(pid, sid));
        if (act === 'use-version') return json(res, 200, studio.useImageVersion(pid, sid, Number(b.index)));
        if (act === 'regenerate') return json(res, 202, studio.produce(pid, { regenerate: [sid], autoFix: false, preset: b.preset || 'tiktok' }));
      }
      if (sub === 'sound' && m === 'POST') return accept(studio.soundBed(pid));
      if (sub === 'assemble' && m === 'POST') return json(res, 200, studio.assemble(pid));
      if (sub === 'timeline' && m === 'PUT') return json(res, 200, studio.setTimeline(pid, await readJson(req)));
      if (sub === 'render' && m === 'POST') { const b = await readJson(req); return accept(studio.render(pid, { preset: b.preset || 'tiktok' })); }
      if (sub === 'qc' && m === 'POST') { const b = await readJson(req); return accept(studio.qc(pid, b.renderId)); }
    }
    return json(res, 404, { error: 'Unknown endpoint' });
  }

  const dist = resolve(DIST_DIR);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const p = decodeURIComponent(url.pathname);
      if (p.startsWith('/api/')) return await route(req, res, url, p.slice(5).split('/').filter(Boolean));
      if (p.startsWith('/media/')) {
        const [, , pid, ...rest] = p.split('/');
        return serveFile(req, res, studio.store.assetPath(pid, rest.join('/')), { cache: 'private, max-age=60' });
      }
      if (p.startsWith('/libmedia/')) {
        const [, , libId, file] = p.split('/');
        if (!['ref.png'].includes(file)) return json(res, 404, { error: 'Not found' });
        return serveFile(req, res, join(studio.store.libraryDir(libId), file), { cache: 'private, max-age=60' });
      }
      if (p.startsWith('/preview/')) return serveFile(req, res, join(studio.store.dir, '..', 'previews', p.slice(9).replace(/[/\\]/g, '')), { cache: 'no-cache' });
      // built UI
      let file = resolve(dist, `.${normalize(p)}`);
      if (file !== dist && !file.startsWith(dist + sep)) return json(res, 400, { error: 'Bad path' });
      if (!existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
      if (!existsSync(file)) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<h1>Cloud Ultra Studio engine is running</h1><p>The UI is not built yet. Run <code>npm run build</code>, or <code>npm run dev</code> for development. API: <a href="/api/system">/api/system</a></p>'); }
      return serveFile(req, res, file, { cache: file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
    } catch (e) {
      if (res.headersSent) return res.end();
      json(res, e.status || 500, { error: e.message });
    }
  });
  server.on('close', () => { clearInterval(ticker); });
  return { server, studio, send };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { server, studio } = await createApp();
  server.listen(PORT, HOST, () => console.log(`Cloud Ultra Studio engine on http://${HOST}:${PORT}  (home: ${STUDIO_HOME})`));
  const stop = async () => { server.close(); await studio.shutdown(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
