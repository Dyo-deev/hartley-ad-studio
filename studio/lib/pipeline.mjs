/**
 * The studio engine. This file owns the shared services (store, library, scheduler, workers) and says what works on this
 * computer; each production stage lives in its own file under stages/ and is added to the class at the bottom.
 */
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { DATA_DIR, FFMPEG, PYTHON, STUDIO_HOME, detectCountry, ensureDirs } from './config.mjs';
import { detect, memoryLimitMB, usage } from './hardware.mjs';
import { Scheduler } from './scheduler.mjs';
import { PyWorker } from './pyworker.mjs';
import { Llm, llmAvailable } from './llm.mjs';
import { Store } from './store.mjs';
import { AssetStore } from './assets.mjs';
import * as models from './installer.mjs';
import { KOKORO_VOICES, MUSIC_STYLES, SFX_NAMES } from './modes.mjs';
import { PRESETS } from './render.mjs';
import { HelperHub } from './helpers.mjs';
import { HELPER_SKILLS, MODEL_SETS, NEED } from './needs.mjs';
import { isOutdated } from './timeline.mjs';
import { estimateSeconds, guessFactor } from './video-specs.mjs';
import { planStage } from './stages/plan.mjs';
import { pictureStage } from './stages/pictures.mjs';
import { clipStage } from './stages/clips.mjs';
import { libraryStage } from './stages/library.mjs';
import { soundStage } from './stages/sound.mjs';
import { lipStage } from './stages/lips.mjs';
import { deliverStage } from './stages/deliver.mjs';
import { produceStage } from './stages/produce.mjs';

const IDLE_MS = 5 * 60 * 1000;
const PERF_FILE = join(STUDIO_HOME, 'speed.json');
const LIPS_PER_FRAME = 1; // seconds, measured on the computer the estimates come from

export class Studio extends EventEmitter {
  constructor() {
    super();
    this.country = '';
    this.py = new PyWorker(); // big generators: pictures and video
    this.aux = new PyWorker(); // small quick jobs: voices, faces, sound, uploads. They need not wait for a long video job
    this.llm = new Llm();
    this.productions = new Map();
    this.runtime = { checked: false, ok: false, detail: 'still starting' };
    this.lastUsed = { py: Date.now(), aux: Date.now(), llm: Date.now() };
    this.speed = { video: null, lips: null, picture: null, runs: 0 };
  }

  async init({ country, dataDir = DATA_DIR } = {}) {
    ensureDirs();
    this.dataDir = dataDir;
    this.country = country || detectCountry();
    this.hardware = await detect();
    try { this.speed = { ...this.speed, ...JSON.parse(readFileSync(PERF_FILE, 'utf8')) }; } catch { /* first run */ }
    const limit = memoryLimitMB();
    this.budgetMB = limit - Math.max(900, Math.round(limit * 0.12));
    this.store = new Store(dataDir);
    this.assets = new AssetStore(dataDir);
    this.helpers = new HelperHub({ localFactor: () => this.videoFactor });
    this.sched = new Scheduler({ budgetMB: this.budgetMB, helperFor: (skills, how) => this.helpers.find(skills, how) });
    this.helpers.on('change', () => { this.emit('system', {}); this.sched.poke(); });
    await this.helpers.start();
    this.sched.registerOwner('py', { rssMB: () => this.py.rssMB(), evict: () => this.py.evict() });
    this.sched.registerOwner('aux', { rssMB: () => this.aux.rssMB(), evict: () => this.aux.evict() });
    this.sched.registerOwner('llm', { rssMB: () => this.llm.rssMB(), evict: () => this.llm.stop() });
    this.sched.on('job', (j) => {
      if (j.state === 'done' || j.state === 'failed' || j.state === 'cancelled') this.lastUsed[j.owner] = Date.now();
      this.emit('job', j);
    });
    this.reaper = setInterval(() => this._reapIdle(), 30000);
    this.reaper.unref();
    this.checking = this.checkRuntime().catch(() => {});
    // Work interrupted by a restart must not look as if it were still running.
    for (const meta of this.store.list()) {
      const p = this.store.get(meta.id);
      if (p.production?.state === 'running') this.store.update(meta.id, (x) => { x.production = { ...x.production, state: 'interrupted', message: 'The engine restarted while this was running. Press Continue: finished work is kept, also the finished passes of a half-drawn clip.' }; });
    }
    for (const a of this.assets.list()) if (a.status === 'queued' || a.status === 'working') this.assets.update(a.id, { status: 'interrupted', error: 'The engine restarted while this was being made. Press Continue: finished passes are kept.' });
    return this;
  }

