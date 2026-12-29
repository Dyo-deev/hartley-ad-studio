/**
 * Moving pictures for scenes: AI video from text or from a picture, a camera move over a still (clearly not AI video),
 * or the user's own clip. A generated clip is kept as it came out of the model ("raw"); a finished 1080x1920, 30 fps
 * version that fits the scene's length is made from it and can be remade in seconds without generating again.
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { FFMPEG } from '../config.mjs';
import { videoPrompt } from '../prompts.mjs';
import { SLOWEST, VIDEO_FPS, VIDEO_KINDS, VIDEO_QUALITIES, estimateSeconds, planClip } from '../video-specs.mjs';
import { MODEL_SETS, NEED } from '../needs.mjs';

const fail = (message, status = 409) => Object.assign(new Error(message), { status });
const TAIL = 0.4; // extra picture for the transition into the next scene

export const clipStage = {
  /** Seconds of picture a scene needs. */
  sceneLength(scene) {
    const own = scene.visualKind === 'upload' && scene.upload ? Math.min(15, Math.max(1, scene.upload.seconds - (scene.upload.start || 0))) - TAIL : null;
    const spoken = scene.audio?.voicePath ? scene.audio.sceneSeconds : null;
    return +((spoken || scene.seconds || own || scene.audio?.sceneSeconds || 3) + TAIL).toFixed(2);
  },

  /** What generating a clip for this scene would involve. */
  clipPlan(project, scene) {
    const seconds = this.sceneLength(scene);
    const clip = planClip({ seconds, slowest: SLOWEST[project.brief.pace] || SLOWEST.economy });
    const quality = VIDEO_QUALITIES[project.brief.videoQuality] ? project.brief.videoQuality : 'standard';
    return { ...clip, seconds, quality, estimate: estimateSeconds({ quality, frames: clip.frames, parts: clip.parts, fromPicture: scene.visualKind === 'photo-video', upscale: project.brief.upscale, seconds, factor: this.videoFactor }) };
  },

  /** Make whatever the scene's kind asks for, then match the lips if the scene wants that. Skips work that is still valid. */
  async sceneClip(pid, sid, { ctl, again = false } = {}) {
    if (again || this.clipPending(this.store.get(pid), this._scene(pid, sid))) await this._makeClip(pid, sid, { ctl, again });
    if (!this.lipsPending(this._scene(pid, sid))) return;
    try { await this.sceneLips(pid, sid, { ctl }); } catch (e) { if (e.cancelled) throw e; } // the clip is fine without it; the scene shows why it did not work
  },
  async _makeClip(pid, sid, { ctl, again }) {
    const s = this._scene(pid, sid);
    if (s.visualKind === 'camera-move') return this.sceneMotion(pid, sid, { ctl });
    if (s.visualKind === 'upload') {
      if (!s.upload?.path) throw fail(`Scene ${s.index}: choose a clip from the library.`);
      return this.fitClip(pid, sid, { ctl });
    }
    const usable = s.motion?.raw && VIDEO_KINDS[s.motion.kind]?.real && s.motion.kind === s.visualKind && !s.motion.stale && !again;
    if (!usable) await this.sceneVideo(pid, sid, { ctl, again });
    return this.fitClip(pid, sid, { ctl });
  },

  /** Does this scene still need a clip, or its clip a new length? (Lip-sync is asked separately, see lipsPending.) */
  clipPending(project, s) {
    const m = s.motion;
    if (!m?.path || m.stale || m.fitStale || m.kind !== s.visualKind) return true;
    return Math.abs((m.seconds || 0) - this.sceneLength(s)) > 0.25 && !(m.seconds < this.sceneLength(s) && m.covers === false);
  },

  /** Generate a clip with the video model. */
  async sceneVideo(pid, sid, { ctl, again = false } = {}) {
    const scene = this._scene(pid, sid);
    const fromPicture = scene.visualKind === 'photo-video';
    const skill = fromPicture ? 'pictureVideo' : 'textVideo';
    this.requireModels(this.modelsFor(skill));
    if (fromPicture && !scene.image?.path) throw fail(`Scene ${scene.index}: make or upload its first picture before turning it into video.`);
    return this._submit(pid, {
      kind: 'scene-video', label: `AI video for scene ${scene.index}`, owner: 'py', needMB: NEED.video, heavy: true, away: [skill],
      run: async (ctx) => {
        const cur = this.store.get(pid);
        const s = this._scene(pid, sid);
        const plan = this.clipPlan(cur, s);
        const q = VIDEO_QUALITIES[plan.quality];
        const takes = s.motion?.versions?.length || 0;
        const seed = s.seed + (again || takes ? (takes + 1) * 104729 : 0); // the same until a take is finished, so an interrupted one can continue
        const dir = `assets/scenes/${sid}`;
        const stamp = `${plan.quality}-${takes + 1}-${Date.now().toString(36)}`;
        mkdirSync(this.store.assetPath(pid, dir), { recursive: true });
        const prompt = videoPrompt(cur.plan, s, cur.brief, { lips: this.lipsReady() });
        const raw = `${dir}/video-${stamp}.mp4`; const poster = `${dir}/video-${stamp}.jpg`;
        const res = await this._py(ctx, 'video.generate', { prompt, width: q.width, height: q.height, frames: plan.frames, parts: plan.parts, seed, fps: VIDEO_FPS, out: this.store.assetPath(pid, raw), poster: this.store.assetPath(pid, poster),
          image: fromPicture ? this.store.assetPath(pid, s.image.path) : undefined, workdir: this.store.assetPath(pid, 'assets/tmp/video') });
        if (!ctx.helper) this._learnSpeed(res);
        this._update(pid, (x) => {
          const t = x.plan.scenes.find((k) => k.id === sid);
          if (!t) return;
          const take = { kind: s.visualKind, raw, poster, seed, at: Date.now(), rawSeconds: res.seconds, width: res.width, height: res.height, prompt, motion: res.motion, motionBeyondCamera: res.motionBeyondCamera, elapsed: res.elapsed, picture: fromPicture ? s.image.path : null };
          t.motion = { ...take, path: raw, seconds: res.seconds, method: `${res.mode}, ${res.model}, ${res.width}x${res.height}`, stale: false, fitStale: true, lips: null, versions: [...(t.motion?.versions || []), take].slice(-12) };
          t.problem = null;
        }, { event: 'scene-video', detail: `scene ${scene.index}: ${res.seconds}s of ${res.mode} in ${Math.round(res.elapsed)}s` });
        return { path: raw, ...res };
      },
    }, ctl);
  },

  _learnSpeed(res) {
    if (!res.secondsPerBlock || res.resumedPasses) return;
    const n = res.tokens;
    this.noteVideoSpeed(res.secondsPerBlock, 0.45 + 5.0e-4 * n + 5.6e-8 * n * n);
  },

  /** Finish a generated or uploaded clip: 1080x1920, 30 fps, smooth, exactly as long as the scene. */
  async fitClip(pid, sid, { ctl } = {}) {
    const scene = this._scene(pid, sid);
    const { brief } = this.store.get(pid);
    const own = scene.visualKind === 'upload';
    const smooth = brief.smooth !== false && this.canDo('smooth');
    const upscale = !own && !!brief.upscale && this.canDo('upscale');
    return this._submit(pid, {
      kind: 'finish-clip', label: `Finish the clip for scene ${scene.index}`, owner: 'py', needMB: NEED.finish, heavy: true, away: smooth ? ['smooth', ...(upscale ? ['upscale'] : [])] : null,
      run: async (ctx) => {
        const s = this._scene(pid, sid);
        const source = own ? s.upload.path : s.motion?.raw;
        if (!source) throw fail(`Scene ${s.index} has no clip to finish.`);
        const seconds = this.sceneLength(s);
        const rel = `assets/scenes/${sid}/clip-${Date.now().toString(36)}.mp4`;
        const res = await this._py(ctx, 'enhance.finish', { path: this.store.assetPath(pid, source), out: this.store.assetPath(pid, rel), width: 1080, height: 1920, fps: 30, seconds, start: own ? s.upload.start || 0 : 0,
          slowest: own && !s.upload.generated ? 1 : SLOWEST[brief.pace] || SLOWEST.economy, smooth, upscale });
        this._update(pid, (x) => {
          const t = x.plan.scenes.find((k) => k.id === sid);
          if (!t) return;
          const base = own ? { kind: 'upload', raw: source, poster: s.upload.poster, method: 'your clip', versions: t.motion?.versions || [] } : t.motion;
          t.motion = { ...base, path: rel, seconds: res.seconds, speed: res.speed, smoothed: res.smoothed, upscaled: res.upscaled, covers: res.covers, stale: false, fitStale: false, lips: null };
          t.problem = null;
        });
        return res;
      },
    }, ctl);
  },

  /** Camera move over one still picture, using depth. Labelled everywhere as not being AI video. */
  async sceneMotion(pid, sid, { ctl } = {}) {
    this.requireModels(MODEL_SETS.depth);
    const scene = this._scene(pid, sid);
    if (!scene.image?.path) throw fail(`Scene ${scene.index}: make or upload its picture first.`);
    return this._submit(pid, {
      kind: 'scene-motion', label: `Camera move for scene ${scene.index}`, owner: 'aux', needMB: NEED.depth, heavy: true,
      run: async (ctx) => {
        const s = this._scene(pid, sid);
        const seconds = this.sceneLength(s);
        const rel = `assets/scenes/${sid}/move-${Date.now().toString(36)}.mp4`;
        const res = await this._aux(ctx, 'motion.render', { image: this.store.assetPath(pid, s.image.path), out: this.store.assetPath(pid, rel), move: s.camera, seconds, fps: 30, width: 1080, height: 1920, seed: s.seed, ffmpeg: FFMPEG });
        this._update(pid, (x) => {
          const t = x.plan.scenes.find((k) => k.id === sid);
          if (!t) return;
          t.motion = { kind: 'camera-move', path: rel, raw: null, poster: s.image.path, move: res.move, seconds, method: res.method, stale: false, fitStale: false, covers: true, versions: t.motion?.versions || [] };
          t.problem = null;
        }, { event: 'scene-motion', detail: `scene ${scene.index}: ${res.move}` });
        return { path: rel };
      },
    }, ctl);
  },

  /** Go back to an earlier generated take. It only needs to be fitted again. */
  useClipVersion(pid, sid, index) {
    const s = this._scene(pid, sid);
    const v = s.motion?.versions?.[index];
    if (!v || !existsSync(this.store.assetPath(pid, v.raw))) throw fail('That take does not exist any more.', 404);
    this._update(pid, (x) => {
      const t = x.plan.scenes.find((k) => k.id === sid);
      t.motion = { ...t.motion, ...v, path: v.raw, seconds: v.rawSeconds, method: `take ${index + 1}`, stale: false, fitStale: true, lips: null };
      t.visualKind = v.kind;
    }, { event: 'clip-version', detail: `scene ${s.index}, take ${index + 1}` });
    return this.store.get(pid);
  },

  /** Use something from the library in a scene: a clip, or a picture as the first frame. */
  useAsset(pid, sid, assetId, { animate = true, start = 0 } = {}) {
    const s = this._scene(pid, sid);
    const a = this.assets.get(assetId);
    if (a.status !== 'ready') throw fail('This item is not ready yet.');
    const dir = `assets/scenes/${sid}`;
    mkdirSync(this.store.assetPath(pid, dir), { recursive: true });
    if (a.kind === 'image') {
      const rel = `${dir}/image-${assetId}.png`;
      this.assets.copyTo(assetId, a.file, this.store.assetPath(pid, rel));
      this._setPicture(pid, sid, { path: rel, width: a.width, height: a.height, uploaded: true, prompt: a.name }, { event: 'scene-picture', detail: `scene ${s.index}: ${a.name}` });
      this._update(pid, (x) => { const t = x.plan.scenes.find((k) => k.id === sid); t.visualKind = animate ? 'photo-video' : 'camera-move'; if (t.motion) t.motion.stale = true; });
    } else if (a.kind === 'video') {
      const rel = `${dir}/own-${assetId}.mp4`; const poster = `${dir}/own-${assetId}.jpg`;
      this.assets.copyTo(assetId, a.raw || a.file, this.store.assetPath(pid, rel));
      if (a.thumb) this.assets.copyTo(assetId, a.thumb, this.store.assetPath(pid, poster));
      this._update(pid, (x) => {
        const t = x.plan.scenes.find((k) => k.id === sid);
        t.upload = { path: rel, poster: a.thumb ? poster : null, name: a.name, seconds: a.rawSeconds || a.seconds, start: Math.max(0, Number(start) || 0), generated: a.source === 'generated' };
        t.visualKind = 'upload';
        if (t.motion) t.motion.stale = true;
      }, { event: 'scene-clip', detail: `scene ${s.index}: ${a.name}` });
    } else throw fail('Choose a picture or a clip.', 400);
    return this.store.get(pid);
  },

  /** Keep a scene's clip in the library for other videos. */
  saveClip(pid, sid) {
    const s = this._scene(pid, sid);
    const src = s.motion?.raw || s.motion?.path;
    if (!src) throw fail('This scene has no clip yet.');
    const a = this.assets.create({ kind: 'video', name: `${this.store.get(pid).plan.title}, scene ${s.index}`, source: s.motion.kind === 'upload' ? 'uploaded' : 'generated', status: 'ready', file: 'clip.mp4', thumb: s.motion.poster ? 'thumb.jpg' : null, seconds: s.motion.rawSeconds || s.motion.seconds, width: s.motion.width || 1080, height: s.motion.height || 1920, visualKind: s.motion.kind });
    copyFileSync(this.store.assetPath(pid, src), this.assets.path(a.id, 'clip.mp4'));
    if (s.motion.poster) copyFileSync(this.store.assetPath(pid, s.motion.poster), this.assets.path(a.id, 'thumb.jpg'));
    this.emit('asset', a);
    return a;
  },
};
