/** The studio engine: owns the store, scheduler, workers and every production stage. */
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { DATA_DIR, FFMPEG, PYTHON, detectCountry, ensureDirs } from './config.mjs';
import { detect, memoryLimitMB, usage } from './hardware.mjs';
import { Scheduler } from './scheduler.mjs';
import { PyWorker } from './pyworker.mjs';
import { Llm, llmAvailable } from './llm.mjs';
import { Store } from './store.mjs';
import * as models from './installer.mjs';
import { IMPLEMENTED } from './registry.mjs';
import { LANGUAGES, characterPrompt, makeBrief, normalizePlan, planFromTemplate, planWithLlm, scenePrompt } from './director.mjs';
import { CAMERA_MOVES, KOKORO_VOICES, MUSIC_STYLES, SFX_NAMES, SHOTS, describeVoice, getMode } from './modes.mjs';
import { buildTimeline, sanitizeTimeline } from './timeline.mjs';
import { renderTimeline, PRESETS } from './render.mjs';
import { runQc } from './qc.mjs';

const NEED = { image: 5800, embed: 3300, depth: 1100, speech: 900, faces: 600, synth: 700, llm: 3800, render: 1200 };
const QUALITY = { draft: { width: 384, height: 672, steps: 4 }, standard: { width: 512, height: 896, steps: 5 }, high: { width: 512, height: 896, steps: 8 } };
const IDLE_MS = 5 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Studio extends EventEmitter {
  constructor() {
    super();
    this.country = '';
    this.py = new PyWorker();
    this.llm = new Llm();
    this.productions = new Map();
    this.runtime = { checked: false, ok: false, detail: 'not checked' };
    this.lastUsed = { py: Date.now(), llm: Date.now() };
  }

  async init({ country } = {}) {
    ensureDirs();
    this.country = country || detectCountry();
    this.hardware = await detect();
    const limit = memoryLimitMB();
    this.budgetMB = limit - Math.max(900, Math.round(limit * 0.12));
    this.store = new Store(DATA_DIR);
    this.sched = new Scheduler({ budgetMB: this.budgetMB });
    this.sched.registerOwner('py', { rssMB: () => this.py.rssMB(), evict: () => this.py.evict() });
    this.sched.registerOwner('llm', { rssMB: () => this.llm.rssMB(), evict: () => this.llm.stop() });
    this.sched.on('job', (j) => {
      if (j.state === 'done' || j.state === 'failed' || j.state === 'cancelled') this.lastUsed[j.owner] = Date.now();
      this.emit('job', j);
    });
    this.reaper = setInterval(() => this.#reapIdle(), 30000);
    this.reaper.unref();
    this.checkRuntime().catch(() => {});
    // projects interrupted by a restart must not look like they are still running
    for (const meta of this.store.list()) {
      const p = this.store.get(meta.id);
      if (p.production?.state === 'running') this.store.update(meta.id, (x) => { x.production = { ...x.production, state: 'interrupted', message: 'The engine restarted while this was running. Press Produce to continue; finished work is kept.' }; });
    }
    return this;
  }

  async #reapIdle() {
    const running = (o) => [...this.sched.running.values()].some((j) => j.owner === o);
    if (this.py.alive && !running('py') && Date.now() - this.lastUsed.py > IDLE_MS) await this.py.stop();
    if (this.llm.alive && !running('llm') && Date.now() - this.lastUsed.llm > IDLE_MS) await this.llm.stop();
  }

  async shutdown() {
    clearInterval(this.reaper);
    for (const p of this.productions.values()) p.controller.abort();
    this.store.flush();
    await Promise.allSettled([this.py.stop(), this.llm.stop()]);
  }

  /** Is the Python environment really able to import the AI libraries? */
  async checkRuntime() {
    const code = 'import torch, diffusers, transformers, onnxruntime, cv2, soundfile, scipy, numpy, kokoro_onnx, faster_whisper, PIL; print(torch.__version__, "cuda" if torch.cuda.is_available() else "cpu")';
    const out = await new Promise((resolve) => {
      const p = spawn(PYTHON, ['-I', '-c', code], { env: { ...process.env, HF_HUB_OFFLINE: '1' } });
      let o = ''; let e = '';
      p.stdout.on('data', (d) => { o += d; }); p.stderr.on('data', (d) => { e += d; });
      p.on('error', (er) => resolve({ ok: false, detail: er.message }));
      p.on('close', (c) => resolve(c === 0 ? { ok: true, detail: o.trim() } : { ok: false, detail: (e.trim().split('\n').pop() || 'import failed').slice(0, 240) }));
    });
    const ff = await new Promise((resolve) => { const p = spawn(FFMPEG, ['-version']); let o = ''; p.stdout.on('data', (d) => { o += d; }); p.on('error', () => resolve(null)); p.on('close', (c) => resolve(c === 0 ? o.split('\n')[0] : null)); });
    this.runtime = { checked: true, ok: out.ok, detail: out.detail, python: PYTHON, ffmpeg: ff };
    return this.runtime;
  }

  // ---------------------------------------------------------------------------------------- system info
  modelList() { return models.list({ country: this.country, cuda: this.hardware?.cuda }); }
  modelsOk(ids) { return ids.every((id) => models.isAvailable(id)); }
  llmReady() { return llmAvailable() && models.isAvailable('qwen3-4b-instruct-2507-q4km') && models.isAvailable('llama-cpp'); }

  capabilities() {
    const m = (...ids) => this.modelsOk(ids);
    const rt = this.runtime.ok;
    const imageReady = rt && m('realistic-vision-v5.1', 'sd-vae-ft-mse', 'sd15-config', 'lcm-lora-sd15', 'ip-adapter-plus-face-sd15');
    return {
      runtime: this.runtime,
      planner: { llm: this.llmReady(), template: true },
      image: { available: imageReady, identity: imageReady && m('clip-vit-h-image-encoder', 'opencv-yunet-sface'), method: 'Realistic Vision V5.1 + LCM-LoRA (CPU)', secondsPerImage: this.hardware?.cuda ? null : 130 },
      motion: { available: rt && m('depth-anything-v2-small'), method: 'Depth-parallax camera moves (not generative video)' },
      video: { available: false, reason: 'Generative video models need a CUDA GPU or more than 8 GB of RAM; none can be verified on this machine. Scenes are real photographic stills with depth-based camera motion.' },
      tts: { available: rt && m('kokoro-v1.0'), voices: KOKORO_VOICES.length },
      asr: { available: rt && m('faster-whisper-base.en'), language: 'English' },
      music: { available: rt, method: 'Procedural synthesis (non-neural)', styles: MUSIC_STYLES },
      sfx: { available: rt, method: 'Procedural synthesis (non-neural)', names: SFX_NAMES },
      captions: { available: m('font-poppins') },
      render: { available: !!this.runtime.ffmpeg, presets: Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label })) },
      qc: { available: rt && m('opencv-yunet-sface') },
      lipSync: { available: false, reason: 'No lip-sync engine runs on this hardware. MuseTalk (MIT) needs a GPU and heavy dependencies; Wav2Lip is not licensed for monetised content. Speech is voice-over and characters are never shown speaking.' },
    };
  }

  requireModels(ids) {
    const missing = ids.filter((id) => !models.isAvailable(id));
    if (missing.length) throw Object.assign(new Error(`Install these in Models first: ${missing.join(', ')}.`), { status: 409, missing });
    if (!this.runtime.ok) throw Object.assign(new Error(`The Python AI runtime is not ready (${this.runtime.detail}). Run "npm run studio:setup".`), { status: 409 });
  }

  // ---------------------------------------------------------------------------------------- helpers
  #emitProject(pid) { this.emit('project', { id: pid, updatedAt: this.store.get(pid).updatedAt }); }
  #update(pid, fn, ev) { const p = this.store.update(pid, fn, ev); this.#emitProject(pid); return p; }

  #submit(pid, spec, ctl) {
    const h = this.sched.submit({ ...spec, project: pid });
    if (ctl) { if (ctl.signal.aborted) h.cancel(); else ctl.signal.addEventListener('abort', () => h.cancel(), { once: true }); }
    h.promise.catch((e) => { if (!e.cancelled) this.store.update(pid, (p) => { p.history.push({ at: Date.now(), event: 'job-failed', detail: `${spec.label}: ${e.message}` }); }); });
    return h.promise;
  }
  #py(ctx, method, params) { return this.py.call(method, params, { signal: ctx.signal, onProgress: (m) => ctx.progress(m.pct, m.message) }); }

  createProject(input) {
    const brief = makeBrief(input);
    brief.quality = QUALITY[input.quality] ? input.quality : 'standard';
    const p = this.store.create(brief);
    this.emit('project', { id: p.id });
    return p;
  }

  updateBrief(pid, input) {
    const p = this.store.get(pid);
    const merged = makeBrief({ ...p.brief, ...input, seed: input.seed ?? p.brief.seed });
    merged.quality = QUALITY[input.quality] ? input.quality : (p.brief.quality || 'standard');
    const voiceChanged = ['voice', 'speed', 'language'].some((k) => merged[k] !== p.brief[k]);
    this.#update(pid, (x) => {
      x.brief = merged;
      if (voiceChanged) for (const s of x.plan?.scenes || []) if (s.audio?.voicePath) s.audio.stale = true; // new narrator: every scene needs a new recording
    }, voiceChanged ? 'narrator-changed' : undefined);
    return this.store.get(pid);
  }

  /** Make an earlier generated image the current one for a scene (its camera move is then stale). */
  useImageVersion(pid, sid, index) {
    const p = this.store.get(pid);
    const scene = p.plan?.scenes.find((s) => s.id === sid);
    const v = scene?.image?.versions?.[index];
    if (!v) throw Object.assign(new Error('That image version does not exist.'), { status: 404 });
    this.#update(pid, (x) => {
      const s = x.plan.scenes.find((k) => k.id === sid);
      s.image = { ...s.image, path: v.path, seed: v.seed, stale: false, check: null };
      if (s.motion) s.motion.stale = true;
    }, { event: 'image-version', detail: `scene ${scene.index} -> version ${index + 1}` });
    return this.store.get(pid);
  }

  // ---------------------------------------------------------------------------------------- stage: plan
  async plan(pid, { planner = 'auto', ctl } = {}) {
    const p = this.store.get(pid);
    const useLlm = planner === 'template' ? false : this.llmReady();
    if (planner === 'llm' && !useLlm) throw Object.assign(new Error('The local language model is not installed. Open Models and install "Qwen3 4B" and "llama.cpp", or use the template planner.'), { status: 409 });
    const brief = p.brief;
    return this.#submit(pid, {
      kind: 'plan', label: useLlm ? 'Write script and storyboard (local language model)' : 'Build storyboard (template planner)', owner: useLlm ? 'llm' : 'node', needMB: useLlm ? NEED.llm : 0, heavy: useLlm,
      run: async (ctx) => {
        const plan = useLlm ? await planWithLlm(brief, this.llm, { signal: ctx.signal, onProgress: ctx.progress }) : planFromTemplate(brief);
        this.#update(pid, (x) => { x.plan = plan; x.status = 'planned'; x.timeline = null; x.qc = null; }, { event: 'planned', detail: `${plan.planner} planner, ${plan.scenes.length} scenes` });
        return plan;
      },
    }, ctl);
  }

  /** Edit the plan by hand. Changing what a scene shows or says marks its generated assets as stale. */
  patchPlan(pid, patch) {
    const p = this.store.get(pid);
    if (!p.plan) throw Object.assign(new Error('There is no plan yet.'), { status: 409 });
    const str = (v, n = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    this.#update(pid, (x) => {
      const plan = x.plan;
      if (patch.title !== undefined) plan.title = str(patch.title, 80);
      if (patch.music?.style && MUSIC_STYLES.includes(patch.music.style)) { plan.music.style = patch.music.style; if (plan.music.path) plan.music.stale = true; }
      if (patch.grade) plan.grade = patch.grade;
      for (const c of patch.characters || []) {
        const t = plan.characters.find((k) => k.id === c.id);
        if (!t) continue;
        for (const k of ['name', 'role', 'appearance', 'wardrobe']) if (c[k] !== undefined) t[k] = str(c[k], k === 'appearance' ? 220 : 120);
        if (c.voice && KOKORO_VOICES.includes(c.voice)) t.voice = c.voice;
        if (c.appearance !== undefined || c.wardrobe !== undefined) t.referenceStale = !!t.reference;
      }
      for (const l of patch.locations || []) {
        const t = plan.locations.find((k) => k.id === l.id);
        if (!t) continue;
        for (const k of ['name', 'description', 'lighting', 'timeOfDay', 'weather']) if (l[k] !== undefined) t[k] = str(l[k], 200);
        for (const s of plan.scenes) if (s.locationId === t.id && s.image) s.image.stale = true;
      }
      for (const s of patch.scenes || []) {
        const t = plan.scenes.find((k) => k.id === s.id);
        if (!t) continue;
        if (s.narration !== undefined) { t.narration = str(s.narration, 600); if (t.audio) t.audio.stale = true; if (t.motion) t.motion.stale = true; }
        if (s.dialogue !== undefined && Array.isArray(s.dialogue)) { t.dialogue = s.dialogue.slice(0, 6).map((d) => ({ characterId: String(d.characterId), line: str(d.line, 200) })).filter((d) => d.line); if (t.audio) t.audio.stale = true; }
        let imageChanged = false;
        if (s.visual !== undefined) { t.visual = str(s.visual, 260); imageChanged = true; }
        if (s.lighting !== undefined) { t.lighting = str(s.lighting, 100); imageChanged = true; }
        if (s.shot && SHOTS.includes(s.shot)) { t.shot = s.shot; imageChanged = true; }
        if (s.locationId && plan.locations.some((l) => l.id === s.locationId)) { t.locationId = s.locationId; imageChanged = true; }
        if (Array.isArray(s.characterIds)) { t.characterIds = s.characterIds.filter((id) => plan.characters.some((c) => c.id === id)).slice(0, 2); imageChanged = true; }
        if (s.camera && CAMERA_MOVES.includes(s.camera)) { t.camera = s.camera; if (t.motion) t.motion.stale = true; }
        if (Array.isArray(s.sfx)) { t.sfx = s.sfx.filter((n) => SFX_NAMES.includes(n)).slice(0, 3); if (t.audio) t.audio.sfxStale = true; }
        if (imageChanged && t.image) { t.image.stale = true; if (t.motion) t.motion.stale = true; }
      }
      x.timeline = x.timeline; // keep; rebuilt on assemble
    }, 'plan-edited');
    return this.store.get(pid);
  }

  // ---------------------------------------------------------------------------------------- stage: characters
  async characterReference(pid, cid, { upload, seedOffset = 0, ctl } = {}) {
    this.requireModels(['realistic-vision-v5.1', 'sd-vae-ft-mse', 'sd15-config', 'lcm-lora-sd15', 'ip-adapter-plus-face-sd15', 'clip-vit-h-image-encoder', 'opencv-yunet-sface']);
    const p = this.store.get(pid);
    const ch = p.plan?.characters.find((c) => c.id === cid);
    if (!ch) throw Object.assign(new Error('Character not found.'), { status: 404 });
    const q = QUALITY[p.brief.quality] || QUALITY.standard;
    return this.#submit(pid, {
      kind: 'character', label: `Character reference: ${ch.name}`, owner: 'py', needMB: NEED.image, heavy: true,
      run: async (ctx) => {
        const dir = `assets/characters/${cid}`;
        const n = (ch.reference?.versions || 0) + 1;
        let imageRel = `${dir}/ref-v${n}.png`;
        let source = 'generated';
        if (upload) {
          writeFileSync(this.store.assetPath(pid, imageRel), upload);
          source = 'uploaded';
        } else {
          mkdirSync(this.store.assetPath(pid, dir), { recursive: true });
          const sp = characterPrompt(ch);
          await this.#py(ctx, 'image.generate', { parts: sp.parts, seed: ch.seed + seedOffset + n * 17, out: this.store.assetPath(pid, imageRel), width: q.width, height: Math.round(q.width * 1.5 / 8) * 8, steps: q.steps + 1, guidance: 1.5 });
        }
        ctx.progress(70, 'Learning the face');
        const embRel = `${dir}/ref-v${n}.pt`;
        const emb = await this.#py(ctx, 'image.embed_reference', { image: this.store.assetPath(pid, imageRel), out: this.store.assetPath(pid, embRel) });
        if (!emb.faceFound) throw new Error(upload ? 'No face was found in that photo. Use a clear, front-facing photo.' : 'The generated reference has no detectable face. Press Regenerate to try another seed.');
        this.#update(pid, (x) => {
          const c = x.plan.characters.find((k) => k.id === cid);
          c.reference = { image: imageRel, embedding: embRel, source, versions: n };
          c.referenceStale = false;
          for (const s of x.plan.scenes) if (s.characterIds.includes(cid) && s.image) s.image.stale = true;
        }, { event: 'character-reference', detail: `${ch.name} (${source})` });
        return { image: imageRel };
      },
    }, ctl);
  }

  addLibraryCharacter(pid, libId) {
    const p = this.store.get(pid);
    if (!p.plan) throw Object.assign(new Error('Create the plan first.'), { status: 409 });
    if (p.plan.characters.length >= 3) throw Object.assign(new Error('A video can have at most 3 characters.'), { status: 400 });
    const { profile, reference } = this.store.libraryImport(pid, libId);
    const id = `c${Math.max(0, ...p.plan.characters.map((c) => Number(c.id.slice(1)))) + 1}`;
    this.#update(pid, (x) => { x.plan.characters.push({ id, name: profile.name, role: profile.role, gender: profile.gender, appearance: profile.appearance, wardrobe: profile.wardrobe, voice: profile.voice, seed: Date.now() % 100000, reference: { ...reference, versions: 1 } }); }, { event: 'character-imported', detail: profile.name });
    return this.store.get(pid);
  }

  // ---------------------------------------------------------------------------------------- stage: scene image
  async sceneImage(pid, sid, { seedOffset = 0, ctl } = {}) {
    this.requireModels(['realistic-vision-v5.1', 'sd-vae-ft-mse', 'sd15-config', 'lcm-lora-sd15', 'ip-adapter-plus-face-sd15']);
    const p = this.store.get(pid);
    const scene = p.plan?.scenes.find((s) => s.id === sid);
    if (!scene) throw Object.assign(new Error('Scene not found.'), { status: 404 });
    return this.#submit(pid, {
      kind: 'scene-image', label: `Image: scene ${scene.index}`, owner: 'py', needMB: NEED.image, heavy: true,
      run: async (ctx) => {
        const cur = this.store.get(pid);
        const sc = cur.plan.scenes.find((s) => s.id === sid);
        const sp = scenePrompt(cur.plan, sc, cur.brief);
        const q = QUALITY[cur.brief.quality] || QUALITY.standard;
        const v = (sc.image?.versions?.length || 0) + 1;
        const rel = `assets/scenes/${sid}/image-v${v}.png`;
        mkdirSync(this.store.assetPath(pid, `assets/scenes/${sid}`), { recursive: true });
        const seed = sc.seed + seedOffset;
        const res = await this.#py(ctx, 'image.generate', { parts: sp.parts, refs: sp.refs.map((r) => this.store.assetPath(pid, r)), ipScale: sp.ipScale, seed, out: this.store.assetPath(pid, rel), width: q.width, height: q.height, steps: q.steps, guidance: 1.5 });
        this.#update(pid, (x) => {
          const s = x.plan.scenes.find((k) => k.id === sid);
          const versions = [...(s.image?.versions || []), { path: rel, seed, at: Date.now() }];
          s.image = { path: rel, prompt: res.prompt, seed, seconds: res.seconds, identityRefs: res.identityRefs, width: res.width, height: res.height, versions, stale: false, check: null };
          if (s.motion) s.motion.stale = true;
        }, { event: 'scene-image', detail: `scene ${scene.index} in ${res.seconds}s` });
        return { path: rel };
      },
    }, ctl);
  }

  /** Inspect every scene image (faces present, sharpness, exposure) so defects are caught before the expensive steps. */
  async checkImages(pid, { ctl } = {}) {
    this.requireModels(['opencv-yunet-sface']);
    return this.#submit(pid, {
      kind: 'check-images', label: 'Inspect scene images', owner: 'py', needMB: NEED.faces, heavy: false,
      run: async (ctx) => {
        const p = this.store.get(pid);
        const flagged = [];
        let i = 0;
        for (const s of p.plan.scenes) {
          if (!s.image?.path) continue;
          ctx.progress((100 * i++) / p.plan.scenes.length, `Inspecting scene ${s.index}`);
          const an = await this.py.call('faces.analyze', { path: this.store.assetPath(pid, s.image.path) }, { signal: ctx.signal });
          const FACE = new Set(['extreme close-up', 'close-up', 'medium shot', 'over-the-shoulder', 'low angle', 'high angle']);
          const issues = [];
          if (s.characterIds.length && FACE.has(s.shot) && !an.faces.length) issues.push('no face found where a character should be');
          if (an.faces.length > 2) issues.push(`${an.faces.length} faces (duplicates)`);
          if (an.sharpness < 8) issues.push(`very soft image (${an.sharpness})`);
          if (an.meanLuma < 22 || an.meanLuma > 215) issues.push(`extreme exposure (${an.meanLuma})`);
          const check = { at: Date.now(), faces: an.faces.length, sharpness: an.sharpness, meanLuma: an.meanLuma, issues };
          this.#update(pid, (x) => { const k = x.plan.scenes.find((q) => q.id === s.id); if (k.image) k.image.check = check; });
          if (issues.length) flagged.push({ sceneId: s.id, issues });
        }
        return { flagged };
      },
    }, ctl);
  }

  // ---------------------------------------------------------------------------------------- stage: voice
  async sceneVoice(pid, sid, { ctl } = {}) {
    this.requireModels(['kokoro-v1.0']);
    const p = this.store.get(pid);
    const scene = p.plan?.scenes.find((s) => s.id === sid);
    if (!scene) throw Object.assign(new Error('Scene not found.'), { status: 404 });
    return this.#submit(pid, {
      kind: 'scene-voice', label: `Voice: scene ${scene.index}`, owner: 'py', needMB: NEED.speech, heavy: false,
      run: async (ctx) => {
        const cur = this.store.get(pid);
        const sc = cur.plan.scenes.find((s) => s.id === sid);
        const mode = getMode(cur.plan.mode);
        const speed = Math.max(0.7, Math.min(1.3, mode.speed * cur.brief.speed));
        const lang = cur.brief.language;
        const kLang = lang;
        const segments = sc.dialogue?.length
          ? sc.dialogue.map((d) => ({ text: d.line, voice: cur.plan.characters.find((c) => c.id === d.characterId)?.voice || cur.brief.voice, speed, lang: kLang }))
          : (sc.narration ? [{ text: sc.narration, voice: cur.brief.voice, speed, lang: kLang }] : []);
        const lead = 0.3; const tail = 0.55;
        if (!segments.length) {
          this.#update(pid, (x) => { const s = x.plan.scenes.find((k) => k.id === sid); s.audio = { voicePath: null, voiceSeconds: 0, lead: 0, sceneSeconds: Math.max(3, mode.sceneSec * 0.8), words: [], aligned: false, sfx: s.audio?.sfx || [] }; });
          return { silent: true };
        }
        const rel = `assets/scenes/${sid}/voice.wav`;
        mkdirSync(this.store.assetPath(pid, `assets/scenes/${sid}`), { recursive: true });
        const tts = await this.#py(ctx, 'speech.synthesize_many', { segments, gap: 0.3, out: this.store.assetPath(pid, rel) });
        const text = segments.map((s) => s.text).join(' ');
        let words; let coverage = null; let heard = null; let aligned = false;
        if (lang.startsWith('en') && this.modelsOk(['faster-whisper-base.en'])) {
          ctx.progress(70, 'Timing every word');
          const al = await this.#py(ctx, 'speech.align', { path: this.store.assetPath(pid, rel), text, duration: tts.duration });
          words = al.words; coverage = al.coverage; heard = al.heard; aligned = true;
        } else {
          // no recogniser for this language: spread the words over the audio by length (approximate timing)
          const ws = text.split(/\s+/).filter(Boolean);
          const totalChars = ws.reduce((a, w) => a + w.length + 1, 0);
          let t = 0;
          words = ws.map((w) => { const d = ((w.length + 1) / totalChars) * tts.duration; const o = { w, start: +t.toFixed(3), end: +(t + d).toFixed(3) }; t += d; return o; });
        }
        const sceneSeconds = Math.max(3, +(lead + tts.duration + tail).toFixed(2));
        this.#update(pid, (x) => {
          const s = x.plan.scenes.find((k) => k.id === sid);
          s.audio = { ...(s.audio || {}), voicePath: rel, voiceSeconds: tts.duration, lead, sceneSeconds, words, aligned, alignCoverage: coverage, heard, stale: false, sfx: s.audio?.sfx || [], voice: segments[0].voice, speed };
          if (s.motion && Math.abs((s.motion.seconds || 0) - sceneSeconds - 0.4) > 0.2) s.motion.stale = true;
        }, { event: 'scene-voice', detail: `scene ${scene.index}: ${tts.duration}s` });
        return { seconds: tts.duration };
      },
    }, ctl);
  }

  // ---------------------------------------------------------------------------------------- stage: motion
  async sceneMotion(pid, sid, { ctl } = {}) {
    this.requireModels(['depth-anything-v2-small']);
    const p = this.store.get(pid);
    const scene = p.plan?.scenes.find((s) => s.id === sid);
    if (!scene?.image?.path) throw Object.assign(new Error('Generate this scene\'s image first.'), { status: 409 });
    return this.#submit(pid, {
      kind: 'scene-motion', label: `Camera move: scene ${scene.index}`, owner: 'py', needMB: NEED.depth, heavy: false,
      run: async (ctx) => {
        const cur = this.store.get(pid);
        const sc = cur.plan.scenes.find((s) => s.id === sid);
        const seconds = +((sc.audio?.sceneSeconds || 4) + 0.4).toFixed(2);
        const rel = `assets/scenes/${sid}/motion-${Date.now().toString(36)}.mp4`;
        const res = await this.#py(ctx, 'motion.render', { image: this.store.assetPath(pid, sc.image.path), out: this.store.assetPath(pid, rel), move: sc.camera, seconds, fps: 30, width: 1080, height: 1920, seed: sc.seed, ffmpeg: FFMPEG });
        this.#update(pid, (x) => { const s = x.plan.scenes.find((k) => k.id === sid); s.motion = { path: rel, move: res.move, seconds, method: res.method, stale: false }; }, { event: 'scene-motion', detail: `scene ${scene.index} ${res.move}` });
        return { path: rel };
      },
    }, ctl);
  }

  // ---------------------------------------------------------------------------------------- stage: music + sfx
  async soundBed(pid, { ctl } = {}) {
    this.requireModels([]);
    return this.#submit(pid, {
      kind: 'sound-bed', label: 'Music and sound effects', owner: 'py', needMB: NEED.synth, heavy: false,
      run: async (ctx) => {
        const p = this.store.get(pid);
        const plan = p.plan;
        const total = plan.scenes.reduce((a, s) => a + (s.audio?.sceneSeconds || 4), 0);
        mkdirSync(this.store.assetPath(pid, 'assets/audio'), { recursive: true });
        let step = 0;
        const steps = 1 + plan.scenes.length;
        if (p.brief.music !== false) {
          const style = p.brief.music || plan.music.style;
          ctx.progress(5, `Composing a ${style} bed`);
          const rel = 'assets/audio/music.wav';
          const m = await this.#py(ctx, 'synth.music', { style, seconds: Math.ceil(total + 2), seed: plan.music.seed, key: plan.music.key, out: this.store.assetPath(pid, rel) });
          this.#update(pid, (x) => { x.plan.music = { ...x.plan.music, path: rel, style, key: m.key, bpm: m.bpm, method: m.method, stale: false }; });
        }
        step++;
        for (const s of plan.scenes) {
          const sfx = [];
          if (p.brief.sfx !== false) {
            for (const name of s.sfx) {
              ctx.progress(10 + (85 * step) / steps, `Sound effect: ${name}`);
              const rel = `assets/scenes/${s.id}/sfx-${name}.wav`;
              mkdirSync(this.store.assetPath(pid, `assets/scenes/${s.id}`), { recursive: true });
              const dur = Math.min(s.audio?.sceneSeconds || 4, ['impact', 'knock', 'shutter', 'thunder', 'whoosh'].includes(name) ? 2.5 : 8);
              await this.py.call('synth.sfx', { name, seconds: dur, seed: s.seed % 9999, out: this.store.assetPath(pid, rel) }, { signal: ctx.signal });
              sfx.push({ name, path: rel, seconds: dur });
            }
          }
          step++;
          this.#update(pid, (x) => { const k = x.plan.scenes.find((q) => q.id === s.id); k.audio = { ...(k.audio || {}), sfx, sfxStale: false }; });
        }
        return { seconds: total };
      },
    }, ctl);
  }

  // ---------------------------------------------------------------------------------------- stage: assemble / render / qc
  assemble(pid) {
    const p = this.store.get(pid);
    const missing = p.plan.scenes.filter((s) => !s.image?.path && !s.motion?.path).map((s) => s.index);
    if (missing.length) throw Object.assign(new Error(`Scenes ${missing.join(', ')} have no picture yet.`), { status: 409 });
    const tl = buildTimeline(p);
    this.#update(pid, (x) => { x.timeline = tl; x.status = x.status === 'rendered' ? 'rendered' : 'assembled'; }, { event: 'assembled', detail: `${tl.duration.toFixed(1)} s` });
    return tl;
  }

  setTimeline(pid, input) {
    const p = this.store.get(pid);
    if (!p.timeline) throw Object.assign(new Error('Assemble the timeline first.'), { status: 409 });
    const tl = sanitizeTimeline(input, p.timeline, p);
    this.#update(pid, (x) => { x.timeline = tl; }, 'timeline-edited');
    return tl;
  }

  async render(pid, { preset = 'tiktok', ctl } = {}) {
    if (!this.runtime.ffmpeg) throw Object.assign(new Error('FFmpeg is not available.'), { status: 409 });
    const p = this.store.get(pid);
    if (!p.timeline) this.assemble(pid);
    if (p.timeline?.settings?.captions) this.requireModels(['font-poppins']);
    return this.#submit(pid, {
      kind: 'render', label: `Render (${PRESETS[preset]?.label || preset})`, owner: 'ffmpeg', needMB: NEED.render, heavy: true,
      run: async (ctx) => {
        const cur = this.store.get(pid);
        const id = `r${(cur.renders?.length || 0) + 1}`;
        const rel = `assets/renders/${id}-${preset}.mp4`;
        const tmp = this.store.assetPath(pid, `assets/tmp/${id}`);
        const res = await renderTimeline(cur, { store: this.store, presetName: preset, outPath: this.store.assetPath(pid, rel), signal: ctx.signal, onProgress: ctx.progress, tmpDir: tmp });
        const entry = { id, path: rel, preset, duration: res.duration, info: res.info, createdAt: Date.now(), qc: null };
        this.#update(pid, (x) => { x.renders.unshift(entry); x.status = 'rendered'; }, { event: 'rendered', detail: `${id} ${res.duration.toFixed(1)}s` });
        return entry;
      },
    }, ctl);
  }

  async qc(pid, renderId, { ctl } = {}) {
    this.requireModels(['opencv-yunet-sface']);
    const p = this.store.get(pid);
    const r = renderId ? p.renders.find((x) => x.id === renderId) : p.renders[0];
    if (!r) throw Object.assign(new Error('Render the video first.'), { status: 409 });
    return this.#submit(pid, {
      kind: 'qc', label: `Quality check ${r.id}`, owner: 'py', needMB: NEED.faces, heavy: true,
      run: async (ctx) => {
        const cur = this.store.get(pid);
        const report = await runQc(cur, { store: this.store, py: this.py, renderPath: this.store.assetPath(pid, r.path), tmpDir: this.store.assetPath(pid, `assets/tmp/qc-${r.id}`), signal: ctx.signal, onProgress: ctx.progress });
        report.renderId = r.id;
        this.#update(pid, (x) => { x.qc = report; const rr = x.renders.find((k) => k.id === r.id); if (rr) rr.qc = { verdict: report.verdict, score: report.score }; }, { event: 'qc', detail: `${report.verdict} ${report.score}%` });
        return report;
      },
    }, ctl);
  }

  // ---------------------------------------------------------------------------------------- orchestrator
  /**
   * The AI Director's full run: plan -> character references -> scene images -> inspect/regenerate -> voices ->
   * camera moves -> music/sfx -> assemble -> render -> quality check -> selective regeneration of failed scenes.
   * Finished assets are reused, so it can resume after a failure or restart. `regenerate` lists scene ids to redo.
   */
  produce(pid, { planner = 'auto', preset = 'tiktok', autoFix = true, regenerate = [] } = {}) {
    if (this.productions.has(pid)) throw Object.assign(new Error('This video is already being produced.'), { status: 409 });
    const p0 = this.store.get(pid);
    const needs = ['realistic-vision-v5.1', 'sd-vae-ft-mse', 'sd15-config', 'lcm-lora-sd15', 'ip-adapter-plus-face-sd15', 'depth-anything-v2-small', 'kokoro-v1.0', 'opencv-yunet-sface'];
    if (p0.brief.captions) needs.push('font-poppins');
    this.requireModels(needs);
    const ctl = new AbortController();
    const prod = { controller: ctl, startedAt: Date.now() };
    this.productions.set(pid, prod);
    const stages = ['plan', 'characters', 'images', 'inspect', 'voices', 'motion', 'sound', 'render', 'check'];
    const state = { state: 'running', stage: 'plan', stageIndex: 0, stages, message: 'Starting', startedAt: prod.startedAt, log: [] };
    const publish = (patch = {}) => { Object.assign(state, patch); this.store.update(pid, (x) => { x.production = { ...state, log: state.log.slice(-40) }; }); this.emit('production', { id: pid, ...state, log: undefined }); };
    const stage = async (name, fn) => {
      if (ctl.signal.aborted) throw Object.assign(new Error('Cancelled.'), { cancelled: true });
      state.log.push({ at: Date.now(), stage: name });
      publish({ stage: name, stageIndex: stages.indexOf(name), message: `Working: ${name}` });
      await fn();
    };
    (async () => {
      try {
        const redo = new Set(regenerate);
        await stage('plan', async () => { if (!this.store.get(pid).plan) await this.plan(pid, { planner, ctl }); });
        await stage('characters', async () => {
          for (const c of this.store.get(pid).plan.characters) if (!c.reference?.embedding || c.referenceStale) await this.characterReference(pid, c.id, { ctl });
        });
        await stage('images', async () => {
          for (const s of this.store.get(pid).plan.scenes) {
            if (!s.image?.path || s.image.stale || redo.has(s.id)) await this.sceneImage(pid, s.id, { ctl, seedOffset: redo.has(s.id) ? 1000 + (s.image?.versions?.length || 0) * 77 : 0 });
          }
        });
        await stage('inspect', async () => {
          await this.checkImages(pid, { ctl });
          if (autoFix) {
            const flagged = this.store.get(pid).plan.scenes.filter((s) => s.image?.check?.issues?.length && (s.image.versions?.length || 1) < 2);
            for (const s of flagged) await this.sceneImage(pid, s.id, { ctl, seedOffset: 500 });
            if (flagged.length) await this.checkImages(pid, { ctl });
          }
        });
        await stage('voices', async () => {
          for (const s of this.store.get(pid).plan.scenes) if (!s.audio?.voicePath && s.narration || s.audio?.stale || redo.has(s.id) || !s.audio) await this.sceneVoice(pid, s.id, { ctl });
        });
        await stage('motion', async () => {
          for (const s of this.store.get(pid).plan.scenes) if (!s.motion?.path || s.motion.stale || redo.has(s.id)) await this.sceneMotion(pid, s.id, { ctl });
        });
        await stage('sound', async () => { await this.soundBed(pid, { ctl }); });
        await stage('render', async () => { this.assemble(pid); await this.render(pid, { preset, ctl }); });
        await stage('check', async () => {
          let report = await this.qc(pid, null, { ctl });
          if (autoFix && report.regenerate.length) {
            publish({ message: `Quality check found problems in scenes ${report.regenerate.length}; regenerating them once` });
            const sceneIds = report.regenerate.slice(0, 3);
            for (const sid of sceneIds) {
              await this.sceneImage(pid, sid, { ctl, seedOffset: 2000 });
              await this.sceneMotion(pid, sid, { ctl });
            }
            this.assemble(pid);
            await this.render(pid, { preset, ctl });
            report = await this.qc(pid, null, { ctl });
            report.autoFixed = sceneIds;
            this.#update(pid, (x) => { x.qc = report; });
          }
        });
        publish({ state: 'done', stage: 'done', stageIndex: stages.length, message: 'Finished' });
      } catch (e) {
        publish({ state: e.cancelled ? 'cancelled' : 'failed', message: e.message, error: e.cancelled ? null : e.message });
      } finally {
        this.productions.delete(pid);
      }
    })();
    return { started: true };
  }

  cancelProduction(pid) {
    const p = this.productions.get(pid);
    if (!p) return false;
    p.controller.abort();
    return true;
  }

  // ---------------------------------------------------------------------------------------- voices preview
  async previewVoice(voice, { text, speed = 1 } = {}) {
    this.requireModels(['kokoro-v1.0']);
    if (!KOKORO_VOICES.includes(voice)) throw Object.assign(new Error('Unknown voice.'), { status: 400 });
    const d = describeVoice(voice);
    const dir = join(DATA_DIR, 'previews');
    mkdirSync(dir, { recursive: true });
    const sample = text || (d.english ? 'Every story begins with one small detail that nobody else noticed.' : 'Hello, this is a short test of this voice.');
    const out = join(dir, `${voice}-${Math.round(speed * 100)}-${Buffer.from(sample).toString('base64url').slice(0, 12)}.wav`);
    if (existsSync(out)) return { path: out };
    await this.#submit(null, { kind: 'voice-preview', label: `Preview voice ${voice}`, owner: 'py', needMB: NEED.speech, heavy: false, run: async (ctx) => this.#py(ctx, 'speech.synthesize', { text: sample, voice, speed, lang: d.lang, out }) });
    return { path: out };
  }

  deleteProject(pid) {
    this.cancelProduction(pid);
    this.store.remove(pid);
    this.emit('project', { id: pid, deleted: true });
  }

  async usageSnapshot() {
    const u = await usage();
    return { ...u, scheduler: this.sched.snapshot(), workers: { py: { alive: this.py.alive, rssMB: this.py.rssMB() }, llm: { alive: this.llm.alive, rssMB: this.llm.rssMB() } } };
  }
}