  async _reapIdle() {
    const running = (o) => [...this.sched.running.values()].some((j) => j.owner === o);
    for (const [name, impl] of [['py', this.py], ['aux', this.aux], ['llm', this.llm]]) {
      if (impl.alive && !running(name) && Date.now() - this.lastUsed[name] > IDLE_MS) await impl.stop();
    }
  }

  async shutdown() {
    clearInterval(this.reaper);
    for (const p of this.productions.values()) p.controller.abort();
    this.store.flush();
    await Promise.allSettled([this.helpers.stop(), this.py.stop(), this.aux.stop(), this.llm.stop()]);
  }

  /** Right after the start, work that needs the AI runtime waits for its check (some seconds) instead of being refused. */
  runtimeKnown() { return this.runtime.checked ? null : Promise.race([this.checking, new Promise((r) => { setTimeout(r, 60000).unref(); })]); }

  /** Can the Python environment really import the AI libraries? */
  async checkRuntime() {
    const code = 'import sys; sys.modules["openvino_telemetry"] = None; import torch, diffusers, transformers, onnxruntime, openvino, gguf, cv2, soundfile, scipy, numpy, kokoro_onnx, faster_whisper, PIL; print("PyTorch", torch.__version__, "OpenVINO", openvino.__version__.split("-")[0])';
    const out = await new Promise((resolve) => {
      const p = spawn(PYTHON, ['-I', '-c', code], { env: { ...process.env, HF_HUB_OFFLINE: '1' } });
      let o = ''; let e = '';
      p.stdout.on('data', (d) => { o += d; }); p.stderr.on('data', (d) => { e += d; });
      p.on('error', (er) => resolve({ ok: false, detail: er.message }));
      p.on('close', (c) => resolve(c === 0 ? { ok: true, detail: o.trim() } : { ok: false, detail: (e.trim().split('\n').pop() || 'import failed').slice(0, 240) }));
    });
    const ff = await new Promise((resolve) => { const p = spawn(FFMPEG, ['-version']); let o = ''; p.stdout.on('data', (d) => { o += d; }); p.on('error', () => resolve(null)); p.on('close', (c) => resolve(c === 0 ? o.split('\n')[0] : null)); });
    this.runtime = { checked: true, ok: out.ok, detail: out.detail, python: PYTHON, ffmpeg: ff };
    this.emit('system', { runtime: out.ok });
    return this.runtime;
  }

  // ---------------------------------------------------------------------------------------- what works here
  modelList() { return models.list({ country: this.country, cuda: this.hardware?.cuda }); }
  modelsOk(ids) { return ids.every((id) => models.isAvailable(id)); }
  /** Can a skill be used, on this computer or on a connected helper? */
  canDo(skill) { return this._away(skill) || (this.runtime.ok && this.budgetMB >= NEED[HELPER_SKILLS[skill].need] && this.modelsOk(HELPER_SKILLS[skill].models)); }
  _away(skill) { return !!this.helpers?.find([skill], { free: false }); }
  /** The models that must be installed here for these skills: none for what a helper does. */
  modelsFor(...skills) { return skills.flatMap((k) => (this._away(k) ? [] : HELPER_SKILLS[k].models)); }
  lipsReady() { return this.canDo('lipSync'); }
  llmReady() { return llmAvailable() && this.modelsOk(MODEL_SETS.writer); }

  /** How much slower (above 1) or faster this computer is than the one the time estimates were measured on. */
  get videoFactor() { return this.speed.video || guessFactor(this.hardware?.cpu); }
  noteVideoSpeed(actual, predicted) {
    if (!(actual > 0) || !(predicted > 0)) return;
    const now = actual / predicted;
    this._noteSpeed({ video: +(this.speed.video ? this.speed.video * 0.6 + now * 0.4 : now).toFixed(3), runs: (this.speed.runs || 0) + 1 });
  }
  _noteSpeed(patch) {
    this.speed = { ...this.speed, ...patch };
    try { writeFileSync(PERF_FILE, JSON.stringify(this.speed)); } catch { /* estimates stay approximate */ }
  }

