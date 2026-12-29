/** The real server on an empty computer: no models, no Python packages. Nothing may pretend to work. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'studio-api-'));
process.env.STUDIO_HOME = home;
process.env.STUDIO_PYTHON = join(home, 'no-python-here');
delete process.env.STUDIO_DATA;
const { createApp } = await import('../server.mjs');

let app; let base;
const call = async (method, path, body, headers = {}) => {
  const raw = body instanceof Uint8Array;
  const res = await fetch(base + path, { method, headers: { ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers }, body: body && !raw ? JSON.stringify(body) : body });
  const text = await res.text();
  let data = text; try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, data, headers: res.headers };
};
const get = (p, h) => call('GET', p, undefined, h);
const post = (p, b = {}, h) => call('POST', p, b, h);

test.before(async () => {
  app = await createApp({ country: 'GB' });
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${app.server.address().port}`;
  for (let i = 0; i < 100 && !app.studio.runtime.checked; i++) await new Promise((r) => setTimeout(r, 50));
});
test.after(async () => { app.server.closeAllConnections(); app.server.close(); await app.studio.shutdown(); rmSync(home, { recursive: true, force: true }); });

test('without models every AI feature is shown as unavailable, with a reason', async () => {
  const { data } = await get('/api/system');
  const c = data.capabilities;
  for (const k of ['video', 'image', 'tts', 'asr', 'music', 'sfx', 'motion', 'lipSync', 'qc', 'captions']) assert.equal(c[k].available, false, k);
  assert.ok(c.video.reason && c.lipSync.reason);
  assert.equal(c.video.fromPicture, false);
  const { data: m } = await get('/api/models');
  assert.ok(m.models.length > 30 && m.models.every((x) => !x.available || x.files?.length === 0), 'no model claims to be installed');
});

test('asking for something that cannot run is refused with a clear message, and no half-made item stays behind', async () => {
  const r = await post('/api/clips', { prompt: 'a fox runs through snow' });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /Install these on the Models page first/);
  assert.ok(r.data.missing.includes('fastwan2.2-ti2v-5b'));
  assert.deepEqual((await get('/api/assets')).data.assets, []);
});

test('work that is asked for right after the start waits for the check of the AI runtime', async () => {
  const { studio } = app; const { runtime, checking } = studio;
  studio.runtime = { checked: false, ok: false, detail: 'still starting' };
  studio.checking = new Promise((r) => { setTimeout(() => { studio.runtime = { ...runtime, detail: 'checked now' }; r(); }, 120); });
  try {
    assert.equal((await get('/api/system')).data.capabilities.runtime.checked, false, 'looking around does not wait');
    const r = await post('/api/assets?kind=video&name=a.mp4', new Uint8Array(50));
    assert.match(r.data.error, /checked now/);
  } finally { Object.assign(studio, { runtime, checking }); }
});

test('a video can be planned and edited by hand without any model', async () => {
  const made = await post('/api/projects', { idea: 'My own film', blank: true, visuals: 'ai-video' });
  assert.equal(made.status, 201);
  const p = `/api/projects/${made.data.id}`;
  assert.equal((await post(`${p}/scenes`, {})).status, 201);
  assert.equal((await post(`${p}/scenes`, {})).status, 201);
  let v = (await get(p)).data;
  assert.deepEqual(v.plan.scenes.map((s) => s.index), [1, 2, 3]);
  const [a, b, c] = v.plan.scenes.map((s) => s.id);
  const edit = await call('PATCH', `${p}/plan`, { title: 'Bread', scenes: [{ id: a, visual: 'Dough on a table', narration: 'It starts with flour.', camera: 'push_in', shot: 'nonsense', seconds: 99 }] });
  const s = edit.data.plan.scenes[0];
  assert.deepEqual([edit.data.plan.title, s.visual, s.camera, s.shot, s.seconds], ['Bread', 'Dough on a table', 'push_in', 'medium shot', null]);
  await post(`${p}/scenes/${c}/move`, { to: 0 });
  await call('DELETE', `${p}/scenes/${b}`);
  v = (await get(p)).data;
  assert.deepEqual(v.plan.scenes.map((x) => x.id), [c, a]);
  assert.ok(v.clipPlans[a].pending && v.clipPlans[a].estimate > 0);
  assert.equal((await get('/api/projects')).data.projects.length, 1);
  assert.equal((await call('DELETE', p)).status, 200);
  assert.equal((await get(p)).status, 404);
});

test('a script can be made from the template planner, and the narrator speaks the chosen language', async () => {
  const made = await post('/api/projects', { idea: 'A lighthouse keeper finds a bottle', mode: 'mystery', durationSec: 15, language: 'en-gb' });
  const p = `/api/projects/${made.data.id}`;
  assert.equal((await post(`${p}/plan`, { planner: 'template' })).status, 202);
  let v; for (let i = 0; i < 60 && !v?.plan; i++) { await new Promise((r) => setTimeout(r, 50)); v = (await get(p)).data; }
  assert.equal(v.plan.planner, 'template');
  assert.ok(v.plan.scenes.length >= 3 && v.plan.scenes.every((s) => s.visualKind === 'ai-video' || s.visualKind === 'photo-video'));
  assert.match(v.brief.voice, /^b/, 'a British voice');
  assert.equal((await post(`${p}/plan`, { planner: 'llm' })).status, 202);
  assert.equal((await post('/api/projects', { idea: 'x' })).status >= 400, true, 'an empty idea is refused');
});

test('other web sites, unknown addresses and paths outside the project are refused', async () => {
  assert.equal((await post('/api/projects', { idea: 'A stolen request' }, { origin: 'https://example.com' })).status, 403);
  assert.equal((await get('/api/nothing-here')).status, 404);
  const made = await post('/api/projects', { idea: 'Paths and files', blank: true });
  for (const path of [`/media/${made.data.id}/..%2F..%2F..%2Fsecret`, '/media/..%2F..%2Fetc/passwd', '/assets-media/..%2Fx/clip.mp4', '/preview/..%2F..%2Fx']) {
    const r = await get(path);
    assert.ok(r.status === 400 || r.status === 404, `${path}: ${r.status}`);
  }
});

test('uploads: the kind must be known, and too large or broken files leave nothing behind', async () => {
  assert.equal((await call('POST', '/api/assets?kind=program&name=x', new Uint8Array(10))).status, 400);
  const r = await call('POST', '/api/assets?kind=image&name=x.png', new Uint8Array(10));
  assert.ok(r.status >= 400, 'ten zero bytes are not a picture');
  assert.ok(r.data.error);
  const text = await call('POST', '/api/assets?kind=image&name=photo.png', new TextEncoder().encode('this is not a picture at all'));
  assert.deepEqual([text.status, /JPEG, PNG or WebP/.test(text.data.error)], [422, true]);
  const heic = await call('POST', '/api/assets?kind=image&name=IMG_1.HEIC', new TextEncoder().encode('\0\0\0\x18ftypheic\0\0\0\0'));
  assert.deepEqual([heic.status, /HEIC/.test(heic.data.error)], [422, true]);
  assert.deepEqual((await get('/api/assets')).data.assets, []);
  assert.deepEqual(readdirSync(join(home, 'tmp')), []);
});

test('media files can be read in parts, as phones and video players ask for them', async () => {
  const made = await post('/api/projects', { idea: 'Range requests', blank: true });
  writeFileSync(app.studio.store.assetPath(made.data.id, 'x.mp4'), '0123456789');
  const r = await get(`/media/${made.data.id}/x.mp4`, { range: 'bytes=2-4' });
  assert.deepEqual([r.status, String(r.data), r.headers.get('content-range')], [206, '234', 'bytes 2-4/10']);
  assert.equal((await get(`/media/${made.data.id}/x.mp4`, { range: 'bytes=50-' })).status, 416);
});
