/**
 * Help from other computers. A second computer you own runs `npm run studio:helper`, asks this studio for work, draws a clip
 * and sends it back. The studio never contacts another computer itself, and nothing listens until this is switched on
 * in Settings. Every request needs the key shown there.
 *
 * To the rest of the engine a helper looks exactly like the local AI worker: `call(method, params, { signal, onProgress })`.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createReadStream, createWriteStream, existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, isAbsolute, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { PY_DIR, STUDIO_HOME } from './config.mjs';

export const HELPER_PORT = Number(process.env.STUDIO_HELPER_PORT || 4200);
export const HELPER_METHODS = ['video.generate', 'enhance.finish', 'lipsync.sync'];
const OUT = new Set(['out', 'poster']); // parameters that name a file to be made; other absolute paths are files to read
const POLL_MS = 20000;
const LOST_MS = 60000;
const MAX_FILE = 2 * 1024 ** 3;

/** Both computers must run the same AI code, or a clip could change its look halfway through a video. */
export function codeVersion() {
  const h = createHash('sha256');
  for (const f of readdirSync(PY_DIR).filter((n) => /\.(py|json)$/.test(n)).sort()) h.update(f).update(readFileSync(join(PY_DIR, f)));
  return h.digest('hex').slice(0, 12);
}

/** Replace file paths by numbered files that travel with the job. */
export function pack(params) {
  const files = { in: [], out: [] };
  const out = {};
  for (const [k, v] of Object.entries(params)) {
    if (typeof v !== 'string' || !isAbsolute(v)) { out[k] = v; continue; }
    if (k === 'workdir') { out[k] = { workdir: createHash('sha1').update(v).digest('hex').slice(0, 12) }; continue; }
    const way = OUT.has(k) ? 'out' : 'in';
    out[k] = { [way]: files[way].length, ext: extname(v).slice(0, 8) };
    files[way].push(v);
  }
  return { params: out, files };
}

class Helper {
  constructor(hub, id, info) { Object.assign(this, { hub, id, ...info, seen: Date.now(), job: null, wake: null }); }
  get alive() { return Date.now() - this.seen < this.hub.lostMs; }
  get faster() { return this.factor < this.hub.localFactor(); }
  view() { return { id: this.id, name: this.name, threads: this.threads, can: this.can, factor: this.factor, busy: this.job?.label || null }; }

  call(method, params, { signal, onProgress, label } = {}) {
    if (!HELPER_METHODS.includes(method)) return Promise.reject(new Error(`A helper cannot do "${method}".`));
    const { params: packed, files } = pack(params);
    const job = { id: randomBytes(6).toString('hex'), label: label || method, method, params: packed, files, given: false, cancelled: false, onProgress };
    job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
    this.job = job;
    const stop = () => { job.cancelled = true; if (!job.given) this.finish(job, Object.assign(new Error('Cancelled.'), { cancelled: true })); };
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
    this.wake?.();
    return job.promise;
  }
  finish(job, error, result) {
    if (this.job !== job) return;
    this.job = null;
    if (error) job.reject(error); else job.resolve(result);
    this.hub.emit('change');
  }
}

export class HelperHub extends EventEmitter {
  constructor({ dir = STUDIO_HOME, port = HELPER_PORT, localFactor = () => 1, lostMs = LOST_MS } = {}) {
    super();
    Object.assign(this, { file: join(dir, 'helpers.json'), port, localFactor, lostMs, helpers: new Map(), server: null, error: null });
    this.settings = { enabled: false, key: null };
    try { this.settings = { ...this.settings, ...JSON.parse(readFileSync(this.file, 'utf8')) }; } catch { /* never switched on */ }
  }

  async setEnabled(on) {
    this.settings = { enabled: !!on, key: this.settings.key || randomBytes(18).toString('base64url') };
    writeFileSync(this.file, JSON.stringify(this.settings), { mode: 0o600 });
    await (on ? this.start() : this.stop());
    return this.view();
  }
  /** A new key locks out every computer that knew the old one. */
  async newKey() { this.settings.key = null; await this.stop(); return this.setEnabled(true); }

  view() {
    const addresses = Object.values(networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal).map((a) => `http://${a.address}:${this.port}`);
    return { enabled: this.settings.enabled, listening: !!this.server, error: this.error, key: this.settings.enabled ? this.settings.key : null, addresses, helpers: [...this.helpers.values()].map((h) => h.view()) };
  }

