/**
 * Multi-track timeline model.
 * video: scene clips laid out with transitions. voice/sfx/captions are anchored to their scene's video clip,
 * so trimming, reordering or changing speed keeps sound and captions in sync. music runs across the whole video.
 */
import { randomBytes } from 'node:crypto';
import { TEXT_LOOKS, TEXT_SIZES, retime } from './captions.mjs';
import { joinWords } from './words.mjs';

const id = (p) => `${p}${randomBytes(3).toString('hex')}`;
export const TRANSITIONS = ['none', 'fade', 'fadeblack', 'dissolve', 'wipeleft', 'wiperight', 'slideleft', 'slideright', 'circleopen', 'zoomin', 'pixelize'];

export function defaultSettings(project) {
  return { width: 1080, height: 1920, fps: 30, grade: project.plan?.grade || 'natural', grain: 0, loudness: -14, music: true, sfx: true,
    captions: project.brief.captions !== false, captionStyle: project.brief.captionStyle || 'word-pop', captionAccent: '#FFD400', captionPosition: 'low', musicVolume: 0.32, sfxVolume: 0.55, voiceVolume: 1, duck: true };
}

export function buildTimeline(project) {
  const plan = project.plan;
  if (!plan) throw new Error('Create the plan first.');
  const old = project.timeline;
  const settings = { ...defaultSettings(project), ...(old?.settings || {}) };
  const tracks = { video: [], voice: [], sfx: [], captions: [], music: [], text: (old?.tracks?.text || []).filter((t) => !t.sceneId || plan.scenes.some((s) => s.id === t.sceneId)) };
  const silent = (s) => (s.motion?.seconds ? Math.max(1, s.motion.seconds - 0.4) : null);
  for (const s of plan.scenes) {
    const dur = (s.audio?.voicePath ? s.audio.sceneSeconds : s.seconds || silent(s) || s.audio?.sceneSeconds) || 3;
    const prev = old?.tracks?.video?.find((c) => c.sceneId === s.id);
    tracks.video.push({ id: prev?.id || id('v'), sceneId: s.id, src: s.motion?.path || null, still: s.image?.path || s.motion?.poster || null, kind: s.motion?.kind || null, start: 0, duration: prev?.duration && prev.userEdited ? prev.duration : dur, trimIn: prev?.trimIn || 0,
      speed: prev?.speed || 1, grade: prev?.grade || null, transitionIn: prev?.transitionIn || (tracks.video.length ? { type: 'fade', duration: 0.3 } : null), userEdited: !!prev?.userEdited });
    // Levels, mutes and shifts made by hand survive a rebuild.
    const kept = (track, match, offset) => { const was = old?.tracks?.[track]?.find((c) => c.sceneId === s.id && match(c)); return { id: was?.id || id(track === 'voice' ? 'a' : 'x'), offset: was?.offset ?? offset, volume: was?.volume ?? 1, muted: !!was?.muted }; };
    if (s.audio?.voicePath) tracks.voice.push({ sceneId: s.id, src: s.audio.voicePath, duration: s.audio.voiceSeconds, trimIn: 0, ...kept('voice', () => true, s.audio.lead ?? 0.3) });
    for (const sx of s.audio?.sfx || []) tracks.sfx.push({ sceneId: s.id, src: sx.path, name: sx.name, duration: sx.seconds, trimIn: 0, ...kept('sfx', (c) => c.name === sx.name, 0) });
    if (s.audio?.words?.length) {
      const was = old?.tracks?.captions?.find((c) => c.sceneId === s.id);
      const keep = was?.userEdited && was.voice === s.audio.voicePath; // edited subtitles survive a rebuild unless the recording changed
      tracks.captions.push({ id: was?.id || id('t'), sceneId: s.id, voice: s.audio.voicePath, offset: s.audio.lead ?? 0.3, words: keep ? was.words : s.audio.words.map((w) => ({ w: w.w, start: w.start, end: w.end })), enabled: was?.enabled !== false, userEdited: !!keep });
    }
  }
  if (plan.music?.path && project.brief.music !== false) { const was = old?.tracks?.music?.[0]; tracks.music.push({ id: was?.id || id('m'), src: plan.music.path, start: 0, duration: 0, trimIn: 0, volume: was?.volume ?? 1, muted: !!was?.muted, length: plan.music.seconds || null }); }
  const tl = { version: 1, settings, tracks };
  relayout(tl);
  return tl;
}

