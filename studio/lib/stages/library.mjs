/** The media library: single AI clips (text to video, picture to video) and the user's own files. */
import { closeSync, copyFileSync, existsSync, openSync, readSync, rmSync } from 'node:fs';
import { VIDEO_FPS, VIDEO_QUALITIES, VIDEO_STYLES, CAMERA_PHRASES, clipPrompt, estimateSeconds, planClip } from '../video-specs.mjs';
import { NEED } from '../needs.mjs';

const fail = (message, status = 409) => Object.assign(new Error(message), { status });
export const UPLOAD_LIMITS = { image: 40, video: 600, audio: 150 }; // MB

/** Refuse a file that is no picture right away, instead of after the AI runtime has started. */
function mustBePicture(path) {
  const b = Buffer.alloc(16); const fd = openSync(path, 'r');
  try { readSync(fd, b, 0, 16, 0); } finally { closeSync(fd); }
  const s = b.toString('latin1');
  if (/^(\xff\xd8\xff|\x89PNG|GIF8|BM|II\*\0|MM\0\*)/.test(s) || /^RIFF.{4}WEBP/s.test(s)) return;
  if (/^.{4}ftyp(hei|hev|mif|msf)/s.test(s)) throw fail('This is a HEIC photo, which is not supported. Save it as JPEG first, or choose it from the photo library on the phone: it is converted then.', 422);
  throw fail('This picture format is not supported. Use JPEG, PNG or WebP.', 422);
}

const skillsFor = (r) => [r.picture ? 'pictureVideo' : 'textVideo', ...(r.smooth ? ['smooth'] : []), ...(r.upscale ? ['upscale'] : [])];

