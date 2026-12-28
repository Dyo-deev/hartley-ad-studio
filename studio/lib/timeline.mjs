/**
 * Multi-track timeline model.
 * video: scene clips laid out with transitions. voice/sfx/captions are anchored to their scene's video clip,
 * so trimming, reordering or changing speed keeps sound and captions in sync. music runs across the whole video.
 */
import { randomBytes } from 'node:crypto';

const id = (p) => `${p}${randomBytes(3).toString('hex')}`;
export const TRANSITIONS = ['none', 'fade', 'fadeblack', 'dissolve', 'wipeleft', 'wiperight', 'slideleft', 'slideright', 'circleopen', 'zoomin', 'pixelize'];

export function defaultSettings(project) {
  return { width: 1080, height: 1920, fps: 30, grade: project.plan?.grade || 'natural', grain: 0, loudness: -14, music: true, sfx: true,
    captions: project.brief.captions !== false, captionStyle: project.brief.captionStyle || 'word-pop', captionAccent: '#FFD400', musicVolume: 0.32, sfxVolume: 0.55, voiceVolume: 1, duck: true };
}

export function buildTimeline(project) {
  const plan = project.plan;
  if (!plan) throw new Error('Create the plan first.');
  const old = project.timeline;
  const settings = { ...defaultSettings(project), ...(old?.settings || {}) };
  const tracks = { video: [], voice: [], sfx: [], captions: [], music: [] };
  for (const s of plan.scenes) {
    const dur = s.audio?.sceneSeconds || s.seconds || 4;
    const prev = old?.tracks?.video?.find((c) => c.sceneId === s.id);
    tracks.video.push({ id: prev?.id || id('v'), sceneId: s.id, src: s.motion?.path || null, still: s.image?.path || null, start: 0, duration: prev?.duration && prev.userEdited ? prev.duration : dur, trimIn: prev?.trimIn || 0,
      speed: prev?.speed || 1, grade: prev?.grade || null, transitionIn: prev?.transitionIn || (tracks.video.length ? { type: 'fade', duration: 0.3 } : null), userEdited: !!prev?.userEdited });
    if (s.audio?.voicePath) tracks.voice.push({ id: id('a'), sceneId: s.id, src: s.audio.voicePath, offset: s.audio.lead ?? 0.3, duration: s.audio.voiceSeconds, trimIn: 0, volume: 1 });
    for (const sx of s.audio?.sfx || []) tracks.sfx.push({ id: id('x'), sceneId: s.id, src: sx.path, name: sx.name, offset: 0, duration: sx.seconds, trimIn: 0, volume: 1 });
    if (s.audio?.words?.length) tracks.captions.push({ id: id('t'), sceneId: s.id, offset: s.audio.lead ?? 0.3, words: s.audio.words.map((w) => ({ w: w.w, start: w.start, end: w.end })), enabled: true });
  }
  if (plan.music?.path) tracks.music.push({ id: id('m'), src: plan.music.path, start: 0, duration: 0, trimIn: 0, volume: 1 });
  const tl = { version: 1, settings, tracks };
  relayout(tl);
  return tl;
}

/** Recompute clip start times: video clips back to back, minus transition overlaps; anchored clips follow their scene. */
export function relayout(tl) {
  let t = 0;
  for (const [i, c] of tl.tracks.video.entries()) {
    const d = Math.max(0.2, c.duration);
    const tr = i > 0 && c.transitionIn && c.transitionIn.type !== 'none' ? Math.min(c.transitionIn.duration, d * 0.45, tl.tracks.video[i - 1].duration * 0.45) : 0;
    if (c.transitionIn && i > 0) c.transitionIn.duration = tr || c.transitionIn.duration;
    c.start = Math.max(0, t - tr);
    c.effectiveTransition = tr;
    t = c.start + d;
  }
  tl.duration = t;
  const clipOf = (sceneId) => tl.tracks.video.find((c) => c.sceneId === sceneId);
  for (const tr of ['voice', 'sfx']) for (const c of tl.tracks[tr]) { const v = clipOf(c.sceneId); if (v) c.start = v.start + (c.offset || 0); }
  for (const c of tl.tracks.captions) { const v = clipOf(c.sceneId); if (v) c.start = v.start + (c.offset || 0); }
  for (const c of tl.tracks.music) c.duration = t;
  return tl;
}

/** Validate a timeline coming from the editor and keep only fields we understand. */
export function sanitizeTimeline(input, current, project) {
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const out = { version: 1, settings: { ...current.settings }, tracks: { video: [], voice: [], sfx: [], captions: [], music: [] } };
  const st = input.settings || {};
  const S = out.settings;
  if (typeof st.grade === 'string') S.grade = st.grade;
  S.grain = num(st.grain, S.grain, 0, 30); S.loudness = num(st.loudness, S.loudness, -24, -8);
  for (const k of ['music', 'sfx', 'captions', 'duck']) if (typeof st[k] === 'boolean') S[k] = st[k];
  if (['word-pop', 'karaoke', 'classic'].includes(st.captionStyle)) S.captionStyle = st.captionStyle;
  if (/^#[0-9a-fA-F]{6}$/.test(st.captionAccent || '')) S.captionAccent = st.captionAccent;
  S.musicVolume = num(st.musicVolume, S.musicVolume, 0, 1.5); S.sfxVolume = num(st.sfxVolume, S.sfxVolume, 0, 1.5); S.voiceVolume = num(st.voiceVolume, S.voiceVolume, 0, 1.5);
  const validScene = new Set(project.plan.scenes.map((s) => s.id));
  const byId = new Map(current.tracks.video.map((c) => [c.id, c]));
  for (const c of input.tracks?.video || []) {
    const base = byId.get(c.id);
    if (!base || !validScene.has(base.sceneId)) continue;
    const tr = c.transitionIn && TRANSITIONS.includes(c.transitionIn.type) ? { type: c.transitionIn.type, duration: num(c.transitionIn.duration, 0.3, 0.1, 1.5) } : null;
    out.tracks.video.push({ ...base, duration: num(c.duration, base.duration, 0.5, 15), trimIn: num(c.trimIn, base.trimIn, 0, 30), speed: num(c.speed, 1, 0.25, 4), grade: c.grade === null ? null : (typeof c.grade === 'string' ? c.grade : base.grade),
      transitionIn: tr && out.tracks.video.length ? tr : null, userEdited: true });
  }
  if (!out.tracks.video.length) throw new Error('The timeline needs at least one video clip.');
  for (const track of ['voice', 'sfx']) {
    const cur = new Map(current.tracks[track].map((c) => [c.id, c]));
    for (const c of input.tracks?.[track] || []) { const b = cur.get(c.id); if (b) out.tracks[track].push({ ...b, offset: num(c.offset, b.offset, 0, 20), volume: num(c.volume, b.volume, 0, 2), muted: !!c.muted }); }
  }
  const curCap = new Map(current.tracks.captions.map((c) => [c.id, c]));
  for (const c of input.tracks?.captions || []) {
    const b = curCap.get(c.id);
    if (!b) continue;
    const words = Array.isArray(c.words) && c.words.length === b.words.length ? b.words.map((w, i) => ({ ...w, w: String(c.words[i].w ?? w.w).slice(0, 40) })) : b.words;
    out.tracks.captions.push({ ...b, words, enabled: c.enabled !== false });
  }
  for (const m of current.tracks.music) { const c = (input.tracks?.music || []).find((x) => x.id === m.id); out.tracks.music.push({ ...m, volume: c ? num(c.volume, m.volume, 0, 2) : m.volume, muted: !!c?.muted }); }
  relayout(out);
  return out;
}
