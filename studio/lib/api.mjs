/** The HTTP API: every route the UI (or your own scripts) can call. */
import { createWriteStream, existsSync, mkdirSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { STUDIO_HOME } from './config.mjs';
import { CAPTION_STYLES, TEXT_LOOKS, TEXT_SIZES } from './captions.mjs';
import { LANGUAGE_NAMES, VOICE_FAMILIES, makeBrief, outline } from './director.mjs';
import { detect } from './hardware.mjs';
import * as models from './installer.mjs';
import { CAMERA_MOVES, GRADES, KOKORO_VOICES, MODES, MUSIC_STYLES, SFX_NAMES, SHOTS, TIMES, WEATHER, describeVoice } from './modes.mjs';
import { MOST_CHARACTERS } from './people.mjs';
import { PRESETS } from './render.mjs';
import { UPLOAD_LIMITS } from './stages/library.mjs';
import { TRANSITIONS } from './timeline.mjs';
import { CAMERA_PHRASES, VIDEO_KINDS, VIDEO_QUALITIES, VIDEO_STYLES, VISUAL_PLANS } from './video-specs.mjs';

export const VERSION = '3.0.0';
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const entries = (o) => Object.entries(o).map(([id, v]) => ({ id, ...v }));

/** Requests that start work in the AI runtime. */
const isWork = (m, [a, , b, , d]) => m === 'POST' && (['assets', 'clips', 'voices'].includes(a) || (a === 'projects' && (/^(produce|music|sound|render|qc|characters)$/.test(b) || /^(image|voice|clip|lips|use-take|use-asset|regenerate)$/.test(d))));

export function createApi(studio, { send, clients, json }) {
  const installs = new Map();

  const readBody = (req, limit) => new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(bad(`This is larger than ${Math.round(limit / 1048576)} MB.`, 413)); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
  const readJson = async (req) => {
    const b = await readBody(req, 2 << 20);
    if (!b.length) return {};
    let v;
    try { v = JSON.parse(b.toString('utf8')); } catch { throw bad('Invalid JSON.'); }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad('Expected a JSON object.');
    return v;
  };
  /** Large files go straight to disk, never into memory. */
  const readFile = async (req, limitMB) => {
    const dir = join(STUDIO_HOME, 'tmp');
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `upload-${randomUUID()}`);
    let n = 0;
    const guard = new Transform({ transform(c, _e, cb) { n += c.length; cb(n > limitMB * 1048576 ? bad(`This file is larger than ${limitMB} MB.`, 413) : null, c); } });
    try { await pipeline(req, guard, createWriteStream(tmp)); if (!n) throw bad('The file is empty.'); } catch (e) { rmSync(tmp, { force: true }); throw e; }
    return tmp;
  };

  const system = async () => ({ version: VERSION, country: studio.country, countryNote: studio.country ? null : 'Country unknown: licence rules that depend on the country (for example HunyuanVideo) cannot be applied. Set it in Settings.',
    hardware: studio.hardware, budgetMB: studio.budgetMB, capabilities: studio.capabilities(), home: STUDIO_HOME, data: studio.dataDir, uploads: UPLOAD_LIMITS });
  const options = () => ({
    modes: MODES.map(({ id, name, blurb, arc, sceneSec, music, grade, cameras }) => ({ id, name, blurb, arc, sceneSec, music, grade, cameras })), languages: Object.keys(VOICE_FAMILIES).map((id) => ({ id, name: LANGUAGE_NAMES[id] })),
    voices: KOKORO_VOICES.map(describeVoice), sfx: SFX_NAMES, musicStyles: MUSIC_STYLES, cameraMoves: CAMERA_MOVES, shots: SHOTS, times: TIMES, weather: WEATHER, grades: GRADES, captionStyles: CAPTION_STYLES, transitions: TRANSITIONS,
    textLooks: TEXT_LOOKS, textSizes: Object.keys(TEXT_SIZES), presets: Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label })), qualities: [{ id: 'draft', label: 'Draft, fastest' }, { id: 'standard', label: 'Standard' }, { id: 'high', label: 'High, more steps' }],
    videoQualities: entries(VIDEO_QUALITIES), videoKinds: entries(VIDEO_KINDS), visualPlans: entries(VISUAL_PLANS), videoStyles: entries(VIDEO_STYLES), clipCameras: Object.keys(CAMERA_PHRASES), maxCharacters: MOST_CHARACTERS,
  });

  /** Start something that takes a while: answer at once, report progress through the event stream. */
  const accept = (res, promise) => { promise.catch(() => {}); return json(res, 202, { accepted: true }); };

  async function modelRoutes(req, res, m, [, id, act]) {
    if (!id && m === 'GET') { const list = studio.modelList(); for (const x of list) if (installs.has(x.id)) x.progress = installs.get(x.id); return json(res, 200, { models: list, country: studio.country }); }
    if (act === 'install' && m === 'POST') {
      if (installs.has(id)) throw bad('Already installing.', 409);
      if (studio.modelList().find((x) => x.id === id)?.integration !== 'implemented') throw bad('This model is not integrated, so it cannot be installed.');
      installs.set(id, { pct: 0, message: 'Starting' });
      models.install(id, { onProgress: (p) => { installs.set(id, { pct: p.pct, message: p.message }); send('install', p); } })
        .then(() => send('install', { id, pct: 100, message: 'Installed', done: true }), (e) => send('install', { id, error: e.message, cancelled: !!e.cancelled, done: true }))
        .finally(() => { installs.delete(id); send('models', {}); });
      return json(res, 202, { started: true });
    }
    if (act === 'cancel' && m === 'POST') return json(res, 200, { cancelled: models.cancelInstall(id) });
    if (act === 'verify' && m === 'POST') { const r = await models.verify(id); if (r.ok) models.recordVerified(id, { method: 'sha256', files: r.files.length }); return json(res, 200, r); }
    if (!act && m === 'DELETE') return json(res, 200, models.uninstall(id));
    return null;
  }

  async function assetRoutes(req, res, m, [, id, act], url) {
    if (!id && m === 'GET') return json(res, 200, { assets: studio.assets.list(url.searchParams.get('kind') || undefined) });
    if (!id && m === 'POST') {
      const kind = url.searchParams.get('kind');
      if (!UPLOAD_LIMITS[kind]) throw bad('Say what you are uploading: image, video or audio.');
      const tmp = await readFile(req, UPLOAD_LIMITS[kind]);
      return json(res, 201, await studio.importUpload(tmp, { kind, name: url.searchParams.get('name') || kind }));
    }
    const a = studio.assets.get(id);
    if (!act && m === 'GET') return json(res, 200, { ...a, sizeMB: studio.assets.sizeMB(id) });
    if (!act && m === 'PATCH') { const b = await readJson(req); return json(res, 200, studio._asset(id, { name: String(b.name || a.name).trim().slice(0, 120) || a.name })); }
    if (!act && m === 'DELETE') { studio.deleteAsset(id); return json(res, 200, { ok: true }); }
    if (act === 'continue' && m === 'POST') return json(res, 202, studio.runClip(id));
    if (act === 'project' && m === 'POST') return json(res, 201, studio.projectFromAsset(id, await readJson(req)));
    return null;
  }

  async function sceneRoutes(req, res, m, pid, [sid, act]) {
    if (!sid && m === 'POST') { const b = await readJson(req); return json(res, 201, studio.addScene(pid, b)); }
    if (sid && !act && m === 'DELETE') return json(res, 200, studio.removeScene(pid, sid));
    if (m !== 'POST') return null;
    const b = await readJson(req);
    switch (act) {
      case 'move': return json(res, 200, studio.moveScene(pid, sid, b.to));
      case 'duplicate': return json(res, 200, studio.duplicateScene(pid, sid));
      case 'rewrite': return accept(res, studio.rewriteScene(pid, sid, b.instruction));
      case 'image': return accept(res, studio.sceneImage(pid, sid, { seedOffset: Number(b.seedOffset) || Math.floor(Math.random() * 5000) + 1 }));
      case 'voice': return accept(res, b.asset ? studio.useVoiceRecording(pid, sid, String(b.asset), { text: b.text }) : studio.sceneVoice(pid, sid));
      case 'clip': return accept(res, studio.sceneClip(pid, sid, { again: b.again === true }));
      case 'lips': return accept(res, studio.sceneLips(pid, sid, { again: true }));
      case 'use-version': return json(res, 200, studio.useImageVersion(pid, sid, Number(b.index)));
      case 'use-take': { const p = studio.useClipVersion(pid, sid, Number(b.index)); studio.sceneClip(pid, sid).catch(() => {}); return json(res, 200, p); }
      case 'use-asset': { // an own clip is fitted at once (seconds); a picture waits, because bringing it to life takes minutes
        const p = studio.useAsset(pid, sid, String(b.asset), { animate: b.animate !== false, start: b.start });
        if (p.plan.scenes.find((s) => s.id === sid)?.visualKind === 'upload') studio.sceneClip(pid, sid).catch(() => {});
        return json(res, 200, p);
      }
      case 'save-clip': return json(res, 201, studio.saveClip(pid, sid));
      case 'regenerate': return json(res, 202, startProduction(pid, { regenerate: [sid], autoFix: false, preset: b.preset }));
      default: return null;
    }
  }

  const startProduction = (pid, b) => { studio.produce(pid, { planner: b.planner || 'auto', preset: b.preset || 'tiktok', autoFix: b.autoFix !== false, regenerate: Array.isArray(b.regenerate) ? b.regenerate.map(String) : [] }); return { started: true }; };
  const view = (p) => ({ ...p, sizeMB: Math.round(studio.store.size(p.id) / 1048576), producing: studio.productions.has(p.id), todo: studio.productionPlan(p),
    clipPlans: Object.fromEntries((p.plan?.scenes || []).map((s) => [s.id, { ...studio.clipPlan(p, s), pending: studio.clipPending(p, s), lipsPending: studio.lipsPending(s), lipSeconds: s.lipSync ? studio.lipSeconds(s) : null }])) });

  async function projectRoutes(req, res, m, [, pid, sub, a, b1]) {
    if (!pid) {
      if (m === 'GET') return json(res, 200, { projects: studio.store.list() });
      if (m === 'POST') return json(res, 201, studio.createProject(await readJson(req)));
      return null;
    }
    const p = studio.store.get(pid);
    if (!sub) {
      if (m === 'GET') return json(res, 200, view(p));
      if (m === 'PATCH') { const b = await readJson(req); return json(res, 200, studio.updateBrief(pid, b.brief || b)); }
      if (m === 'DELETE') { studio.deleteProject(pid); return json(res, 200, { ok: true }); }
      return null;
    }
    if (sub === 'scenes') return sceneRoutes(req, res, m, pid, [a, b1]);
    if (sub === 'subtitles' && m === 'GET') { res.writeHead(200, { 'content-type': 'application/x-subrip; charset=utf-8', 'content-disposition': `attachment; filename="${pid}.srt"`, 'cache-control': 'no-store' }); return res.end(studio.subtitles(pid)); }
    if (sub === 'renders' && a && m === 'DELETE') return json(res, 200, studio.deleteRender(pid, a));
    if (sub === 'characters' && a && !b1 && m === 'DELETE') return json(res, 200, studio.removeCharacter(pid, a));
    if (sub === 'plan' && m === 'PATCH') return json(res, 200, studio.patchPlan(pid, await readJson(req)));
    if (sub === 'timeline' && m === 'PUT') return json(res, 200, studio.setTimeline(pid, await readJson(req)));
    if (m !== 'POST') return null;
    if (sub === 'characters' && a && b1 === 'reference') {
      if ((req.headers['content-type'] || '').startsWith('image/')) {
        const asset = await studio.importUpload(await readFile(req, UPLOAD_LIMITS.image), { kind: 'image', name: 'Character photo' });
        const { readFileSync } = await import('node:fs');
        const png = readFileSync(studio.assets.path(asset.id, asset.file));
        studio.deleteAsset(asset.id);
        return accept(res, studio.characterReference(pid, a, { upload: png }));
      }
      const b = await readJson(req);
      return accept(res, studio.characterReference(pid, a, { seedOffset: Number(b.seedOffset) || Math.floor(Math.random() * 1000) }));
    }
    const b = await readJson(req);
    if (sub === 'characters' && a && b1 === 'save') { const c = p.plan?.characters.find((x) => x.id === a); if (!c) throw bad('Character not found.', 404); return json(res, 200, studio.store.librarySave(pid, c)); }
    switch (sub) {
      case 'characters': return json(res, 201, studio.addCharacter(pid, b));
      case 'library': return json(res, 200, studio.addLibraryCharacter(pid, a));
      case 'plan': return accept(res, studio.plan(pid, { planner: b.planner || 'auto' }));
      case 'produce': return json(res, 202, startProduction(pid, b));
      case 'cancel': return json(res, 200, { cancelled: studio.cancelProduction(pid) });
      case 'music': return json(res, 200, studio.useMusic(pid, b.asset ? String(b.asset) : null));
      case 'sound': return accept(res, studio.soundBed(pid));
      case 'assemble': return json(res, 200, studio.assemble(pid));
      case 'render': return accept(res, studio.render(pid, { preset: b.preset || 'tiktok' }));
      case 'qc': return accept(res, studio.qc(pid, b.renderId));
      default: return null;
    }
  }

  return async function route(req, res, url, parts) {
    const m = req.method;
    // Only pages served by this engine may change anything (protects against other web sites open in the same browser).
    if (m !== 'GET' && m !== 'HEAD') {
      const { origin } = req.headers;
      if (origin && new URL(origin).host !== req.headers.host) throw bad('Cross-origin request refused.', 403);
    }
    if (isWork(m, parts)) await studio.runtimeKnown();
    let done = null;
    switch (parts[0]) {
      case 'events': {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
        res.write('retry: 2000\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
        res.write(`event: usage\ndata: ${JSON.stringify(await studio.usageSnapshot())}\n\n`);
        return null;
      }
      case 'system':
        if (!parts[1] && m === 'GET') return json(res, 200, await system());
        if (parts[1] === 'country' && m === 'POST') { const b = await readJson(req); studio.country = String(b.country || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2); return json(res, 200, await system()); }
        if (parts[1] === 'recheck' && m === 'POST') { studio.hardware = await detect(); await studio.checkRuntime(); return json(res, 200, await system()); }
        break;
      case 'helpers':
        if (m === 'GET') return json(res, 200, studio.helpers.view());
        if (m === 'POST' && parts[1] === 'key') return json(res, 200, await studio.helpers.newKey());
        if (m === 'POST' && !parts[1]) { const b = await readJson(req); return json(res, 200, await studio.helpers.setEnabled(b.enabled === true)); }
        break;
      case 'usage': if (m === 'GET') return json(res, 200, await studio.usageSnapshot()); break;
      case 'options': if (m === 'GET') return json(res, 200, options()); break;
      case 'estimate': if (m === 'POST') {
        const b = await readJson(req);
        if (b.kind === 'clip') { const r = studio.clipRequest({ ...b, prompt: b.prompt || 'an estimate' }); return json(res, 200, { seconds: r.estimate, frames: r.frames, parts: r.parts }); }
        const brief = makeBrief({ ...b, idea: b.idea || 'not written yet' }); const { scenes, speakers, narrated } = outline(brief); // read exactly like the project will be
        const seconds = studio.estimateNew({ scenes, characters: brief.characters.length, videoQuality: brief.videoQuality, pace: brief.pace, upscale: brief.upscale });
        return json(res, 200, { scenes: scenes.length, aiScenes: scenes.filter((s) => s.visualKind !== 'camera-move').length, speakers, narrated, length: Math.round(scenes.reduce((t, s) => t + s.seconds, 0)), seconds, measured: !!studio.speed.video });
      } break;
      case 'models': done = await modelRoutes(req, res, m, parts); break;
      case 'assets': done = await assetRoutes(req, res, m, parts, url); break;
      case 'clips': if (m === 'POST') return json(res, 202, await studio.createClip(await readJson(req))); break;
      case 'prompt': if (m === 'POST') { const b = await readJson(req); return json(res, 200, await studio.improvePrompt(b.text, { fromPicture: !!b.fromPicture })); } break;
      case 'voices': if (parts[1] === 'preview' && m === 'POST') {
        const b = await readJson(req);
        const r = await studio.previewVoice(String(b.voice), { text: b.text ? String(b.text).slice(0, 200) : undefined, speed: Math.max(0.7, Math.min(1.3, Number(b.speed) || 1)) });
        return json(res, 200, { url: `/preview/${encodeURIComponent(r.path.split('/').pop())}` });
      } break;
      case 'library': if (parts[1] === 'characters') {
        if (m === 'GET' && !parts[2]) return json(res, 200, { characters: studio.store.libraryList() });
        if (m === 'DELETE' && parts[2]) { studio.store.libraryDelete(parts[2]); return json(res, 200, { ok: true }); }
      } break;
      case 'jobs':
        if (!parts[1] && m === 'GET') return json(res, 200, { ...studio.sched.snapshot(), history: studio.sched.history });
        if (parts[2] === 'cancel' && m === 'POST') return json(res, 200, { cancelled: studio.sched.cancel(parts[1]) });
        break;
      case 'projects': done = await projectRoutes(req, res, m, parts); break;
      default:
    }
    if (done === null && !res.headersSent) return json(res, 404, { error: 'Unknown endpoint' });
    return done;
  };
}
