/** Still pictures: character references and the first frame (or the only frame) of a scene. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { characterPrompt, scenePrompt } from '../prompts.mjs';
import { MODEL_SETS, NEED } from '../needs.mjs';
import { guessFactor } from '../video-specs.mjs';

const fail = (message, status = 409) => Object.assign(new Error(message), { status });
export const PICTURE_QUALITY = { draft: { width: 384, height: 672, steps: 4 }, standard: { width: 512, height: 896, steps: 5 }, high: { width: 512, height: 896, steps: 8 } };
const SECONDS = 45; // for one standard picture, measured on the computer the estimates come from
/** The work of a picture compared with a standard one: passes (the first two count twice) times size. */
const work = ({ steps, width, height }) => ((steps + 2) * width * height) / (7 * 512 * 896);
const FACE_SHOTS = new Set(['extreme close-up', 'close-up', 'medium shot', 'over-the-shoulder', 'low angle', 'high angle']);
const TURNED = 0.3; // measured: a face that looks at the camera 0 to 0.1, a head turned to the neighbour 0.5 to 0.9
const SOFT = 0.4; // a face with less than this part of the other's sharpness is out of focus (measured: 0.18 in a bad picture, 0.96 in a good one)
export const MOST_PICTURES = 3; // of one scene, drawn by the studio itself until one passes the check

/**
 * What is wrong with a picture, from its measurements (`an`: faces.analyze). A scene with lip-sync needs more than a
 * good picture: everybody who speaks has to be sharp and has to look at the camera, or the mouth cannot follow the voice.
 */
export function pictureIssues(scene, plan, an) {
  const issues = [];
  const people = scene.characterIds.map((id) => plan.characters.find((c) => c.id === id)).filter((c) => c && c.kind !== 'animal');
  if (people.length && FACE_SHOTS.has(scene.shot) && !an.faces.length) issues.push('no face found where a character should be');
  if (an.faces.length > 2) issues.push(`${an.faces.length} faces (duplicates)`);
  if (an.sharpness < 8) issues.push(`very soft picture (${an.sharpness})`);
  if (an.meanLuma < 22 || an.meanLuma > 215) issues.push(`extreme exposure (${an.meanLuma})`);
  if (!scene.lipSync || !people.length || !an.faces.length) return issues;
  const near = an.faces.filter((f) => f.areaPct > 0.2 * an.faces[0].areaPct).slice(0, 2).sort((a, b) => a.x - b.x); // smaller faces are people in the background, as for the lip-sync
  if (people.length === 2 && near.length < 2) return [...issues, 'only one of the two faces can be seen'];
  const speaking = people.length < 2 || scene.lipFace === 'largest' ? [an.faces[0]] : scene.lipFace === 'left' ? [near[0]] : scene.lipFace === 'right' ? [near[1]] : near;
  if (speaking.some((f) => f.turn > TURNED)) issues.push('a speaker does not look at the camera');
  if (near.length === 2 && speaking.some((f) => f.sharpness < SOFT * Math.max(near[0].sharpness, near[1].sharpness))) issues.push('a speaker is out of focus');
  return issues;
}