/** Does the timeline still show the newest clip, voice, effects and music of every scene? */
export function isOutdated(project) {
  const { plan, timeline: tl } = project;
  if (!tl || !plan) return false;
  if (tl.outdated) return true;
  const clips = new Map(tl.tracks.video.map((c) => [c.sceneId, c]));
  const same = (a, b) => (a || null) === (b || null);
  const sound = (track, sceneId) => tl.tracks[track].filter((c) => c.sceneId === sceneId).map((c) => c.src).sort().join();
  if (clips.size !== plan.scenes.length) return true;
  for (const s of plan.scenes) {
    const c = clips.get(s.id);
    if (!c || !same(c.src, s.motion?.path) || !same(sound('voice', s.id), s.audio?.voicePath) || !same(sound('sfx', s.id), (s.audio?.sfx || []).map((x) => x.path).sort().join())) return true;
  }
  return !same(tl.tracks.music[0]?.src, project.brief.music === false ? null : plan.music?.path);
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
  for (const c of tl.tracks.text || []) { const v = c.sceneId && clipOf(c.sceneId); c.start = v ? v.start + (c.offset || 0) : Math.min(c.offset || 0, Math.max(0, t - 0.3)); }
  return tl;
}

/** Validate a timeline coming from the editor and keep only fields we understand. */
export function sanitizeTimeline(input, current, project) {
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const out = { version: 1, settings: { ...current.settings }, tracks: { video: [], voice: [], sfx: [], captions: [], music: [], text: [] } };
  const st = input.settings || {};
  const S = out.settings;
  if (typeof st.grade === 'string') S.grade = st.grade;
  S.grain = num(st.grain, S.grain, 0, 30); S.loudness = num(st.loudness, S.loudness, -24, -8);
  for (const k of ['music', 'sfx', 'captions', 'duck']) if (typeof st[k] === 'boolean') S[k] = st[k];
  if (['word-pop', 'karaoke', 'classic'].includes(st.captionStyle)) S.captionStyle = st.captionStyle;
  if (/^#[0-9a-fA-F]{6}$/.test(st.captionAccent || '')) S.captionAccent = st.captionAccent;
  if (['low', 'middle', 'top'].includes(st.captionPosition)) S.captionPosition = st.captionPosition;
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
    const text = typeof c.text === 'string' ? c.text : Array.isArray(c.words) ? joinWords(c.words.map((w) => String(w?.w ?? ''))) : null;
    const words = text === null ? b.words : retime(b.words, text);
    const shift = num(c.shift, 0, -3, 3);
    const changed = shift !== 0 || words.map((w) => w.w).join(' ') !== b.words.map((w) => w.w).join(' ');
    out.tracks.captions.push({ ...b, words: shift ? words.map((w) => ({ ...w, start: Math.max(0, +(w.start + shift).toFixed(3)), end: Math.max(0.05, +(w.end + shift).toFixed(3)) })) : words, enabled: c.enabled !== false, userEdited: b.userEdited || changed });
  }
  for (const m of current.tracks.music) { const c = (input.tracks?.music || []).find((x) => x.id === m.id); out.tracks.music.push({ ...m, volume: c ? num(c.volume, m.volume, 0, 2) : m.volume, muted: !!c?.muted }); }
  for (const t of (input.tracks?.text || []).slice(0, 40)) {
    const text = String(t.text ?? '').replace(/\r/g, '').slice(0, 200);
    if (!text.trim()) continue;
    out.tracks.text.push({ id: /^o[a-f0-9]{6}$/.test(t.id || '') ? t.id : id('o'), text, sceneId: validScene.has(t.sceneId) ? t.sceneId : null, offset: num(t.offset, 0, 0, 600), duration: num(t.duration, 2.5, 0.3, 60), y: num(t.y, 0.2, 0.06, 0.92),
      size: TEXT_SIZES[t.size] ? t.size : 'medium', look: TEXT_LOOKS[t.look] ? t.look : 'outline', color: /^#[0-9a-fA-F]{6}$/.test(t.color || '') ? t.color : '#FFFFFF' });
  }
  relayout(out);
  return out;
}

/** Caption lines with absolute times (for burning in, subtitle files and the preview). */
export function captionLines(tl) {
  return tl.tracks.captions.filter((c) => c.enabled !== false && c.words.length).map((c) => ({ words: c.words.map((w) => ({ w: w.w, start: +(c.start + w.start).toFixed(3), end: +(c.start + w.end).toFixed(3) })) }));
}
