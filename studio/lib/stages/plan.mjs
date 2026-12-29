/** Projects, scripts and scenes: everything that is text. */
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { GRADES, blankPlan, fittingVoice, makeBrief, newScene, pickVoice, planFromTemplate, planWithLlm, rewriteScene, suggestPrompt } from '../director.mjs';
import { MOST_CHARACTERS, describe, looks, mouthOf, person } from '../people.mjs';
import { CAMERA_MOVES, KOKORO_VOICES, MUSIC_STYLES, SFX_NAMES, SHOTS } from '../modes.mjs';
import { VIDEO_KINDS } from '../video-specs.mjs';
import { NEED } from '../needs.mjs';
import { LIP_FACES, applyLips } from './lips.mjs';

const fail = (message, status = 409) => Object.assign(new Error(message), { status });
const str = (v, n = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const MAX_SCENES = 24;

/** Mark what has to be made again after an edit. Finished work stays until its replacement exists. */
const staleClip = (s) => { if (s.motion) s.motion.stale = true; };
const stalePicture = (s) => { if (s.image) s.image.stale = true; if (s.visualKind !== 'upload') staleClip(s); };

export const planStage = {
  createProject(input) {
    const brief = makeBrief(input);
    const p = this.store.create(brief);
    if (input.blank) this.store.update(p.id, (x) => { x.plan = blankPlan(brief); x.status = 'planned'; }, 'planned');
    this.emit('project', { id: p.id });
    return this.store.get(p.id);
  },

  updateBrief(pid, input) {
    const p = this.store.get(pid);
    const merged = makeBrief({ ...p.brief, voiceAuto: false, ...input, seed: input.seed ?? p.brief.seed });
    const changed = (...keys) => keys.some((k) => JSON.stringify(merged[k]) !== JSON.stringify(p.brief[k]));
    const voice = changed('voice', 'speed', 'language');
    const look = changed('look', 'style');
    this._update(pid, (x) => {
      x.brief = merged;
      for (const s of x.plan?.scenes || []) {
        if (voice && s.audio?.voicePath && !s.audio.uploaded) s.audio.stale = true;
        if (look) stalePicture(s);
        if (changed('smooth', 'upscale') && s.motion?.raw) s.motion.fitStale = true;
      }
      if (x.timeline && changed('captions', 'captionStyle')) { x.timeline.settings.captions = merged.captions; x.timeline.settings.captionStyle = merged.captionStyle; }
    }, voice ? 'narrator-changed' : undefined);
    return this.store.get(pid);
  },

  /** Write the script and storyboard, with the local language model or the labelled template planner. */
  async plan(pid, { planner = 'auto', ctl } = {}) {
    const useLlm = planner === 'template' ? false : this.llmReady();
    if (planner === 'llm' && !useLlm) throw fail('The local language model is not installed. Install "Qwen3 4B" and "llama.cpp" on the Models page, or use the template planner.');
    const { brief } = this.store.get(pid);
    return this._submit(pid, {
      kind: 'plan', label: useLlm ? 'Write the script and scenes' : 'Build the scenes from a template', owner: useLlm ? 'llm' : 'node', needMB: useLlm ? NEED.llm : 0, heavy: useLlm,
      run: async (ctx) => {
        const plan = useLlm ? await planWithLlm(brief, this.llm, { signal: ctx.signal, onProgress: ctx.progress }) : planFromTemplate(brief);
        this._update(pid, (x) => { x.plan = plan; if (x.brief.voiceAuto) x.brief.voice = fittingVoice(x.brief, plan); x.status = 'planned'; x.timeline = null; x.qc = null; }, { event: 'planned', detail: `${plan.planner} planner, ${plan.scenes.length} scenes` });
        return plan;
      },
    }, ctl);
  },

  /** Rewrite one scene with the language model, following an instruction such as "make it funnier". */
  async rewriteScene(pid, sid, instruction, { ctl } = {}) {
    if (!this.llmReady()) throw fail('The local language model is not installed (Models page: "Qwen3 4B" and "llama.cpp").');
    const { brief, plan } = this.store.get(pid);
    const scene = plan?.scenes.find((s) => s.id === sid);
    if (!scene) throw fail('Scene not found.', 404);
    return this._submit(pid, {
      kind: 'rewrite', label: `Rewrite scene ${scene.index}`, owner: 'llm', needMB: NEED.llm, heavy: true,
      run: async (ctx) => {
        const r = await rewriteScene(brief, plan, scene, str(instruction, 300), this.llm, { signal: ctx.signal, onProgress: ctx.progress });
        this.patchPlan(pid, { scenes: [{ id: sid, ...r }] });
        return r;
      },
    }, ctl);
  },

  /** Turn a short idea into a detailed prompt for the video model. */
  async improvePrompt(text, { fromPicture = false } = {}) {
    if (!this.llmReady()) throw fail('The local language model is not installed (Models page: "Qwen3 4B" and "llama.cpp").');
    const idea = str(text, 800);
    if (idea.length < 3) throw fail('Write a few words first.', 400);
    return this._submit(null, { kind: 'prompt', label: 'Improve the prompt', owner: 'llm', needMB: NEED.llm, heavy: true,
      run: async (ctx) => ({ prompt: await suggestPrompt(idea, this.llm, { fromPicture, signal: ctx.signal, onProgress: ctx.progress }) }) });
  },

  /** Edit by hand. Changing what a scene shows or says marks what was made from it as out of date. */
  patchPlan(pid, patch) {
    const p = this.store.get(pid);
    if (!p.plan) throw fail('There is no script yet.');
    this._update(pid, (x) => {
      const plan = x.plan;
      if (patch.title !== undefined) plan.title = str(patch.title, 80) || plan.title;
      if (patch.logline !== undefined) plan.logline = str(patch.logline, 240);
      if (patch.music?.style && MUSIC_STYLES.includes(patch.music.style)) { plan.music.style = patch.music.style; x.brief.music = patch.music.style; if (plan.music.path && !plan.music.uploaded) plan.music.stale = true; }
      if (GRADES.includes(patch.grade)) { plan.grade = patch.grade; if (x.timeline) x.timeline.settings.grade = patch.grade; }
      for (const c of patch.characters || []) {
        const t = plan.characters.find((k) => k.id === c.id);
        if (!t) continue;
        const look = () => describe(t) + looks(t);
        const before = look();
        const { kind, gender, age, ...rest } = person({ ...t, ...Object.fromEntries(['name', 'role', 'kind', 'gender', 'age', 'appearance', 'wardrobe'].filter((k) => c[k] !== undefined).map((k) => [k, c[k]])) });
        Object.assign(t, rest, { kind, gender, age, name: rest.name || t.name });
        if (KOKORO_VOICES.includes(c.voice) && c.voice !== t.voice) { t.voice = c.voice; for (const s of plan.scenes) if (s.dialogue.some((d) => d.characterId === t.id) && s.audio) s.audio.stale = true; }
        if (look() !== before) { t.referenceStale = !!t.reference; for (const s of plan.scenes) if (s.characterIds.includes(t.id)) stalePicture(s); }
      }
      for (const l of patch.locations || []) {
        const t = plan.locations.find((k) => k.id === l.id);
        if (!t) continue;
        for (const k of ['name', 'description', 'lighting', 'timeOfDay', 'weather']) if (l[k] !== undefined) t[k] = str(l[k], 200);
        for (const s of plan.scenes) if (s.locationId === t.id) stalePicture(s);
      }
      for (const s of patch.scenes || []) this._patchScene(plan, s);
    }, 'plan-edited');
    return this.store.get(pid);
  },

  _patchScene(plan, s) {
    const t = plan.scenes.find((k) => k.id === s.id);
    if (!t) return;
    if (s.beat !== undefined) t.beat = str(s.beat, 80);
    if (s.narration !== undefined && str(s.narration, 600) !== t.narration) { t.narration = str(s.narration, 600); if (t.audio && !t.audio.uploaded) t.audio.stale = true; }
    if (Array.isArray(s.dialogue)) {
      const next = s.dialogue.slice(0, 6).map((d) => ({ characterId: String(d.characterId || ''), line: str(d.line, 200) })).filter((d) => d.line && plan.characters.some((c) => c.id === d.characterId));
      if (JSON.stringify(next) !== JSON.stringify(t.dialogue)) { if (!t.dialogue.length) t.lipSync = true; t.dialogue = next; t.lipFace = mouthOf(t.characterIds, next); if (t.audio && !t.audio.uploaded) t.audio.stale = true; }
    }
    if (typeof s.lipSync === 'boolean') t.lipSync = s.lipSync;
    let picture = false; let clip = false;
    const set = (k, v) => { if (v !== undefined && v !== t[k]) { t[k] = v; return true; } return false; };
    if (s.visual !== undefined) picture = set('visual', str(s.visual, 400)) || picture;
    if (s.lighting !== undefined) picture = set('lighting', str(s.lighting, 100)) || picture;
    if (SHOTS.includes(s.shot)) picture = set('shot', s.shot) || picture;
    if (plan.locations.some((l) => l.id === s.locationId)) picture = set('locationId', s.locationId) || picture;
    if (Array.isArray(s.characterIds)) {
      const ids = s.characterIds.filter((id) => plan.characters.some((c) => c.id === id)).slice(0, 2);
      if (ids.join() !== t.characterIds.join()) { t.characterIds = ids; t.lipFace = mouthOf(ids, t.dialogue); picture = true; }
    }
    if (LIP_FACES[s.lipFace]) t.lipFace = s.lipFace;
    applyLips(t);
    if (s.action !== undefined) clip = set('action', str(s.action, 400)) || clip;
    if (s.videoPrompt !== undefined) clip = set('videoPrompt', str(s.videoPrompt, 1200)) || clip;
    if (CAMERA_MOVES.includes(s.camera)) clip = set('camera', s.camera) || clip;
    if (VIDEO_KINDS[s.visualKind] && s.visualKind !== t.visualKind) {
      if (s.visualKind === 'upload' && !t.upload) throw fail('Choose a clip from the library for this scene first.', 400);
      t.visualKind = s.visualKind;
      clip = true;
    }
    if (s.seconds !== undefined) { const v = Number(s.seconds); t.seconds = v >= 1.5 && v <= 15 ? Math.round(v * 10) / 10 : null; if (t.audio && !t.audio.voicePath) t.audio.stale = true; if (t.motion) t.motion.fitStale = true; }
    if (Array.isArray(s.sfx)) { t.sfx = s.sfx.filter((n) => SFX_NAMES.includes(n)).slice(0, 3); if (t.audio) t.audio.sfxStale = true; }
    if (picture) stalePicture(t);
    if (clip) staleClip(t);
  },

  // ------------------------------------------------------------------------------------------- scenes
  _editScenes(pid, fn, event) {
    const p = this.store.get(pid);
    if (!p.plan) throw fail('There is no script yet.');
    if (this.productions.has(pid)) throw fail('Stop the production before adding, removing or moving scenes.');
    this._update(pid, (x) => { fn(x.plan.scenes, x); x.plan.scenes.forEach((s, i) => { s.index = i + 1; }); if (x.timeline) x.timeline.outdated = true; }, event);
    return this.store.get(pid);
  },
  addScene(pid, { after, scene } = {}) {
    const p = this.store.get(pid);
    if ((p.plan?.scenes.length || 0) >= MAX_SCENES) throw fail(`A video can have at most ${MAX_SCENES} scenes.`, 400);
    return this._editScenes(pid, (scenes, x) => {
      const at = after ? scenes.findIndex((s) => s.id === after) + 1 : scenes.length;
      const s = newScene(x.plan, x.brief, `s${randomBytes(3).toString('hex')}`);
      scenes.splice(at, 0, s);
      if (scene) this._patchScene(x.plan, { ...scene, id: s.id });
    }, 'scene-added');
  },
  removeScene(pid, sid) {
    if ((this.store.get(pid).plan?.scenes.length || 0) <= 1) throw fail('A video needs at least one scene.', 400);
    return this._editScenes(pid, (scenes) => { const i = scenes.findIndex((s) => s.id === sid); if (i < 0) throw fail('Scene not found.', 404); scenes.splice(i, 1); }, 'scene-removed');
  },
  moveScene(pid, sid, to) {
    return this._editScenes(pid, (scenes) => {
      const i = scenes.findIndex((s) => s.id === sid);
      if (i < 0) throw fail('Scene not found.', 404);
      const [s] = scenes.splice(i, 1);
      scenes.splice(Math.max(0, Math.min(scenes.length, Number(to) || 0)), 0, s);
    }, 'scene-moved');
  },
  duplicateScene(pid, sid) {
    if (this.store.get(pid).plan?.scenes.length >= MAX_SCENES) throw fail(`A video can have at most ${MAX_SCENES} scenes.`, 400);
    return this._editScenes(pid, (scenes) => {
      const i = scenes.findIndex((s) => s.id === sid);
      if (i < 0) throw fail('Scene not found.', 404);
      const id = `s${randomBytes(3).toString('hex')}`;
      const copy = JSON.parse(JSON.stringify(scenes[i]).replaceAll(`assets/scenes/${sid}/`, `assets/scenes/${id}/`));
      const from = this.store.assetPath(pid, `assets/scenes/${sid}`);
      if (existsSync(from)) { const to = this.store.assetPath(pid, `assets/scenes/${id}`); mkdirSync(to, { recursive: true }); cpSync(from, to, { recursive: true }); }
      scenes.splice(i + 1, 0, { ...copy, id, seed: (copy.seed + 7919) % 2 ** 28 });
    }, 'scene-duplicated');
  },

  addLibraryCharacter(pid, libId) {
    const p = this.store.get(pid);
    if (!p.plan) throw fail('Write the script first.');
    if (p.plan.characters.length >= MOST_CHARACTERS) throw fail(`A video can have at most ${MOST_CHARACTERS} characters.`, 400);
    const { profile, reference } = this.store.libraryImport(pid, libId);
    this._update(pid, (x) => { x.plan.characters.push({ id: this._nextCharacterId(x.plan), ...person(profile), voice: profile.voice, seed: Date.now() % 100000, reference: { ...reference, versions: 1 } }); }, { event: 'character-imported', detail: profile.name });
    return this.store.get(pid);
  },
  _nextCharacterId(plan) { return `c${Math.max(0, ...plan.characters.map((c) => Number(c.id.slice(1)) || 0)) + 1}`; },
  addCharacter(pid, input) {
    const p = this.store.get(pid);
    if (!p.plan) throw fail('Write the script first.');
    if (p.plan.characters.length >= MOST_CHARACTERS) throw fail(`A video can have at most ${MOST_CHARACTERS} characters.`, 400);
    const c = person(input);
    const voice = KOKORO_VOICES.includes(input.voice) ? input.voice : pickVoice(p.brief.language, c.gender, p.plan.characters.length);
    this._update(pid, (x) => { x.plan.characters.push({ id: this._nextCharacterId(x.plan), ...c, name: c.name || 'New character', voice, seed: Date.now() % 100000, reference: null }); }, 'character-added');
    return this.store.get(pid);
  },
  removeCharacter(pid, cid) {
    this._update(pid, (x) => {
      x.plan.characters = x.plan.characters.filter((c) => c.id !== cid);
      for (const s of x.plan.scenes) {
        if (s.characterIds.includes(cid)) { s.characterIds = s.characterIds.filter((c) => c !== cid); stalePicture(s); }
        if (s.dialogue.some((d) => d.characterId === cid)) { s.dialogue = s.dialogue.filter((d) => d.characterId !== cid); if (s.audio) s.audio.stale = true; }
      }
    }, 'character-removed');
    return this.store.get(pid);
  },

  deleteProject(pid) {
    this.cancelProduction(pid);
    this.store.remove(pid);
    this.emit('project', { id: pid, deleted: true });
  },
};
