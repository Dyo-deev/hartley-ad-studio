/** Help from other computers: the real hub and the real client, with a stand-in for the AI worker. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HelperHub, codeVersion, pack } from '../lib/helpers.mjs';
import { runHelper } from '../lib/helper-client.mjs';
import { Scheduler } from '../lib/scheduler.mjs';

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn) => { for (let i = 0; i < 200; i++) { if (fn()) return; await sleep(15); } assert.fail('waited too long'); };

async function setup(t, worker, info = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-helper-'));
  const hub = new HelperHub({ dir, port: 0 });
  const ctl = new AbortController();
  await hub.setEnabled(true);
  const connect = (over = {}) => runHelper({ studio: `http://127.0.0.1:${hub.port}`, key: hub.settings.key, info: { name: 'Desktop', threads: 8, factor: 0.5, can: ['textVideo', 'lipSync'], ...info }, worker, folder: join(dir, 'away'), signal: ctl.signal, retryMs: 50, beatMs: 20, ...over });
  t.after(async () => { ctl.abort(); await hub.stop(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, hub, ctl, connect };
}

test('helpers: files travel both ways, progress is passed on and no path of the other computer leaks into the result', async (t) => {
  const seen = {};
  const worker = { call: async (method, params, { onProgress }) => {
    Object.assign(seen, { method, params, voice: readFileSync(params.voice, 'utf8') });
    onProgress({ pct: 40, message: 'Matching the mouth' });
    await sleep(80);
    writeFileSync(params.out, 'finished clip');
    return { path: params.out, frames: 12 };
  } };
  const { dir, hub, connect } = await setup(t, worker);
  connect();
  await until(() => hub.find(['lipSync']));
  writeFileSync(join(dir, 'clip.mp4'), 'clip'); writeFileSync(join(dir, 'voice.wav'), 'hello');
  const progress = [];
  const result = await hub.find(['lipSync']).call('lipsync.sync', { path: join(dir, 'clip.mp4'), voice: join(dir, 'voice.wav'), at: 0.3, out: join(dir, 'talk.mp4'), who: 'left' }, { onProgress: (p) => progress.push(p.message) });
  assert.equal(readFileSync(join(dir, 'talk.mp4'), 'utf8'), 'finished clip');
  assert.deepEqual([seen.method, seen.voice, seen.params.at, seen.params.who], ['lipsync.sync', 'hello', 0.3, 'left']);
  assert.deepEqual(result, { frames: 12 });
  assert.ok(progress.includes('Matching the mouth'));
  await until(() => readdirSync(join(dir, 'away', 'jobs')).length === 0);
  assert.equal(hub.find(['pictureVideo']), null, 'it did not say it can do this');
  await assert.rejects(hub.find(['lipSync']).call('image.generate', {}), /cannot do/);
});

test('helpers: a wrong key and another version are refused, a new key locks out the old one', async (t) => {
  const { dir, hub, connect } = await setup(t, {});
  await assert.rejects(connect({ key: 'wrong' }), /Wrong key/);
  const old = hub.settings.key;
  await hub.newKey();
  await assert.rejects(connect({ key: old }), /Wrong key/);
  const r = await fetch(`http://127.0.0.1:${hub.port}/hello`, { method: 'POST', headers: { authorization: `Bearer ${hub.settings.key}` }, body: JSON.stringify({ code: 'older' }) });
  assert.equal(r.status, 409);
  assert.equal(statSync(join(dir, 'helpers.json')).mode & 0o077, 0, 'other users of the computer cannot read the key');
  await hub.setEnabled(false);
  assert.deepEqual([hub.view().listening, hub.view().key], [false, null]);
});

test('helpers: stopping a job stops the work on the other computer', async (t) => {
  let aborted = false;
  const worker = { call: (m, p, { signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => { aborted = true; reject(new Error('stopped')); }); }) };
  const { dir, hub, connect } = await setup(t, worker);
  connect();
  await until(() => hub.find(['textVideo']));
  const ctl = new AbortController();
  const p = hub.find(['textVideo']).call('video.generate', { prompt: 'x', out: join(dir, 'x.mp4'), workdir: join(dir, 'w') }, { signal: ctl.signal });
  await until(() => hub.find(['textVideo'], { free: false }).job?.given);
  await sleep(40);
  ctl.abort();
  await assert.rejects(p, (e) => e.cancelled === true);
  assert.equal(aborted, true);
  assert.equal(existsSync(join(dir, 'x.mp4')), false);
  await until(() => hub.find(['textVideo']));
});

test('helpers: two clips are drawn at the same time, and a job comes back when the other computer disappears', async (t) => {
  const worker = { call: (m, p, { signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('closed'))); }) };
  const { hub, ctl, connect } = await setup(t, worker);
  connect();
  await until(() => hub.find(['textVideo']));
  const s = new Scheduler({ budgetMB: 8000, helperFor: (k, how) => hub.find(k, how) });
  hub.on('change', () => s.poke());
  const where = [];
  let free; const local = new Promise((r) => { free = r; });
  const job = (label, away = ['textVideo']) => s.submit({ kind: 'clip', label, owner: 'py', needMB: 3000, heavy: true, away, run: async (ctx) => { where.push(`${label} ${ctx.helper?.name || 'here'}`); if (ctx.helper) return ctx.helper.call('video.generate', { prompt: 'x' }, ctx); await local; return 'local'; } });
  const only = job('voice', null);
  const clip = job('clip');
  await until(() => where.length === 2);
  assert.deepEqual(where, ['voice here', 'clip Desktop']);
  assert.deepEqual(s.snapshot().running.map((j) => j.helper), [null, 'Desktop']);
  ctl.abort(); // the other computer is switched off
  await until(() => s.snapshot().queued.length === 1);
  free();
  assert.equal(await only.promise, 'local');
  assert.equal(await clip.promise, 'local');
  assert.deepEqual(where, ['voice here', 'clip Desktop', 'clip here']);
});

test('helpers: a computer that loses power gives its job back after a while', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-helper-'));
  const hub = new HelperHub({ dir, port: 0, lostMs: 150 });
  t.after(async () => { await hub.stop(); rmSync(dir, { recursive: true, force: true }); });
  await hub.setEnabled(true);
  const ask = (path, body) => fetch(`http://127.0.0.1:${hub.port}${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${hub.settings.key}` }, body: body && JSON.stringify(body) }).then((r) => r.json());
  const { id } = await ask('/hello', { name: 'Old laptop', can: ['textVideo'], code: codeVersion() });
  const p = hub.find(['textVideo']).call('video.generate', { prompt: 'x' });
  assert.equal((await ask(`/work?id=${id}`)).method, 'video.generate');
  await assert.rejects(p, (e) => e.helperLost === true && /Old laptop/.test(e.message));
  assert.deepEqual(hub.view().helpers, []);
});

test('helpers: a weak computer may take jobs only a helper can do, and says so when it is gone', async () => {
  let helper = { name: 'Desktop', faster: true };
  const s = new Scheduler({ budgetMB: 2000, helperFor: () => helper });
  const spec = { kind: 'clip', label: 'clip', owner: 'py', needMB: 3600, heavy: true, away: ['textVideo'], run: async (ctx) => ctx.helper.name };
  assert.equal(await s.submit(spec).promise, 'Desktop');
  helper = null;
  await assert.rejects(s.submit(spec).promise, /needs about 3600 MB/);
});

test('helpers: only real paths become files', () => {
  const { params, files } = pack({ prompt: 'a/b', path: '/x/in.mp4', out: '/x/out.mp4', poster: '/x/p.jpg', workdir: '/x/w', at: 1 });
  assert.deepEqual(files, { in: ['/x/in.mp4'], out: ['/x/out.mp4', '/x/p.jpg'] });
  assert.deepEqual([params.prompt, params.path, params.poster, params.at], ['a/b', { in: 0, ext: '.mp4' }, { out: 1, ext: '.jpg' }, 1]);
  assert.match(params.workdir.workdir, /^[a-f0-9]{12}$/);
});
