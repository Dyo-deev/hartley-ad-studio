import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mediaUrl } from '../api';
import { CAPTION_SIZE, EM, TEXT_SIZES, scriptOf, spaced, titleLines } from '../../../studio/lib/words.mjs';
import { Icon, fmtTime } from '../ui';
import type { AudioClip, Timeline } from '../types';
import { captionAt } from './timeline-lib';

export interface PreviewApi { time: number; playing: boolean; play: () => void; pause: () => void; seek: (t: number) => void; toggle: () => void }

/**
 * Preview in the browser: plays the scene clips with their voice, effects and music on one shared clock and shows
 * captions and text. Transitions, colours and the final sound mix are only in the exported file.
 */
export function usePreview(projectId: string, tl: Timeline, onFrame?: (t: number) => void) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stillRef = useRef<HTMLImageElement>(null);
  const tlRef = useRef(tl);
  tlRef.current = tl;
  const audios = useRef(new Map<string, HTMLAudioElement>());
  const state = useRef({ t: 0, playing: false, startWall: 0, startT: 0, raf: 0, src: '' });
  const [ui, setUi] = useState({ time: 0, playing: false });
  const lastUi = useRef(0);
  const frameCb = useRef(onFrame);
  frameCb.current = onFrame;

  const audioClips = useCallback((): { clip: AudioClip; vol: number }[] => {
    const cur = tlRef.current; const S = cur.settings;
    const out: { clip: AudioClip; vol: number }[] = [];
    for (const c of cur.tracks.voice) if (!c.muted) out.push({ clip: c, vol: (c.volume ?? 1) * S.voiceVolume });
    if (S.sfx) for (const c of cur.tracks.sfx) if (!c.muted) out.push({ clip: c, vol: (c.volume ?? 1) * S.sfxVolume });
    if (S.music) for (const c of cur.tracks.music) if (!c.muted) out.push({ clip: c, vol: (c.volume ?? 1) * S.musicVolume });
    return out;
  }, []);

  const apply = useCallback((t: number, playing: boolean) => {
    const cur = tlRef.current;
    let vc = cur.tracks.video[0];
    for (const c of cur.tracks.video) if (t >= c.start && t < c.start + c.duration) vc = c;
    const video = videoRef.current; const still = stillRef.current;
    if (vc && video && still) {
      const url = vc.src ? mediaUrl(projectId, vc.src) : '';
      if (url) {
        if (state.current.src !== url) { state.current.src = url; video.src = url; video.load(); }
        const want = vc.trimIn + Math.max(0, t - vc.start) * vc.speed;
        const maxT = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.05) : want;
        if (Math.abs(video.currentTime - Math.min(want, maxT)) > (playing ? 0.35 : 0.04)) video.currentTime = Math.min(want, maxT);
        video.playbackRate = Math.min(4, Math.max(0.25, vc.speed));
        video.style.display = ''; still.style.display = 'none';
        if (playing && video.paused) void video.play().catch(() => {});
        if (!playing && !video.paused) video.pause();
      } else if (vc.still) {
        video.pause(); video.style.display = 'none'; still.style.display = '';
        const su = mediaUrl(projectId, vc.still);
        if (still.getAttribute('src') !== su) still.setAttribute('src', su);
        state.current.src = '';
      }
    }
    for (const { clip, vol } of audioClips()) {
      let el = audios.current.get(clip.id);
      if (!el) { el = new Audio(mediaUrl(projectId, clip.src)); el.preload = 'auto'; audios.current.set(clip.id, el); }
      const active = playing && t >= clip.start && t < clip.start + clip.duration;
      el.volume = Math.min(1, Math.max(0, vol));
      const want = (clip.trimIn || 0) + (t - clip.start);
      if (active) {
        if (el.paused) { el.currentTime = Math.max(0, want); void el.play().catch(() => {}); }
        else if (Math.abs(el.currentTime - want) > 0.4) el.currentTime = Math.max(0, want);
      } else if (!el.paused) el.pause();
    }
  }, [projectId, audioClips]);

  const publish = useCallback((t: number, force = false) => {
    frameCb.current?.(t);
    const now = performance.now();
    if (force || now - lastUi.current > 120) { lastUi.current = now; setUi({ time: t, playing: state.current.playing }); }
  }, []);

  const tick = useCallback(() => {
    const s = state.current;
    if (!s.playing) return;
    const total = tlRef.current.duration;
    const t = s.startT + (performance.now() - s.startWall) / 1000;
    if (t >= total) { s.playing = false; s.t = 0; apply(0, false); publish(0, true); return; }
    s.t = t;
    apply(t, true);
    publish(t);
    s.raf = requestAnimationFrame(tick);
  }, [apply, publish]);

  const pause = useCallback(() => {
    const s = state.current;
    s.playing = false; cancelAnimationFrame(s.raf);
    apply(s.t, false); publish(s.t, true);
  }, [apply, publish]);
  const play = useCallback(() => {
    const s = state.current;
    if (s.playing) return;
    if (s.t >= tlRef.current.duration - 0.05) s.t = 0;
    // prime every audio element inside the user gesture so mobile browsers allow later playback
    for (const { clip } of audioClips()) {
      if (!audios.current.has(clip.id)) { const el = new Audio(mediaUrl(projectId, clip.src)); el.preload = 'auto'; audios.current.set(clip.id, el); }
      const el = audios.current.get(clip.id)!;
      el.muted = true; void el.play().then(() => { el.pause(); el.muted = false; }).catch(() => { el.muted = false; });
    }
    s.playing = true; s.startWall = performance.now(); s.startT = s.t;
    publish(s.t, true);
    s.raf = requestAnimationFrame(tick);
  }, [audioClips, projectId, publish, tick]);
  const seek = useCallback((t: number) => {
    const s = state.current;
    s.t = Math.max(0, Math.min(tlRef.current.duration, t));
    s.startWall = performance.now(); s.startT = s.t;
    for (const el of audios.current.values()) el.pause();
    apply(s.t, s.playing); publish(s.t, true);
  }, [apply, publish]);
  const toggle = useCallback(() => { if (state.current.playing) pause(); else play(); }, [pause, play]);

  useEffect(() => { apply(state.current.t, false); }, [apply, tl]);
  useEffect(() => () => { cancelAnimationFrame(state.current.raf); state.current.playing = false; for (const el of audios.current.values()) { el.pause(); el.src = ''; } audios.current.clear(); }, []);
  const api: PreviewApi = { time: ui.time, playing: ui.playing, play, pause, seek, toggle };
  return { videoRef, stillRef, api };
}