export const libraryStage = {
  /** Validate a request for a single clip and say how long it will take. */
  clipRequest(input) {
    const prompt = String(input.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
    if (prompt.length < 3) throw fail('Describe what should happen in the video.', 400);
    const quality = VIDEO_QUALITIES[input.quality] ? input.quality : 'standard';
    const seconds = Math.max(1.5, Math.min(10, Number(input.seconds) || 3));
    const pace = input.pace === 'natural' ? 'natural' : 'economy';
    const plan = planClip({ seconds, slowest: pace === 'natural' ? 1 : 0.65 });
    const req = { prompt, quality, seconds, pace, style: VIDEO_STYLES[input.style] ? input.style : 'realistic', camera: input.camera in CAMERA_PHRASES ? input.camera : 'auto',
      seed: Number.isInteger(input.seed) && input.seed >= 0 ? input.seed % 2 ** 31 : Math.floor(Math.random() * 2 ** 31), smooth: input.smooth !== false, upscale: !!input.upscale, picture: input.picture || null, frames: plan.frames, parts: plan.parts };
    req.estimate = estimateSeconds({ quality, frames: plan.frames, parts: plan.parts, fromPicture: !!req.picture, upscale: req.upscale, seconds, factor: this.videoFactor });
    return req;
  },

  /** Start a single clip. `picture` is a library picture; `continueFrom` a library clip whose last frame starts the new one. */
  async createClip(input) {
    let first = null;
    if (input.picture) {
      first = this.assets.get(input.picture);
      if (first.kind !== 'image' || first.status !== 'ready') throw fail('Choose a picture from the library.', 400);
    }
    const before = input.continueFrom ? this.assets.get(input.continueFrom) : null;
    if (before && (before.kind !== 'video' || before.status !== 'ready')) throw fail('Choose a finished clip to continue.', 400);
    const req = this.clipRequest({ ...input, picture: first?.id || before?.id });
    this.requireModels(this.modelsFor(...skillsFor(req)));
    const a = this.assets.create({ kind: 'video', name: input.name || req.prompt.slice(0, 70), source: 'generated', status: 'queued', visualKind: req.picture ? 'photo-video' : 'ai-video', request: { ...req, continueFrom: before?.id || null } });
    if (first) copyFileSync(this.assets.path(first.id, first.file), this.assets.path(a.id, 'first.png'));
    if (before) await this._aux({ signal: undefined, progress: () => {} }, 'media.frame', { path: this.assets.path(before.id, before.raw || before.file), at: 'last', out: this.assets.path(a.id, 'first.png') });
    this.emit('asset', a);
    this.runClip(a.id);
    return a;
  },

  /** Generate (or continue generating) a library clip in the background. */
  runClip(id) {
    const a0 = this.assets.get(id);
    if (a0.source !== 'generated' || !a0.request) throw fail('Only generated clips can be made again.', 400);
    if (a0.status === 'queued' || a0.status === 'working') { if (this.clipJobs?.has(id)) throw fail('This clip is already being made.'); }
    this.clipJobs ||= new Map();
    const r = a0.request;
    const q = VIDEO_QUALITIES[r.quality];
    this._asset(id, { status: 'queued', error: null });
    const h = this.sched.submit({
      kind: 'clip', label: `AI video: ${a0.name.slice(0, 48)}`, owner: 'py', needMB: NEED.video, heavy: true, project: null, asset: id, away: skillsFor(r),
      run: async (ctx) => {
        this._asset(id, { status: 'working' });
        const file = (n) => this.assets.path(id, n);
        const res = await this._py(ctx, 'video.generate', { prompt: clipPrompt(r), width: q.width, height: q.height, frames: r.frames, parts: r.parts, seed: r.seed, fps: VIDEO_FPS, out: file('raw.mp4'), poster: file('thumb.jpg'),
          image: r.picture ? file('first.png') : undefined, workdir: this.assets.folder(id) }, [0, 88]);
        if (!ctx.helper) this._learnSpeed(res);
        this._asset(id, { raw: 'raw.mp4', thumb: 'thumb.jpg', file: 'raw.mp4', rawSeconds: res.seconds, seconds: res.seconds, width: res.width, height: res.height, fps: VIDEO_FPS });
        const fin = await this._py(ctx, 'enhance.finish', { path: file('raw.mp4'), out: file('clip.mp4'), width: 1080, height: 1920, fps: 30, seconds: r.seconds, slowest: r.pace === 'natural' ? 0.95 : 0.6, smooth: r.smooth, upscale: r.upscale }, [88, 100]);
        return this._asset(id, { status: 'ready', file: 'clip.mp4', seconds: fin.seconds, width: 1080, height: 1920, fps: 30,
          result: { mode: res.mode, model: res.model, drawn: `${res.width}x${res.height}, ${res.frames} frames at ${VIDEO_FPS} fps`, elapsed: Math.round(res.elapsed + fin.elapsed), speed: fin.speed, smoothed: fin.smoothed, upscaled: fin.upscaled, motion: res.motion, motionBeyondCamera: res.motionBeyondCamera, resumedPasses: res.resumedPasses } });
      },
    });
    this.clipJobs.set(id, h);
    h.promise.catch((e) => { try { this._asset(id, { status: e.cancelled ? 'cancelled' : 'failed', error: e.cancelled ? 'Stopped. Finished passes are kept, so it can continue.' : e.message }); } catch { /* deleted meanwhile */ } })
      .finally(() => this.clipJobs.delete(id));
    return this.assets.get(id);
  },

  /** Take in an uploaded file (already streamed to `tmp`): check it, convert it, make a thumbnail. */
  async importUpload(tmp, { kind, name }) {
    try { return await this._importUpload(tmp, kind, name); } finally { rmSync(tmp, { force: true }); }
  },
  async _importUpload(tmp, kind, name) {
    if (!UPLOAD_LIMITS[kind]) throw fail('Upload a picture, a video or a sound file.', 400);
    if (kind === 'image') mustBePicture(tmp);
    if (!this.runtime.ok) throw fail(`The Python AI runtime is not ready (${this.runtime.detail}).`);
    const a = this.assets.create({ kind, name: String(name || kind).replace(/\.[a-z0-9]{2,5}$/i, ''), source: 'uploaded', status: 'working' });
    this.emit('asset', a);
    try {
      const file = (n) => this.assets.path(a.id, n);
      return await this._submit(null, {
        kind: 'upload', label: `Prepare ${a.name.slice(0, 40)}`, owner: 'aux', needMB: NEED.media, heavy: false,
        run: async (ctx) => {
          if (kind === 'image') { const r = await this._aux(ctx, 'media.image', { path: tmp, out: file('image.png'), thumb: file('thumb.jpg') }); return this._asset(a.id, { status: 'ready', file: 'image.png', thumb: 'thumb.jpg', ...r }); }
          if (kind === 'video') { const r = await this._aux(ctx, 'media.video', { path: tmp, out: file('clip.mp4'), thumb: file('thumb.jpg'), audioOut: file('sound.wav') }); return this._asset(a.id, { status: 'ready', file: 'clip.mp4', thumb: 'thumb.jpg', sound: r.hasAudio ? 'sound.wav' : null, ...r }); }
          const r = await this._aux(ctx, 'media.audio', { path: tmp, out: file('sound.wav') });
          return this._asset(a.id, { status: 'ready', file: 'sound.wav', ...r });
        },
      });
    } catch (e) {
      this.assets.remove(a.id);
      this.emit('asset', { id: a.id, deleted: true });
      throw Object.assign(e, { status: e.status || 422 });
    }
  },

  deleteAsset(id) {
    this.clipJobs?.get(id)?.cancel();
    this.assets.remove(id);
    this.emit('asset', { id, deleted: true });
  },

  /** A new one-scene video around a finished library clip, ready for voice, captions, music and export. */
  projectFromAsset(id, input = {}) {
    const a = this.assets.get(id);
    if (a.status !== 'ready' || a.kind === 'audio') throw fail('Choose a finished clip or a picture.', 400);
    const p = this.createProject({ ...input, idea: input.idea || a.request?.prompt || a.name, blank: true });
    const sid = p.plan.scenes[0].id;
    this.useAsset(p.id, sid, id);
    this.patchPlan(p.id, { title: a.name.slice(0, 80), scenes: [{ id: sid, visual: a.request?.prompt || a.name }] });
    return this.store.get(p.id);
  },

  assetFile(id, name) {
    const p = this.assets.path(id, name);
    if (!existsSync(p)) throw fail('File not found.', 404);
    return p;
  },
};
