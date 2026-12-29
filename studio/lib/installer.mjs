/** Downloads models with checksum verification, reports status, and removes them. */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BIN_DIR, MODELS_DIR, STUDIO_HOME } from './config.mjs';
import { statfsSync } from 'node:fs';
import { CATALOGUED, IMPLEMENTED, byId, territoryBlock } from './registry.mjs';

const exec = promisify(execFile);
const STATUS_FILE = join(STUDIO_HOME, 'status.json');

export function modelDir(id) { return join(MODELS_DIR, id); }

function readStatus() {
  try { return JSON.parse(readFileSync(STATUS_FILE, 'utf8')); } catch { return {}; }
}
function writeStatus(s) {
  mkdirSync(STUDIO_HOME, { recursive: true });
  writeFileSync(STATUS_FILE, JSON.stringify(s, null, 2));
}
/** Record the result of a real self-test (status "verified" means a real run succeeded). */
export function recordVerified(id, info) {
  const s = readStatus();
  s[id] = { ...(s[id] || {}), verified: { at: new Date().toISOString(), ...info } };
  writeStatus(s);
}
export function clearVerified(id) {
  const s = readStatus();
  if (s[id]) { delete s[id].verified; writeStatus(s); }
}

export function sha256File(path, onBytes) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    const st = createReadStream(path, { highWaterMark: 4 << 20 });
    st.on('data', (c) => { h.update(c); onBytes?.(c.length); });
    st.on('end', () => resolve(h.digest('hex')));
    st.on('error', reject);
  });
}

function filesPresent(entry) {
  if (entry.archive) return existsSync(join(STUDIO_HOME, entry.archive.check));
  return entry.files.every((f) => {
    try { return statSync(join(modelDir(entry.id), f.path)).size === f.size; } catch { return false; }
  });
}

const active = new Map(); // id -> {pct, message, controller}

/** Full status of one registry entry. */
export function describe(entry, { country = '', cuda = false } = {}) {
  const base = { id: entry.id, name: entry.name, role: entry.role, group: entry.group, summary: entry.summary || '', license: entry.license, source: entry.source,
    requires: entry.requires, limits: entry.limits || '', experimental: !!entry.experimental, essential: !!entry.essential };
  const block = territoryBlock(entry, country);
  if (!IMPLEMENTED.includes(entry)) {
    return { ...base, integration: 'catalogued', status: block ? 'blocked' : 'not-integrated', reason: block || entry.why, sizeMB: 0, available: false };
  }
  const sizeMB = Math.round((entry.archive ? entry.archive.size : entry.files.reduce((a, f) => a + f.size, 0)) / 1048576);
  const a = active.get(entry.id);
  const st = readStatus()[entry.id];
  let status = 'not-installed';
  if (a) status = 'installing';
  else if (filesPresent(entry)) status = st?.verified ? 'verified' : 'installed';
  const here = `${process.platform}-${process.arch}`;
  const unsupported = entry.archive?.platform && entry.archive.platform !== here ? `The ready-made build is for ${entry.archive.platform}; this computer is ${here}. ${entry.limits}` : null;
  return { ...base, integration: 'implemented', status, sizeMB, available: status === 'installed' || status === 'verified', verified: st?.verified || null,
    progress: a ? { pct: a.pct, message: a.message } : null, unsupported };
}

export function list(ctx) {
  return [...IMPLEMENTED, ...CATALOGUED].map((e) => describe(e, ctx));
}

function freeBytes() {
  try { const s = statfsSync(STUDIO_HOME); return s.bavail * s.bsize; } catch { return Infinity; }
}

const pause = (ms, signal) => new Promise((resolve) => { const t = setTimeout(resolve, ms); signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true }); });

/**
 * Download one file and check it. A dropped connection continues where it stopped (HTTP range requests), also after a
 * restart: the unfinished ".part" file is kept until its checksum has been verified.
 */
