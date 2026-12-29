import { useEffect, useState } from 'react';
import type { Timeline } from '../types';

/** Same arithmetic as studio/lib/timeline.mjs relayout(), so edits redraw instantly before saving. */
export function relayout(tl: Timeline): Timeline {
  let t = 0;
  const v = tl.tracks.video;
  v.forEach((c, i) => {
    const d = Math.max(0.2, c.duration);
    const tr = i > 0 && c.transitionIn && c.transitionIn.type !== 'none' ? Math.min(c.transitionIn.duration, d * 0.45, v[i - 1].duration * 0.45) : 0;
    c.start = Math.max(0, t - tr);
    c.effectiveTransition = tr;
    t = c.start + d;
  });
  tl.duration = t;
  const clipOf = (sceneId?: string) => v.find((c) => c.sceneId === sceneId);
  for (const tr of ['voice', 'sfx'] as const) for (const c of tl.tracks[tr]) { const vc = clipOf(c.sceneId); if (vc) c.start = vc.start + (c.offset || 0); }
  for (const c of tl.tracks.captions) { const vc = clipOf(c.sceneId); if (vc) c.start = vc.start + (c.offset || 0); }
  for (const c of tl.tracks.music) c.duration = t;
  for (const c of tl.tracks.text) { const vc = c.sceneId ? clipOf(c.sceneId) : undefined; c.start = vc ? vc.start + (c.offset || 0) : Math.min(c.offset || 0, Math.max(0, t - 0.3)); }
  return tl;
}
export const cloneTl = (tl: Timeline): Timeline => { const c = JSON.parse(JSON.stringify(tl)) as Timeline; c.tracks.text ||= []; return c; };

type Word = { w: string; start: number; end: number };
/** Same rule as the caption maker: up to 4 words or 22 characters at a time, never across the end of a sentence. */
export function chunkWords(words: Word[], max = 4, chars = 22): Word[][] {
  const out: Word[][] = []; let cur: Word[] = [];
  const len = () => cur.reduce((n, w) => n + w.w.length + 1, 0);
  for (const w of words) {
    if (cur.length && (cur.length >= max || len() + w.w.length > chars)) { out.push(cur); cur = []; }
    cur.push(w);
    if (/[.!?…]$/.test(w.w)) { out.push(cur); cur = []; }
  }
  if (cur.length) out.push(cur);
  return out;
}

/** The caption on screen at time t: its words and which one is being said. */
export function captionAt(tl: Timeline, t: number): { words: string[]; active: number } | null {
  if (!tl.settings.captions) return null;
  for (const c of tl.tracks.captions) {
    if (!c.enabled || !c.words.length) continue;
    const local = t - c.start;
    if (local < c.words[0].start - 0.05 || local > c.words[c.words.length - 1].end + 0.2) continue;
    for (const chunk of chunkWords(c.words)) {
      if (local < chunk[0].start || local >= Math.max(chunk[chunk.length - 1].end, chunk[0].start + 0.2)) continue;
      let active = 0; chunk.forEach((w, i) => { if (local >= w.start) active = i; });
      return { words: chunk.map((w) => w.w), active };
    }
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ waveforms
const PEAKS_PER_SEC = 50;
const cache = new Map<string, Promise<Float32Array>>();
export function loadPeaks(url: string): Promise<Float32Array> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); }).then(async (buf) => {
      const ctx = new OfflineAudioContext(1, 44100, 44100);
      const audio = await ctx.decodeAudioData(buf);
      const n = Math.ceil(audio.duration * PEAKS_PER_SEC);
      const out = new Float32Array(n);
      const per = Math.max(1, Math.floor(audio.sampleRate / PEAKS_PER_SEC));
      for (let ch = 0; ch < audio.numberOfChannels; ch++) {
        const d = audio.getChannelData(ch);
        for (let i = 0; i < n; i++) { let m = 0; const s = i * per; const e = Math.min(d.length, s + per); for (let j = s; j < e; j += 4) { const a = Math.abs(d[j]); if (a > m) m = a; } if (m > out[i]) out[i] = m; }
      }
      return out;
    });
    cache.set(url, p);
    p.catch(() => cache.delete(url));
  }
  return p;
}
export function usePeaks(url: string | null): Float32Array | null {
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  useEffect(() => {
    setPeaks(null);
    if (!url) return undefined;
    let live = true;
    void loadPeaks(url).then((p) => { if (live) setPeaks(p); }).catch(() => {});
    return () => { live = false; };
  }, [url]);
  return peaks;
}
export { PEAKS_PER_SEC };

