/**
 * The automatic run from idea to finished video. Finished work is reused, so it can continue after a stop, an error or a
 * restart. A scene that fails is reported and skipped; the other scenes are still made.
 */
import { fontModelsFor } from '../captions.mjs';
import { MODEL_SETS } from '../needs.mjs';
import { MOST_PICTURES } from './pictures.mjs';
import { SLOWEST, estimateSeconds, planClip } from '../video-specs.mjs';

const fail = (message, status = 409) => Object.assign(new Error(message), { status });
export const STAGES = ['plan', 'voices', 'characters', 'images', 'clips', 'sound', 'render', 'check'];
const needsPicture = (s) => s.visualKind === 'camera-move' || s.visualKind === 'photo-video';
const voicePending = (s) => !s.audio || s.audio.stale || (!s.audio.voicePath && !!(s.narration || s.dialogue?.length));

export const produceStage = {
  /** Does this character still need a learned face? Animals have none that could be learned. */
  facePending: (c) => c.kind !== 'animal' && (!c.reference?.embedding || !!c.referenceStale),

  /** What is left to do and roughly how long it takes, in seconds. */
  productionPlan(project) {
    const { plan, brief } = project;
    if (!plan) return null;
    const out = { voices: 0, characters: 0, pictures: 0, aiClips: 0, moves: 0, own: 0, lips: 0, seconds: 0 };
    const lips = this.lipsReady();
    const refs = new Set(plan.scenes.filter((s) => needsPicture(s) && !s.image?.uploaded).flatMap((s) => s.characterIds));
    for (const c of plan.characters) if (refs.has(c.id) && this.facePending(c)) { out.characters++; out.seconds += this.pictureSeconds(brief.quality) + 30; }
    for (const s of plan.scenes) {
      if (voicePending(s) && (s.narration || s.dialogue?.length)) { out.voices++; out.seconds += 12; } // a scene without words only gets its length
      if (needsPicture(s) && !s.image?.uploaded && (!s.image?.path || s.image.stale)) { out.pictures++; out.seconds += this.pictureSeconds(brief.quality); }
      const clip = this.clipPending(project, s);
      if (lips && s.lipSync && (s.narration || s.dialogue?.length) && (clip || voicePending(s) || this.lipsPending(s))) { out.lips++; out.seconds += this.lipSeconds(s); }
      if (!clip) continue;
      if (s.visualKind === 'upload') { out.own++; out.seconds += 20; }
      else if (s.visualKind === 'camera-move') { out.moves++; out.seconds += 25; }
      else if (!s.motion?.raw || s.motion.stale || s.motion.kind !== s.visualKind) { out.aiClips++; out.seconds += this.clipPlan(project, s).estimate; }
      else out.seconds += 30;
    }
    out.seconds = Math.round(out.seconds + 45 + plan.scenes.length * 5);
    return out;
  },

  /** An estimate for a video that has no script yet. `scenes`: what `outline` says about them. */
  estimateNew({ scenes, characters = 0, videoQuality = 'standard', pace = 'economy', upscale = false }) {
    const faces = Math.max(characters, ...scenes.map((s) => s.talks)); const lips = this.lipsReady() && this.capabilities().lipSync.secondsPerFrame;
    let total = 180 + faces * (this.pictureSeconds() + 30);
    for (const s of scenes) {
      const picture = s.visualKind !== 'ai-video';
      total += 17 + (picture ? this.pictureSeconds() : 0) + (s.talks && lips ? 25 + s.seconds * 30 * lips : 0);
      if (s.visualKind === 'camera-move') { total += 25; continue; }
      const clip = planClip({ seconds: s.seconds, slowest: SLOWEST[pace] || SLOWEST.economy });
      total += estimateSeconds({ quality: videoQuality, frames: clip.frames, parts: clip.parts, fromPicture: picture, seconds: s.seconds, upscale, factor: this.videoFactor });
    }
    return Math.round(total);
  },

  _productionModels(pid) {
    const { plan, brief } = this.store.get(pid);
    const kinds = plan ? new Set(plan.scenes.map((s) => s.visualKind)) : new Set(brief.visuals === 'camera-move' ? ['camera-move'] : brief.visuals === 'mixed' ? ['ai-video', 'camera-move'] : ['ai-video']);
    const need = new Set(MODEL_SETS.voice);
    const add = (list) => list.forEach((x) => need.add(x));
    if (kinds.has('ai-video')) add(this.modelsFor('textVideo'));
    if (kinds.has('photo-video')) add(this.modelsFor('pictureVideo'));
    if (kinds.has('camera-move')) add([...MODEL_SETS.picture, ...MODEL_SETS.depth]);
    if (plan?.scenes.some((s) => needsPicture(s) && !s.image?.uploaded)) add([...MODEL_SETS.picture, ...(plan.characters.length ? MODEL_SETS.face : [])]);
    if (brief.captions) add(fontModelsFor(brief.language));
    return [...need];
  },

  produce(pid, { planner = 'auto', preset = 'tiktok', autoFix = true, regenerate = [], check = true } = {}) {
    if (this.productions.has(pid)) throw fail('This video is already being made.');
    this.requireModels(this._productionModels(pid));
    const ctl = new AbortController();
    const startedAt = Date.now();
    const state = { state: 'running', stage: 'plan', stageIndex: 0, stages: STAGES, message: 'Starting', startedAt, failed: [], error: null, estimate: null };
    const publish = (patch = {}) => { Object.assign(state, patch); try { this.store.update(pid, (x) => { x.production = { ...state, failed: [...state.failed] }; }); } catch { return; } this.emit('production', { id: pid, ...state }); };
    const stage = async (name, fn) => {
      if (ctl.signal.aborted) throw Object.assign(new Error('Stopped.'), { cancelled: true });
      publish({ stage: name, stageIndex: STAGES.indexOf(name), message: '' });
      await fn();
    };
    /** Run one scene's step; an error is noted on the scene and the production goes on. `lanes`: how many scenes at once. */
    const eachScene = async (pick, step, lanes = () => 1) => {
      const busy = new Set();
      let stopped = null;
      const one = async (s) => {
        try { await step(s); } catch (e) {
          if (e.cancelled || ctl.signal.aborted) { stopped = e; return; }
          state.failed.push({ sceneId: s.id, index: s.index, message: e.message });
          this._update(pid, (x) => { const t = x.plan.scenes.find((k) => k.id === s.id); if (t) t.problem = { at: Date.now(), message: e.message }; });
          publish();
        }
      };
      for (const { id } of this.store.get(pid).plan.scenes) {
        while (busy.size >= lanes()) await Promise.race(busy);
        const s = this.store.get(pid).plan.scenes.find((k) => k.id === id);
        if (stopped || !s || state.failed.some((f) => f.sceneId === id) || !pick(s)) continue;
        const job = one(s).finally(() => busy.delete(job));
        busy.add(job);
      }
      await Promise.all(busy);
      if (stopped) throw stopped;
    };
    const redo = new Set(regenerate);
    const run = async () => {
      await stage('plan', async () => { if (!this.store.get(pid).plan) await this.plan(pid, { planner, ctl }); });
      const first = this.productionPlan(this.store.get(pid));
      publish({ estimate: first?.seconds ?? null });
      this.requireModels(this._productionModels(pid));
      await stage('voices', () => eachScene(voicePending, (s) => this.sceneVoice(pid, s.id, { ctl })));
      await stage('characters', async () => {
        const { plan } = this.store.get(pid);
        const used = new Set(plan.scenes.filter((s) => needsPicture(s) && !s.image?.uploaded).flatMap((s) => s.characterIds));
        for (const c of plan.characters) {
          if (!used.has(c.id) || !this.facePending(c)) continue;
          for (const seedOffset of [0, 991]) {
            try { await this.characterReference(pid, c.id, { ctl, seedOffset }); break; } catch (e) {
              if (e.cancelled || ctl.signal.aborted) throw e;
              // not worth losing the video for: the description still keeps the character roughly the same
              this._update(pid, (x) => { const k = x.plan.characters.find((q) => q.id === c.id); if (k) k.referenceProblem = e.message; });
            }
          }
        }
      });
      await stage('images', async () => {
        const again = (s) => redo.has(s.id) && s.visualKind !== 'ai-video';
        await eachScene((s) => needsPicture(s) && !s.image?.uploaded && (!s.image?.path || s.image.stale || again(s)), (s) => this.sceneImage(pid, s.id, { ctl, seedOffset: again(s) ? 1000 + (s.image?.versions?.length || 0) * 77 : 0 }));
        if (!this.modelsOk(['opencv-yunet-sface']) || !this.store.get(pid).plan.scenes.some((s) => needsPicture(s) && s.image && !s.image.uploaded && !s.image.check)) return;
        for (;;) { // check, draw the faulty ones again from another starting point, check those, and so on
          await this.checkImages(pid, { ctl });
          const faulty = (s) => autoFix && needsPicture(s) && !s.image?.uploaded && s.image?.check?.issues?.length && (s.image.versions?.length || 1) < MOST_PICTURES;
          if (!this.store.get(pid).plan.scenes.some(faulty)) break;
          await eachScene(faulty, (s) => this.sceneImage(pid, s.id, { ctl, seedOffset: 500 * (s.image.versions?.length || 1) }));
        }
        this.keepBestPictures(pid);
      });
      await stage('clips', () => eachScene((s) => redo.has(s.id) || this.clipPending(this.store.get(pid), s) || this.lipsPending(s), (s) => this.sceneClip(pid, s.id, { ctl, again: redo.has(s.id) }), () => 1 + this.helpers.helpers.size));
      await stage('sound', () => this.soundBed(pid, { ctl }));
      if (state.failed.length) {
        const list = state.failed.map((f) => f.index).join(', ');
        publish({ state: 'partial', message: `Everything is ready except ${state.failed.length === 1 ? 'scene' : 'scenes'} ${list}. Fix or retry ${state.failed.length === 1 ? 'it' : 'them'}, then press Continue.`, error: state.failed[0].message });
        return;
      }
      await stage('render', async () => { this.assemble(pid); await this.render(pid, { preset, ctl }); });
      if (check && this.modelsOk(['opencv-yunet-sface'])) await stage('check', () => this.qc(pid, null, { ctl }));
      publish({ state: 'done', stage: 'done', stageIndex: STAGES.length, message: 'Finished', finishedAt: Date.now() });
    };
    this.productions.set(pid, { controller: ctl, startedAt });
    const done = run().catch((e) => {
      const stopped = e.cancelled || ctl.signal.aborted;
      publish({ state: stopped ? 'cancelled' : 'failed', message: stopped ? 'Stopped. Finished work is kept.' : e.message, error: stopped ? null : e.message });
    }).finally(() => this.productions.delete(pid));
    return { started: true, done };
  },

  cancelProduction(pid) {
    const p = this.productions.get(pid);
    if (!p) return false;
    p.controller.abort();
    return true;
  },
};
