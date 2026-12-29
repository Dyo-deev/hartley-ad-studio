/** Voices, word timing, music and sound effects. */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { KOKORO_VOICES, describeVoice, getMode } from '../modes.mjs';
import { MODEL_SETS, NEED } from '../needs.mjs';
import { splitWords, width } from '../words.mjs';
import { applyLips } from './lips.mjs';

const fail = (message, status = 409) => Object.assign(new Error(message), { status });
const LEAD = 0.3; const TAIL = 0.55;
const SHORT_SFX = new Set(['impact', 'knock', 'shutter', 'thunder', 'whoosh']);

/** Spread words over a recording by their length, when nothing better is known (approximate). */
export function spreadWords(text, seconds, language = '') {
  const ws = splitWords(text, language);
  const total = ws.reduce((a, w) => a + width(w) + 1, 0);
  let t = 0;
  return ws.map((w) => { const d = ((width(w) + 1) / total) * seconds; const o = { w, start: +t.toFixed(3), end: +(t + d).toFixed(3) }; t += d; return o; });
}

export const soundStage = {
  /** Record a scene's narration or dialogue and time every word. */
  async sceneVoice(pid, sid, { ctl } = {}) {
    this.requireModels(MODEL_SETS.voice);
    const scene = this._scene(pid, sid);
    return this._submit(pid, {
      kind: 'scene-voice', label: `Voice for scene ${scene.index}`, owner: 'aux', needMB: NEED.speech, heavy: false,
      run: async (ctx) => {
        const cur = this.store.get(pid);
        const sc = this._scene(pid, sid);
        const mode = getMode(cur.plan.mode);
        const speed = Math.max(0.7, Math.min(1.3, mode.speed * cur.brief.speed));
        const lang = cur.brief.language;
        const segments = sc.dialogue?.length
          ? sc.dialogue.map((d) => { const voice = cur.plan.characters.find((c) => c.id === d.characterId)?.voice || cur.brief.voice; return { text: d.line, voice, speed, lang: describeVoice(voice).lang === lang ? lang : describeVoice(voice).lang, characterId: d.characterId }; })
          : (sc.narration ? [{ text: sc.narration, voice: cur.brief.voice, speed, lang }] : []);
        if (!segments.length) {
          this._setSound(pid, sid, { voicePath: null, voiceSeconds: 0, lead: 0, sceneSeconds: sc.seconds || Math.max(2.5, mode.sceneSec * 0.6), words: [], aligned: false, stale: false, uploaded: false });
          return { silent: true };
        }
        const rel = `assets/scenes/${sid}/voice-${Date.now().toString(36)}.wav`;
        mkdirSync(this.store.assetPath(pid, `assets/scenes/${sid}`), { recursive: true });
        const tts = await this._aux(ctx, 'speech.synthesize_many', { segments, gap: 0.3, out: this.store.assetPath(pid, rel) }, [0, 70]);
        const timing = await this._timeWords(ctx, pid, rel, segments.map((s) => s.text).join(' '), tts.duration, lang, tts.words);
        this._setSound(pid, sid, { voicePath: rel, voiceSeconds: tts.duration, lead: LEAD, sceneSeconds: this._sceneSeconds(sc, tts.duration), ...timing, stale: false, uploaded: false, voice: segments[0].voice, speed,
          lines: tts.spans?.map((g, i) => ({ start: g.start, end: g.end, characterId: segments[i].characterId || null })) || null }, { event: 'scene-voice', detail: `scene ${scene.index}: ${tts.duration}s` });
        return { seconds: tts.duration };
      },
    }, ctl);
  },

  _sceneSeconds(scene, voice) { return Math.max(scene.seconds || 0, 2.2, +(LEAD + voice + TAIL).toFixed(2)); },
  /**
   * The time of every word. A generated voice knows it exactly, in every language (`exact`, from the voice model).
   * English is also heard back by a speech recogniser: that times the words of an own recording and checks a generated voice.
   */
  async _timeWords(ctx, pid, rel, text, seconds, lang, exact = null) {
    const known = exact?.length ? exact : null;
    if (lang.startsWith('en') && this.modelsOk(['faster-whisper-base.en'])) {
      ctx.progress(70, known ? 'Listening to the voice' : 'Timing every word');
      const al = await this._aux(ctx, 'speech.align', { path: this.store.assetPath(pid, rel), text, duration: seconds }, [70, 100]);
      return { words: known || al.words, alignCoverage: al.coverage, heard: al.heard, aligned: true };
    }
    return { words: known || spreadWords(text, seconds, lang), alignCoverage: null, heard: null, aligned: !!known };
  },
  _setSound(pid, sid, patch, event) {
    this._update(pid, (x) => {
      const s = x.plan.scenes.find((k) => k.id === sid);
      if (!s) return;
      s.audio = { ...(s.audio || {}), ...patch, sfx: s.audio?.sfx || [] };
      if (s.motion && Math.abs((s.motion.seconds || 0) - this.sceneLength(s)) > 0.25) s.motion.fitStale = true;
      applyLips(s);
      s.problem = null;
    }, event);
  },

  /** Use the user's own recording for a scene. English speech is transcribed when no text is given. */
  async useVoiceRecording(pid, sid, assetId, { text } = {}) {
    const scene = this._scene(pid, sid);
    const a = this.assets.get(assetId);
    const name = a.kind === 'audio' ? a.file : a.sound;
    if (!name) throw fail('Choose a sound file, or a clip that has sound.', 400);
    if (a.seconds > 30) throw fail('A recording for one scene can be at most 30 seconds.', 400);
    return this._submit(pid, {
      kind: 'scene-voice', label: `Your recording for scene ${scene.index}`, owner: 'aux', needMB: NEED.speech, heavy: false,
      run: async (ctx) => {
        const rel = `assets/scenes/${sid}/recording-${assetId}.wav`;
        mkdirSync(this.store.assetPath(pid, `assets/scenes/${sid}`), { recursive: true });
        copyFileSync(this.assets.path(assetId, name), this.store.assetPath(pid, rel));
        const { brief } = this.store.get(pid);
        let words = String(text ?? scene.narration ?? '').trim();
        let timing = { words: [], alignCoverage: null, heard: null, aligned: false };
        if (!words && brief.language.startsWith('en') && this.modelsOk(['faster-whisper-base.en'])) {
          const t = await this._aux(ctx, 'speech.transcribe', { path: this.store.assetPath(pid, rel) });
          words = t.text; timing = { words: t.words, alignCoverage: null, heard: t.text, aligned: true };
        } else if (words) timing = await this._timeWords(ctx, pid, rel, words, a.seconds, brief.language);
        this._setSound(pid, sid, { voicePath: rel, voiceSeconds: a.seconds, lead: LEAD, sceneSeconds: this._sceneSeconds(scene, a.seconds), ...timing, stale: false, uploaded: true, voice: 'your recording', speed: 1, lines: null }, { event: 'scene-voice', detail: `scene ${scene.index}: your recording` });
        if (words && !scene.narration) this._update(pid, (x) => { const s = x.plan.scenes.find((k) => k.id === sid); if (s) s.narration = words.slice(0, 600); });
        return { seconds: a.seconds };
      },
    });
  },

  /** Music for the whole video and the sound effects of each scene. */
  async soundBed(pid, { ctl } = {}) {
    this.requireModels([]);
    return this._submit(pid, {
      kind: 'sound-bed', label: 'Music and sound effects', owner: 'aux', needMB: NEED.synth, heavy: false,
      run: async (ctx) => {
        const p = this.store.get(pid);
        const { plan } = p;
        const total = plan.scenes.reduce((a, s) => a + this.sceneLength(s), 0);
        mkdirSync(this.store.assetPath(pid, 'assets/audio'), { recursive: true });
        const steps = 1 + plan.scenes.length;
        if (p.brief.music !== false && !plan.music.uploaded) {
          const style = p.brief.music || plan.music.style;
          ctx.progress(5, `Composing ${style} music`);
          const rel = 'assets/audio/music.wav';
          const m = await this.aux.call('synth.music', { style, seconds: Math.ceil(total + 2), seed: plan.music.seed, key: plan.music.key, out: this.store.assetPath(pid, rel) }, { signal: ctx.signal });
          this._update(pid, (x) => { x.plan.music = { ...x.plan.music, path: rel, style, key: m.key, bpm: m.bpm, method: m.method, seconds: Math.ceil(total + 2), stale: false }; });
        }
        let step = 1;
        for (const s of plan.scenes) {
          const sfx = [];
          if (p.brief.sfx !== false) {
            for (const name of s.sfx) {
              ctx.progress(10 + (85 * step) / steps, `Sound effect: ${name}`);
              const rel = `assets/scenes/${s.id}/sfx-${name}.wav`;
              mkdirSync(this.store.assetPath(pid, `assets/scenes/${s.id}`), { recursive: true });
              const dur = Math.min(this.sceneLength(s), SHORT_SFX.has(name) ? 2.5 : 8);
              await this.aux.call('synth.sfx', { name, seconds: dur, seed: s.seed % 9999, out: this.store.assetPath(pid, rel) }, { signal: ctx.signal });
              sfx.push({ name, path: rel, seconds: dur });
            }
          }
          step++;
          this._update(pid, (x) => { const k = x.plan.scenes.find((q) => q.id === s.id); if (k) k.audio = { ...(k.audio || {}), sfx, sfxStale: false }; });
        }
        return { seconds: total };
      },
    }, ctl);
  },

  /** Use the user's own music. They confirm that they may use it. */
  useMusic(pid, assetId) {
    const p = this.store.get(pid);
    if (!p.plan) throw fail('Write the script first.');
    if (!assetId) {
      this._update(pid, (x) => { x.plan.music = { style: x.plan.music.style, key: null, seed: x.plan.music.seed }; }, 'music-removed');
      return this.store.get(pid);
    }
    const a = this.assets.get(assetId);
    const name = a.kind === 'audio' ? a.file : a.sound;
    if (!name) throw fail('Choose a sound file.', 400);
    const rel = `assets/audio/own-${assetId}.wav`;
    mkdirSync(this.store.assetPath(pid, 'assets/audio'), { recursive: true });
    copyFileSync(this.assets.path(assetId, name), this.store.assetPath(pid, rel));
    this._update(pid, (x) => { x.plan.music = { ...x.plan.music, path: rel, uploaded: true, name: a.name, seconds: a.seconds, method: 'your own file', stale: false }; if (x.brief.music === false) x.brief.music = null; }, { event: 'music', detail: a.name });
    return this.store.get(pid);
  },

  async previewVoice(voice, { text, speed = 1 } = {}) {
    this.requireModels(MODEL_SETS.voice);
    if (!KOKORO_VOICES.includes(voice)) throw fail('Unknown voice.', 400);
    const d = describeVoice(voice);
    const dir = join(this.dataDir, 'previews');
    mkdirSync(dir, { recursive: true });
    const sample = text || (d.english ? 'Every story begins with one small detail that nobody else noticed.' : 'Hello, this is a short test of this voice.');
    const out = join(dir, `${voice}-${Math.round(speed * 100)}-${Buffer.from(sample).toString('base64url').slice(0, 24)}-${sample.length}.wav`);
    if (!existsSync(out)) await this._submit(null, { kind: 'voice-preview', label: `Preview ${d.name}`, owner: 'aux', needMB: NEED.speech, heavy: false, run: async (ctx) => this._aux(ctx, 'speech.synthesize', { text: sample, voice, speed, lang: d.lang, out }) });
    return { path: out };
  },
};