/** A size of the export (in a picture 1080 wide) as a part of the preview's width: `size` for the letters of a font, or plain pixels. */
const cq = (px: number) => `${(px / 10.8).toFixed(3)}cqw`;
const letters = (size: number, script: 'latin' | 'ja' | 'zh') => cq(size * EM[script]);

/** Captions and titles as the export burns them in: the same fonts, sizes, line breaks and places (studio/lib/captions.mjs). */
function Overlay({ tl, time, language }: { tl: Timeline; time: number; language: string }) {
  const cap = captionAt(tl, time);
  const S = tl.settings;
  const script = useMemo(() => scriptOf(tl.tracks.captions.filter((c) => c.enabled && c.words.length).map((c) => c.words.map((w) => w.w).join('')).join(''), language), [tl.tracks.captions, language]);
  return (
    <div className="pv-over" aria-hidden="true">
      {cap && <p className={`pv-cap ${S.captionPosition || 'low'} f-${script}`} style={{ fontSize: letters(CAPTION_SIZE, script) }}>{cap.words.map((w, i) => <span key={i} style={(S.captionStyle === 'word-pop' ? i === cap.active : S.captionStyle === 'karaoke' && i <= cap.active) ? { color: S.captionAccent } : undefined}>{w}{spaced(w, cap.words[i + 1] || '') ? ' ' : ''}</span>)}</p>}
      {tl.tracks.text.filter((t) => time >= t.start && time < t.start + t.duration).map((t) => {
        const size = Math.round(CAPTION_SIZE * (TEXT_SIZES[t.size] || 1)); const own = scriptOf(t.text, language);
        return <p key={t.id} className={`pv-text ${t.look} f-${own}`} style={{ top: `${Math.min(0.92, Math.max(0.06, t.y)) * 100}%`, color: t.color, fontSize: letters(size, own), WebkitTextStroke: t.look === 'outline' ? `${cq(2 * Math.round(size * 0.08))} #101010` : undefined }}><span>{titleLines(t.text, t.size, language).join('\n')}</span></p>;
      })}
    </div>
  );
}

export function PreviewPlayer({ videoRef, stillRef, api, tl, language = '' }: { videoRef: React.RefObject<HTMLVideoElement | null>; stillRef: React.RefObject<HTMLImageElement | null>; api: PreviewApi; tl: Timeline; language?: string }) {
  const duration = tl.duration;
  return (
    <div className="pv">
      <div className="pv-frame">
        <video ref={videoRef} muted playsInline preload="auto" />
        <img ref={stillRef} alt="" style={{ display: 'none' }} />
        <Overlay tl={tl} time={api.time} language={language} />
      </div>
      <div className="pv-bar">
        <button className="btn primary" onClick={api.toggle} aria-label={api.playing ? 'Pause' : 'Play'}><Icon name={api.playing ? 'pause' : 'play'} /></button>
        <input type="range" min={0} max={Math.max(0.1, duration)} step={0.05} value={Math.min(api.time, duration)} onChange={(e) => api.seek(Number(e.target.value))} aria-label="Position" />
        <span className="pv-time">{fmtTime(api.time)} / {fmtTime(duration)}</span>
      </div>
    </div>
  );
}