  capabilities() {
    const S = MODEL_SETS;
    const m = (...sets) => this.modelsOk(sets.flat());
    const rt = this.runtime.ok;
    const picture = rt && m(S.picture);
    const fits = this.budgetMB >= NEED.video;
    const can = (k) => rt && this.canDo(k);
    const lips = can('lipSync');
    const noRuntime = this.runtime.checked ? 'The Python AI runtime is not ready.' : 'The AI runtime is still starting.';
    const noVideo = !fits ? `The video model needs about ${NEED.video} MB of free memory; this computer can offer ${this.budgetMB} MB.` : !rt ? noRuntime : 'The video models are not installed yet.';
    return {
      runtime: this.runtime,
      planner: { llm: this.llmReady(), template: true },
      video: { available: can('textVideo'), fromPicture: can('pictureVideo'), smooth: can('smooth'), upscale: can('upscale'), reason: can('textVideo') ? '' : noVideo,
        method: 'FastWan 2.2 TI2V 5B, a video diffusion model running on this computer', clipSeconds: estimateSeconds({ quality: 'standard', frames: 49, seconds: 3, factor: this.videoFactor }), measured: !!this.speed.video },
      image: { available: picture, identity: picture && m(S.face), method: 'Realistic Vision V5.1 with LCM-LoRA', secondsPerImage: rt ? this.pictureSeconds() : 0 },
      motion: { available: rt && m(S.depth), method: 'Camera move over a still picture using depth (not AI video)' },
      tts: { available: rt && m(S.voice), voices: KOKORO_VOICES.length },
      asr: { available: rt && m(['faster-whisper-base.en']), language: 'English' },
      music: { available: rt, method: 'Synthesised by the studio (not a neural model)', styles: MUSIC_STYLES },
      sfx: { available: rt, method: 'Synthesised by the studio (not a neural model)', names: SFX_NAMES },
      captions: { available: m(['font-poppins']) },
      render: { available: !!this.runtime.ffmpeg, presets: Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label })) },
      qc: { available: rt && m(['opencv-yunet-sface']) },
      lipSync: { available: lips, reason: lips ? '' : this.budgetMB < NEED.lipsync ? `Lip-sync needs about ${NEED.lipsync} MB of free memory; this computer can offer ${this.budgetMB} MB.` : !rt ? noRuntime : 'The lip-sync models are not installed yet.', method: 'MuseTalk 1.5', secondsPerFrame: this.speed.lips || +(LIPS_PER_FRAME * guessFactor(this.hardware?.cpu)).toFixed(2) },
    };
  }

  requireModels(ids) {
    const missing = ids.filter((id) => !models.isAvailable(id));
    if (missing.length) {
      const names = missing.map((id) => this.modelList().find((x) => x.id === id)?.name || id);
      throw Object.assign(new Error(`Install these on the Models page first: ${names.join(', ')}.`), { status: 409, missing });
    }
    if (!this.runtime.ok) throw Object.assign(new Error(`The Python AI runtime is not ready (${this.runtime.detail}). Run "npm run studio:setup".`), { status: 409 });
  }

  // ---------------------------------------------------------------------------------------- shared by the stages
  _emitProject(pid) { this.emit('project', { id: pid, updatedAt: this.store.get(pid).updatedAt }); }
  _update(pid, fn, ev) { const p = this.store.update(pid, (x) => { fn(x); if (isOutdated(x)) x.timeline.outdated = true; }, ev); this._emitProject(pid); return p; }
  _asset(id, patch) { const a = this.assets.update(id, patch); this.emit('asset', a); return a; }

  /** Queue a job. `ctl` cancels it together with a whole production. */
  _submit(pid, spec, ctl) {
    const h = this.sched.submit({ ...spec, project: pid });
    if (ctl) { if (ctl.signal.aborted) h.cancel(); else ctl.signal.addEventListener('abort', () => h.cancel(), { once: true }); }
    if (pid) h.promise.catch((e) => { if (!e.cancelled) { try { this.store.update(pid, (p) => { p.history.push({ at: Date.now(), event: 'job-failed', detail: `${spec.label}: ${e.message}` }); }); } catch { /* the project was deleted */ } } });
    return h.promise;
  }
  _py(ctx, method, params, span) { return this._call(ctx.helper || this.py, ctx, method, params, span); }
  _aux(ctx, method, params, span) { return this._call(this.aux, ctx, method, params, span); }
  _call(worker, ctx, method, params, [from, to] = [0, 100]) {
    return worker.call(method, params, { signal: ctx.signal, label: ctx.label, onProgress: (m) => ctx.progress(from + ((to - from) * m.pct) / 100, m.message) });
  }

  async usageSnapshot() {
    const u = await usage();
    const w = (x) => ({ alive: x.alive, rssMB: x.rssMB() });
    return { ...u, scheduler: this.sched.snapshot(), workers: { py: w(this.py), aux: w(this.aux), llm: w(this.llm) } };
  }
}

Object.assign(Studio.prototype, planStage, pictureStage, clipStage, libraryStage, soundStage, lipStage, deliverStage, produceStage);