export const pictureStage = {
  /** Seconds for one picture on this computer; measured as soon as it has drawn some. */
  pictureSeconds(quality) { return Math.round((this.speed.picture || SECONDS * guessFactor(this.hardware?.cpu)) * work(PICTURE_QUALITY[quality] || PICTURE_QUALITY.standard)); },
  _notePicture(q, seconds) { const now = seconds / work(q); this._noteSpeed({ picture: +(this.speed.picture ? this.speed.picture * 0.6 + now * 0.4 : now).toFixed(1) }); },

  async characterReference(pid, cid, { upload, seedOffset = 0, ctl } = {}) {
    this.requireModels([...MODEL_SETS.picture, ...MODEL_SETS.face]);
    const p = this.store.get(pid);
    const ch = p.plan?.characters.find((c) => c.id === cid);
    if (!ch) throw fail('Character not found.', 404);
    if (ch.kind === 'animal') throw fail('Only the faces of people can be learned. Animals stay the same through their description.', 400);
    const q = PICTURE_QUALITY[p.brief.quality] || PICTURE_QUALITY.standard;
    return this._submit(pid, {
      kind: 'character', label: `Reference picture: ${ch.name}`, owner: 'py', needMB: NEED.image, heavy: true,
      run: async (ctx) => {
        const dir = `assets/characters/${cid}`;
        const n = (ch.reference?.versions || 0) + 1;
        const imageRel = `${dir}/ref-v${n}.png`;
        mkdirSync(this.store.assetPath(pid, dir), { recursive: true });
        if (upload) writeFileSync(this.store.assetPath(pid, imageRel), upload);
        else await this._py(ctx, 'image.generate', { ...characterPrompt(ch), seed: ch.seed + seedOffset + n * 17, out: this.store.assetPath(pid, imageRel), width: q.width, height: Math.round(q.width * 1.5 / 8) * 8, steps: q.steps + 1, guidance: 1.5 }, [0, 70]);
        ctx.progress(70, 'Learning the face');
        const embRel = `${dir}/ref-v${n}.pt`;
        const emb = await this._py(ctx, 'image.embed_reference', { image: this.store.assetPath(pid, imageRel), out: this.store.assetPath(pid, embRel) }, [70, 100]);
        if (!emb.faceFound) throw fail(upload ? 'No face was found in that photo. Use a clear, front-facing photo.' : 'The generated picture has no clear face. Try again: it will use a different starting point.');
        this._update(pid, (x) => {
          const c = x.plan.characters.find((k) => k.id === cid);
          if (!c) return;
          c.reference = { image: imageRel, embedding: embRel, source: upload ? 'uploaded' : 'generated', versions: n };
          c.referenceStale = false; c.referenceProblem = null;
          for (const s of x.plan.scenes) if (s.characterIds.includes(cid)) { if (s.image && !s.image.uploaded) s.image.stale = true; if (s.motion && s.visualKind !== 'upload' && s.visualKind !== 'ai-video') s.motion.stale = true; }
        }, { event: 'character-reference', detail: `${ch.name} (${upload ? 'uploaded' : 'generated'})` });
        return { image: imageRel };
      },
    }, ctl);
  },

  async sceneImage(pid, sid, { seedOffset = 0, ctl } = {}) {
    this.requireModels(MODEL_SETS.picture);
    const scene = this._scene(pid, sid);
    return this._submit(pid, {
      kind: 'scene-image', label: `Picture for scene ${scene.index}`, owner: 'py', needMB: NEED.image, heavy: true,
      run: async (ctx) => {
        const cur = this.store.get(pid);
        const sc = this._scene(pid, sid);
        const sp = scenePrompt(cur.plan, sc, cur.brief);
        const q = PICTURE_QUALITY[cur.brief.quality] || PICTURE_QUALITY.standard;
        const v = (sc.image?.versions?.length || 0) + 1;
        const rel = `assets/scenes/${sid}/image-v${v}.png`;
        mkdirSync(this.store.assetPath(pid, `assets/scenes/${sid}`), { recursive: true });
        const seed = sc.seed + seedOffset;
        const res = await this._py(ctx, 'image.generate', { parts: sp.parts, people: sp.people, against: sp.against, refs: sp.refs.map((r) => r && this.store.assetPath(pid, r)), ipScale: sp.ipScale, seed, out: this.store.assetPath(pid, rel), width: q.width, height: q.height, steps: q.steps, guidance: 1.5 });
        this._notePicture(q, res.seconds);
        this._setPicture(pid, sid, { path: rel, prompt: res.prompt, seed, seconds: res.seconds, identityRefs: res.identityRefs, width: res.width, height: res.height }, { event: 'scene-image', detail: `scene ${scene.index} in ${res.seconds}s` });
        return { path: rel };
      },
    }, ctl);
  },

  _setPicture(pid, sid, picture, event) {
    this._update(pid, (x) => {
      const s = x.plan.scenes.find((k) => k.id === sid);
      if (!s) return;
      const versions = [...(s.image?.versions || []), { path: picture.path, seed: picture.seed ?? 0, at: Date.now() }];
      s.image = { prompt: '', seed: 0, seconds: 0, identityRefs: 0, ...picture, versions, stale: false, check: null };
      if (s.motion && (s.visualKind === 'camera-move' || s.visualKind === 'photo-video')) s.motion.stale = true;
      s.problem = null;
    }, event);
  },

  /** Make an earlier picture the current one for a scene; a clip made from another picture is then out of date. */
  useImageVersion(pid, sid, index) {
    const scene = this._scene(pid, sid);
    const v = scene.image?.versions?.[index];
    if (!v) throw fail('That picture does not exist.', 404);
    this._update(pid, (x) => {
      const s = x.plan.scenes.find((k) => k.id === sid);
      s.image = { ...s.image, path: v.path, seed: v.seed, stale: false, check: v.check || null };
      if (s.motion && (s.visualKind === 'camera-move' || s.visualKind === 'photo-video')) s.motion.stale = true;
    }, { event: 'image-version', detail: `scene ${scene.index}, picture ${index + 1}` });
    return this.store.get(pid);
  },

  /** Look at every generated picture (faces, sharpness, exposure) so defects are caught before the slow steps. */
  async checkImages(pid, { ctl } = {}) {
    this.requireModels(['opencv-yunet-sface']);
    return this._submit(pid, {
      kind: 'check-images', label: 'Check the pictures', owner: 'aux', needMB: NEED.faces, heavy: false,
      run: async (ctx) => {
        const { plan } = this.store.get(pid);
        const flagged = [];
        let i = 0;
        for (const s of plan.scenes) {
          if (!s.image?.path || s.image.uploaded) continue;
          ctx.progress((100 * i++) / plan.scenes.length, `Checking scene ${s.index}`);
          const an = await this.aux.call('faces.analyze', { path: this.store.assetPath(pid, s.image.path) }, { signal: ctx.signal });
          const issues = pictureIssues(s, plan, an);
          const check = { at: Date.now(), faces: an.faces.length, sharpness: an.sharpness, meanLuma: an.meanLuma, issues };
          this._update(pid, (x) => {
            const k = x.plan.scenes.find((q) => q.id === s.id);
            if (k?.image?.path !== s.image.path) return; // it was replaced in the meantime
            k.image.check = check;
            const version = k.image.versions?.find((v) => v.path === k.image.path);
            if (version) version.check = check; // kept with the picture, so that the best one can be chosen later
          });
          if (issues.length) flagged.push({ sceneId: s.id, issues });
        }
        return { flagged };
      },
    }, ctl);
  },

  /** After several tries: go back to the picture with the fewest faults, if that is not the last one. */
  keepBestPictures(pid) {
    for (const s of this.store.get(pid).plan.scenes) {
      const versions = s.image?.versions || [];
      if (s.image?.uploaded || versions.length < 2 || !s.image.check?.issues?.length) continue;
      const faults = (v) => (v.check ? v.check.issues.length : Infinity);
      const best = versions.reduce((b, v, i) => (faults(v) < faults(versions[b]) ? i : b), Math.max(0, versions.findIndex((v) => v.path === s.image.path)));
      if (versions[best].path !== s.image.path) this.useImageVersion(pid, s.id, best);
    }
  },

  _scene(pid, sid) {
    const s = this.store.get(pid).plan?.scenes.find((k) => k.id === sid);
    if (!s) throw fail('Scene not found.', 404);
    return s;
  },
};