export async function download(url, dest, expectedSize, expectedSha, onBytes, signal, { retries = 6, wait = 1500 } = {}) {
  mkdirSync(dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  let have = 0;
  try { have = statSync(part).size; } catch { /* nothing yet */ }
  if (expectedSize && have > expectedSize) { rmSync(part, { force: true }); have = 0; }
  if (have) onBytes(have);
  for (let attempt = 0; !expectedSize || have < expectedSize; attempt++) {
    try {
      const res = await fetch(url, { signal, redirect: 'follow', headers: { 'user-agent': 'cloud-ultra-studio', ...(have ? { range: `bytes=${have}-` } : {}) } });
      if (!res.ok || !res.body) throw Object.assign(new Error(`Download failed (${res.status}) for ${url}`), { fatal: res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408 });
      if (have && res.status !== 206) { onBytes(-have); have = 0; } // the server does not support continuing: start again
      const counter = new Transform({ transform(chunk, _e, cb) { have += chunk.length; onBytes(chunk.length); cb(null, chunk); } });
      await pipeline(Readable.fromWeb(res.body), counter, createWriteStream(part, { flags: have ? 'a' : 'w' }));
      if (!expectedSize || have >= expectedSize) break;
      throw new Error('The connection closed early.');
    } catch (e) {
      if (signal?.aborted) throw Object.assign(new Error('Download cancelled. What was downloaded is kept, so the next try continues from there.'), { cancelled: true });
      if (e.fatal || attempt >= retries) throw e;
      try { have = statSync(part).size; } catch { have = 0; }
      await pause(wait * (attempt + 1), signal);
    }
  }
  if (expectedSize && have !== expectedSize) { rmSync(part, { force: true }); throw new Error(`Size mismatch for ${url}: got ${have}, expected ${expectedSize}`); }
  if (expectedSha && (await sha256File(part)) !== expectedSha) { rmSync(part, { force: true }); throw new Error(`Checksum mismatch for ${url}. The damaged file was removed; try again.`); }
  renameSync(part, dest);
}

/** Install (download + verify) one implemented entry. Resumes by skipping files already correct. */
export async function install(id, { onProgress } = {}) {
  const entry = IMPLEMENTED.find((m) => m.id === id);
  if (!entry) throw new Error(`"${id}" is not an installable model.`);
  if (active.has(id)) throw new Error(`"${entry.name}" is already installing.`);
  const controller = new AbortController();
  const state = { pct: 0, message: 'Starting', controller };
  active.set(id, state);
  try {
    const items = entry.archive ? [{ url: entry.archive.url, size: entry.archive.size, sha256: entry.archive.sha256, path: `${entry.id}.tar.gz`, archive: true }] : entry.files;
    const todo = [];
    for (const f of items) {
      const dest = f.archive ? join(STUDIO_HOME, 'downloads', f.path) : join(modelDir(id), f.path);
      let ok = false;
      if (!f.archive) { try { ok = statSync(dest).size === f.size; } catch { ok = false; } }
      if (!ok) todo.push({ ...f, dest });
    }
    if (entry.archive && filesPresent(entry)) todo.length = 0;
    const need = todo.reduce((a, f) => a + f.size, 0);
    if (need * 1.05 > freeBytes()) throw new Error(`Not enough disk space: need ${(need / 1e9).toFixed(1)} GB, ${(freeBytes() / 1e9).toFixed(1)} GB free.`);
    let done = 0;
    const tick = (n, msg) => {
      done += n;
      state.pct = need ? Math.min(99, (done / need) * 100) : 99;
      state.message = msg;
      onProgress?.({ id, pct: state.pct, message: msg });
    };
    for (const f of todo) {
      await download(f.url, f.dest, f.size, f.sha256, (n) => tick(n, `Downloading ${f.path}`), controller.signal);
      if (f.archive) {
        const out = join(STUDIO_HOME, entry.archive.extractTo);
        rmSync(out, { recursive: true, force: true });
        mkdirSync(out, { recursive: true });
        await exec('tar', ['-xzf', f.dest, '-C', out, `--strip-components=${entry.archive.strip || 0}`]);
        rmSync(f.dest, { force: true });
      }
    }
    clearVerified(id);
    recordVerified(id, { method: 'sha256 on download' });
    state.pct = 100;
    onProgress?.({ id, pct: 100, message: 'Installed' });
    return describe(entry);
  } finally {
    active.delete(id);
  }
}

export function cancelInstall(id) {
  const a = active.get(id);
  if (a) a.controller.abort();
  return !!a;
}

/** Check every file's SHA-256 against the registry. */
export async function verify(id, onProgress) {
  const entry = IMPLEMENTED.find((m) => m.id === id);
  if (!entry) throw new Error('Unknown model.');
  if (entry.archive) return { ok: filesPresent(entry), files: [] };
  const total = entry.files.reduce((a, f) => a + f.size, 0);
  let done = 0;
  const res = [];
  for (const f of entry.files) {
    const p = join(modelDir(id), f.path);
    if (!existsSync(p)) { res.push({ path: f.path, ok: false, reason: 'missing' }); continue; }
    const sha = await sha256File(p, (n) => { done += n; onProgress?.(Math.round((done / total) * 100)); });
    res.push({ path: f.path, ok: sha === f.sha256, reason: sha === f.sha256 ? '' : 'checksum mismatch' });
  }
  return { ok: res.every((r) => r.ok), files: res };
}

export function uninstall(id) {
  const entry = IMPLEMENTED.find((m) => m.id === id);
  if (!entry) throw new Error('Unknown model.');
  if (entry.archive) rmSync(join(STUDIO_HOME, entry.archive.extractTo), { recursive: true, force: true });
  else rmSync(modelDir(id), { recursive: true, force: true });
  clearVerified(id);
  return describe(entry);
}

export function isAvailable(id) {
  const e = byId(id);
  return !!e && IMPLEMENTED.includes(e) && filesPresent(e);
}
export function missingEssentials() {
  return IMPLEMENTED.filter((m) => m.essential && !filesPresent(m)).map((m) => m.id);
}