  async start() {
    if (this.server || !this.settings.enabled) return;
    const server = createServer((req, res) => { this.#route(req, res).catch((e) => { if (!res.headersSent) this.#send(res, e.status || 500, { error: e.message }); else res.destroy(); }); });
    this.error = null;
    try {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(this.port, '0.0.0.0', resolve); });
      this.port = server.address().port;
      this.server = server;
      this.timer = setInterval(() => this.#sweep(), Math.min(5000, this.lostMs / 2));
      this.timer.unref();
    } catch (e) { this.error = e.code === 'EADDRINUSE' ? `Port ${this.port} is already used by another program. STUDIO_HELPER_PORT chooses another one.` : e.message; }
  }
  async stop() {
    clearInterval(this.timer);
    for (const h of this.helpers.values()) this.#lose(h);
    const s = this.server;
    this.server = null;
    if (s) { s.closeAllConnections(); await new Promise((r) => { s.close(r); }); }
  }

  /** Is there a computer that can do this kind of work? With `free`, one that has nothing to do right now. */
  find(needs, { free = true } = {}) {
    return [...this.helpers.values()].filter((h) => h.alive && (!free || !h.job) && needs.every((n) => h.can.includes(n))).sort((a, b) => a.factor - b.factor)[0] || null;
  }

  #lose(h) {
    this.helpers.delete(h.id);
    if (h.job) h.finish(h.job, Object.assign(new Error(`The computer "${h.name}" is no longer connected.`), { helperLost: true }));
    h.wake?.();
    this.emit('change');
  }
  #sweep() { for (const h of [...this.helpers.values()]) if (!h.alive) this.#lose(h); }
  #send(res, code, body) { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(body === undefined ? '' : JSON.stringify(body)); }

  async #route(req, res) {
    const fail = (message, status) => Object.assign(new Error(message), { status });
    const given = createHash('sha256').update(String(req.headers.authorization || '')).digest();
    if (!timingSafeEqual(given, createHash('sha256').update(`Bearer ${this.settings.key}`).digest())) throw fail('Wrong key. Copy it again from Settings in the studio.', 401);
    const url = new URL(req.url, 'http://studio');
    const json = async () => { let s = ''; for await (const c of req) { s += c; if (s.length > 2e6) throw fail('Too much data.', 413); } return s ? JSON.parse(s) : {}; };

    if (url.pathname === '/hello' && req.method === 'POST') {
      const b = await json();
      if (b.code !== codeVersion()) throw fail('This computer runs another version of the studio. Update both to the same version.', 409);
      const can = Array.isArray(b.can) ? b.can.filter((x) => typeof x === 'string').slice(0, 10) : [];
      const h = new Helper(this, randomBytes(8).toString('hex'), { name: String(b.name || 'Helper').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40) || 'Helper', threads: Number(b.threads) || 0, factor: Number(b.factor) > 0 ? Number(b.factor) : 1, can });
      for (const old of [...this.helpers.values()]) if (old.name === h.name) this.#lose(old); // it was restarted
      this.helpers.set(h.id, h);
      this.emit('change');
      return this.#send(res, 200, { id: h.id });
    }
    const h = this.helpers.get(url.searchParams.get('id'));
    if (!h) throw fail('Say hello first.', 410);
    h.seen = Date.now();
    if (url.pathname === '/bye') { this.#send(res, 200, { ok: true }); return this.#lose(h); }

    if (url.pathname === '/work' && req.method === 'GET') {
      if (!h.job || h.job.given) await new Promise((r) => { const t = setTimeout(r, POLL_MS); h.wake = () => { clearTimeout(t); r(); }; req.on('close', h.wake); });
      h.wake = null; h.seen = Date.now();
      const j = h.job;
      if (!j || j.given || res.destroyed) return this.#send(res, 200, { job: null });
      j.given = true;
      return this.#send(res, 200, { job: j.id, method: j.method, params: j.params, label: j.label });
    }
    const job = h.job?.id === url.searchParams.get('job') ? h.job : null;
    if (!job) return this.#send(res, 200, { cancel: true }); // stopped meanwhile
    if (url.pathname === '/file' && req.method === 'GET') {
      const path = job.files.in[Number(url.searchParams.get('n'))];
      if (!path || !existsSync(path)) throw fail('No such file.', 404);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': statSync(path).size });
      return pipeline(createReadStream(path), res);
    }
    if (url.pathname === '/file' && req.method === 'PUT') {
      const path = job.files.out[Number(url.searchParams.get('n'))];
      if (!path) throw fail('No such file.', 404);
      const tmp = `${path}.incoming`;
      let n = 0;
      try {
        await pipeline(req, async function* limit(src) { for await (const c of src) { n += c.length; h.seen = Date.now(); if (n > MAX_FILE) throw fail('The file is too large.', 413); yield c; } }, createWriteStream(tmp));
        renameSync(tmp, path);
      } catch (e) { rmSync(tmp, { force: true }); throw e; }
      return this.#send(res, 200, { ok: true });
    }
    if (url.pathname === '/progress' && req.method === 'POST') {
      const b = await json();
      if (Number.isFinite(b.pct)) job.onProgress?.({ pct: Math.max(0, Math.min(100, b.pct)), message: String(b.message || '').slice(0, 200) });
      return this.#send(res, 200, { cancel: job.cancelled });
    }
    if (url.pathname === '/done' && req.method === 'POST') {
      const b = await json();
      this.#send(res, 200, { ok: true });
      return h.finish(job, b.error ? Object.assign(new Error(String(b.error).slice(0, 500)), { cancelled: !!b.cancelled || job.cancelled }) : null, b.result);
    }
    throw fail('Unknown request.', 404);
  }
}
