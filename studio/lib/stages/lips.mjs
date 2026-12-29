/**
 * Lip-sync: the mouth in a finished clip follows the scene's voice. The clip without lip-sync is kept next to it, so it
 * can be switched off and on again without drawing anything twice.
 */
import { NEED } from '../needs.mjs';
import { sideOf } from '../people.mjs';

const fail = (message, status = 409) => Object.assign(new Error(message), { status });
export const LIP_FACES = { largest: 'The largest face', left: 'The person on the left', right: 'The person on the right', both: 'Both people, in turn' };

/** Two people who talk to each other: who speaks from when to when in the recording. Null when only one person speaks. */
function turnsOf(s) {
  const lines = (s.audio?.lines || []).filter((l) => l.characterId);
  return s.characterIds.length === 2 && new Set(lines.map((l) => l.characterId)).size === 2 ? lines.map((l) => ({ start: l.start, end: l.end, who: sideOf(s.characterIds, l.characterId) })) : null;
}
const faceOf = (s) => (!LIP_FACES[s.lipFace] || (s.lipFace === 'both' && !turnsOf(s)) ? 'largest' : s.lipFace);
/** What the lip-sync worker has to know about the speakers. */
export const mouths = (s) => { const face = faceOf(s); return face === 'both' ? { who: 'largest', turns: turnsOf(s) } : { who: face }; };
const fits = (s) => { const l = s.motion?.lips; return !!l && l.voice === s.audio?.voicePath && l.face === faceOf(s); };

/** Show the version with or without lip-sync, whichever is right for the scene as it is now. */
export function applyLips(s) {
  const l = s.motion?.lips;
  if (l) s.motion.path = s.lipSync && l.path && fits(s) ? l.path : l.from;
}

export const lipStage = {
  /** Is there a mouth to match that has not been matched yet? A scene where it cannot work is not tried again by itself. */
  lipsPending(s) {
    return !!s.lipSync && !!s.audio?.voicePath && !s.audio.stale && !!s.motion?.path && !fits(s) && this.lipsReady();
  },

  lipSeconds(s) {
    const spoken = (s.audio?.voiceSeconds || Math.max(1.5, (s.dialogue || []).map((d) => d.line).join(' ').split(/\s+/).length * 0.4)) + 0.5;
    return Math.round(25 + spoken * 30 * (this.capabilities().lipSync.secondsPerFrame || 1));
  },

  async sceneLips(pid, sid, { ctl, again = false } = {}) {
    this.requireModels(this.modelsFor('lipSync'));
    const scene = this._scene(pid, sid);
    if (!scene.audio?.voicePath) throw fail(`Scene ${scene.index} has no voice yet.`);
    if (!scene.motion?.path || scene.motion.stale || scene.motion.fitStale) throw fail(`Scene ${scene.index}: make its clip first.`);
    if (!again && fits(scene) && scene.motion.lips.path) return scene.motion.lips;
    return this._submit(pid, {
      kind: 'scene-lips', label: `Lip-sync for scene ${scene.index}`, owner: 'py', needMB: NEED.lipsync, heavy: true, away: ['lipSync'],
      run: async (ctx) => {
        const s = this._scene(pid, sid);
        const from = s.motion.lips?.from || s.motion.path;
        const voice = s.audio.voicePath;
        const face = faceOf(s);
        const rel = `assets/scenes/${sid}/talk-${Date.now().toString(36)}.mp4`;
        const abs = (p) => this.store.assetPath(pid, p);
        const save = (lips, event) => this._update(pid, (x) => {
          const t = x.plan.scenes.find((k) => k.id === sid);
          if (!t?.motion || (t.motion.lips?.from || t.motion.path) !== from) return; // the clip was replaced meanwhile
          t.motion.lips = { from, voice, face, at: Date.now(), ...lips };
          applyLips(t);
        }, event);
        try {
          const res = await this._py(ctx, 'lipsync.sync', { path: abs(from), voice: abs(voice), at: s.audio.lead || 0, out: abs(rel), ...mouths(s) });
          if (!ctx.helper && res.perFrame && res.frames - res.resumed > 20) this._noteSpeed({ lips: +((this.speed.lips ? this.speed.lips * 0.5 : 0) + res.perFrame * (this.speed.lips ? 0.5 : 1)).toFixed(3) });
          save({ path: rel, frames: res.frames, opening: res.opening, faceHeight: res.faceHeight, elapsed: res.elapsed, error: null }, { event: 'scene-lips', detail: `scene ${s.index}: ${res.frames} frames in ${Math.round(res.elapsed)}s` });
          return res;
        } catch (e) {
          if (!e.cancelled) save({ path: null, error: e.message.replace(/^\w*Error: /, '') });
          throw e;
        }
      },
    }, ctl);
  },
};
