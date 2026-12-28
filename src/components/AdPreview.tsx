import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAssetUrl } from '../assetUrls';
import {
  buildOverlayCanvas,
  drawCoverSource,
  drawPreviewBackdrop,
  ensureOverlayFonts,
  loadOverlayImage,
} from '../overlay';
import type { Project } from '../types';
import { clamp, formatMMSS } from '../utils';
import { IconExpand, IconPause, IconPlay, IconRestart } from './Icons';

const PREVIEW_W = 540;
const PREVIEW_H = 960;

function keptDuration(trimStart: number, trimEnd: number): number {
  return Math.max(0, trimEnd - trimStart);
}

/**
 * Canvas-based live preview. It uses the same overlay renderer as the export,
 * so captions, product card, call to action and the locked AI label match.
 */
export function AdPreview({ project, onExpand }: { project: Project; onExpand?: () => void }) {
  const items = project.timeline;
  const scenes = project.scenes;
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const totalDuration = useMemo(
    () => items.reduce((sum, item) => sum + keptDuration(item.trimStart, item.trimEnd), 0),
    [items],
  );

  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [drawVersion, setDrawVersion] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const progressRef = useRef<HTMLSpanElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const activeIndexRef = useRef(0);
  const playingRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const pendingSeekRef = useRef(false);
  const overlaysRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const mainImgRef = useRef<HTMLImageElement | null>(null);
  const posterImgRef = useRef<HTMLImageElement | null>(null);
  const posterForItemRef = useRef<string | null>(null);
  const drawFrameRef = useRef<(video?: HTMLVideoElement | null) => void>(() => undefined);
  const advanceRef = useRef<() => void>(() => undefined);
  const playErrorRef = useRef<() => void>(() => undefined);

  const safeIndex = items.length === 0 ? 0 : clamp(activeIndex, 0, items.length - 1);
  const activeItem = items.length > 0 ? items[safeIndex] : undefined;
  const activeScene = activeItem
    ? activeItem.sceneId
      ? scenes.find((scene) => scene.id === activeItem.sceneId) ?? null
      : null
    : scenes[0] ?? null;

  const mainPhotoId = project.product.photos[0]?.id;
  const photoUrl = useAssetUrl(project.id, mainPhotoId);
  const clipUrl = useAssetUrl(project.id, activeItem?.assetId);
  const posterUrl = useAssetUrl(project.id, activeItem?.posterId);
  const musicUrl = useAssetUrl(project.id, project.music?.assetId);

  const overlayKey = JSON.stringify({
    id: project.id,
    design: project.design,
    product: [project.product.name, project.product.price, project.product.offer, mainPhotoId ?? null],
    scenes: scenes.map((scene) => [scene.id, scene.text]),
    items: items.map((item) => [item.id, item.sceneId]),
  });

  const cancelRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const drawFrame = useCallback((sourceVideo?: HTMLVideoElement | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);

    const list = itemsRef.current;
    if (list.length === 0) {
      drawPreviewBackdrop(ctx, PREVIEW_W, PREVIEW_H, mainImgRef.current);
      const overlay = overlaysRef.current.get('__empty__');
      if (overlay) ctx.drawImage(overlay, 0, 0, PREVIEW_W, PREVIEW_H);
      return;
    }

    const index = clamp(activeIndexRef.current, 0, list.length - 1);
    const item = list[index];
    let drewBase = false;
    const video = sourceVideo === undefined ? videoRef.current : sourceVideo;
    if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      drawCoverSource(ctx, video, video.videoWidth, video.videoHeight, PREVIEW_W, PREVIEW_H);
      drewBase = true;
    } else if (posterImgRef.current && posterForItemRef.current === item.id) {
      const img = posterImgRef.current;
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        drawCoverSource(ctx, img, img.naturalWidth, img.naturalHeight, PREVIEW_W, PREVIEW_H);
        drewBase = true;
      }
    }
    if (!drewBase) drawPreviewBackdrop(ctx, PREVIEW_W, PREVIEW_H, mainImgRef.current);
    const overlay = overlaysRef.current.get(item.id);
    if (overlay) ctx.drawImage(overlay, 0, 0, PREVIEW_W, PREVIEW_H);
  }, []);
  drawFrameRef.current = drawFrame;

  const updateProgressUI = useCallback(() => {
    const list = itemsRef.current;
    const bar = progressRef.current;
    const timeEl = timeRef.current;
    const total = list.reduce((sum, item) => sum + keptDuration(item.trimStart, item.trimEnd), 0);
    let elapsed = 0;
    if (list.length > 0) {
      const index = clamp(activeIndexRef.current, 0, list.length - 1);
      for (let i = 0; i < index; i += 1) elapsed += keptDuration(list[i].trimStart, list[i].trimEnd);
      const item = list[index];
      const video = videoRef.current;
      if (item && video && Number.isFinite(video.currentTime)) {
        elapsed += clamp(video.currentTime - item.trimStart, 0, keptDuration(item.trimStart, item.trimEnd));
      }
    }
    const ratio = total > 0 ? clamp(elapsed / total, 0, 1) : 0;
    if (bar) bar.style.transform = `scaleX(${ratio})`;
    if (timeEl) timeEl.textContent = `${formatMMSS(elapsed)} / ${formatMMSS(total)}`;
  }, []);

  const pausePlayback = useCallback(() => {
    playingRef.current = false;
    setIsPlaying(false);
    cancelRaf();
    try {
      videoRef.current?.pause();
    } catch {
      // Ignore pause errors if the video element is being replaced.
    }
    try {
      audioRef.current?.pause();
    } catch {
      // Ignore audio cleanup errors.
    }
  }, [cancelRaf]);

  const requestPlay = useCallback((video: HTMLVideoElement) => {
    try {
      const result = video.play();
      if (result && typeof result.catch === 'function') {
        result.catch(() => playErrorRef.current());
      }
    } catch {
      playErrorRef.current();
    }
  }, []);

  const startRaf = useCallback(() => {
    cancelRaf();
    const tick = () => {
      if (!playingRef.current) {
        rafRef.current = null;
        return;
      }
      const list = itemsRef.current;
      const index = clamp(activeIndexRef.current, 0, Math.max(0, list.length - 1));
      const item = list[index];
      const video = videoRef.current;
      if (item) {
        if (video && video.readyState >= 2) {
          drawFrameRef.current?.(video);
          if (!pendingSeekRef.current && (video.ended || video.currentTime >= item.trimEnd - 0.035)) {
            advanceRef.current();
          }
        } else {
          drawFrameRef.current?.(null);
        }
      }
      updateProgressUI();
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [cancelRaf, updateProgressUI]);

  const advanceToNext = useCallback(() => {
    const list = itemsRef.current;
    if (list.length === 0) return;
    const current = clamp(activeIndexRef.current, 0, list.length - 1);
    const next = current + 1;
    if (next < list.length) {
      activeIndexRef.current = next;
      pendingSeekRef.current = true;
      posterImgRef.current = null;
      posterForItemRef.current = null;
      setActiveIndex(next);
      return;
    }
    // Finished the last clip: stop, rewind and keep the first frame ready.
    playingRef.current = false;
    setIsPlaying(false);
    cancelRaf();
    try {
      videoRef.current?.pause();
    } catch {
      // Ignore.
    }
    try {
      audioRef.current?.pause();
      if (audioRef.current) audioRef.current.currentTime = 0;
    } catch {
      // Ignore.
    }
    activeIndexRef.current = 0;
    pendingSeekRef.current = true;
    posterImgRef.current = null;
    posterForItemRef.current = null;
    setActiveIndex(0);
    const total = list.reduce((sum, item) => sum + keptDuration(item.trimStart, item.trimEnd), 0);
    if (progressRef.current) progressRef.current.style.transform = 'scaleX(0)';
    if (timeRef.current) timeRef.current.textContent = `${formatMMSS(0)} / ${formatMMSS(total)}`;
  }, [cancelRaf]);
  advanceRef.current = advanceToNext;

  const handlePlayError = useCallback(() => {
    playingRef.current = false;
    setIsPlaying(false);
    cancelRaf();
    try {
      videoRef.current?.pause();
      audioRef.current?.pause();
    } catch {
      // Ignore.
    }
    setPreviewError('The browser blocked playback. Tap play again to start the preview.');
  }, [cancelRaf]);
  playErrorRef.current = handlePlayError;

  // Build all overlays with the same renderer that the export uses.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await ensureOverlayFonts();
      const photoImg = await loadOverlayImage(photoUrl);
      if (cancelled) return;
      mainImgRef.current = photoImg;
      const map = new Map<string, HTMLCanvasElement>();
      if (items.length > 0) {
        for (const item of items) {
          const scene = item.sceneId ? scenes.find((s) => s.id === item.sceneId) ?? null : null;
          map.set(item.id, buildOverlayCanvas(project, scene, photoImg));
        }
      } else {
        map.set('__empty__', buildOverlayCanvas(project, scenes[0] ?? null, photoImg));
      }
      overlaysRef.current = map;
      setDrawVersion((value) => value + 1);
    })();
    return () => {
      cancelled = true;
    };
    // overlayKey contains every input that changes the overlay pixels.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlayKey, photoUrl]);

  // Load the poster for the clip on screen (fast first frame while video buffers).
  useEffect(() => {
    let cancelled = false;
    posterImgRef.current = null;
    posterForItemRef.current = activeItem?.id ?? null;
    if (!posterUrl || !activeItem) {
      setDrawVersion((value) => value + 1);
      return;
    }
    loadOverlayImage(posterUrl).then((img) => {
      if (cancelled) return;
      posterImgRef.current = img;
      posterForItemRef.current = activeItem.id;
      setDrawVersion((value) => value + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [posterUrl, activeItem?.id]);

  // Keep the active index valid when clips are removed.
  useEffect(() => {
    const max = Math.max(0, items.length - 1);
    if (activeIndexRef.current > max) {
      activeIndexRef.current = max;
      setActiveIndex(max);
    }
    if (items.length === 0) {
      pausePlayback();
    }
  }, [items.length, pausePlayback]);

  // Redraw after overlays/posters change or the clip index changes.
  useEffect(() => {
    drawFrameRef.current?.();
    updateProgressUI();
  }, [drawVersion, safeIndex, activeItem?.id, updateProgressUI]);

  // Seek the paused video when trim points change, so the frame matches the edit.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeItem) return;
    if (!playingRef.current && video.readyState >= 1) {
      try {
        video.currentTime = activeItem.trimStart;
      } catch {
        // The metadata handler will seek when it is ready.
      }
    }
  }, [activeItem?.id, activeItem?.trimStart, activeItem?.trimEnd]);

  // Keep preview music volume in sync with the slider.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !project.music) return;
    const target = clamp(project.music.volume, 0, 1);
    audio.volume = target;
    if (playingRef.current && target > 0 && audio.paused && musicUrl) {
      try {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          const list = itemsRef.current;
          const index = clamp(activeIndexRef.current, 0, Math.max(0, list.length - 1));
          let elapsed = 0;
          for (let i = 0; i < index; i += 1) elapsed += keptDuration(list[i].trimStart, list[i].trimEnd);
          const video = videoRef.current;
          if (list[index] && video) {
            elapsed += clamp(video.currentTime - list[index].trimStart, 0, keptDuration(list[index].trimStart, list[index].trimEnd));
          }
          audio.currentTime = elapsed % audio.duration;
        }
      } catch {
        // Start the track from zero if seeking is not available yet.
      }
      audio.play().catch(() => undefined);
    }
  }, [project.music?.volume, project.music?.assetId, musicUrl]);

  // Stop everything when the component unmounts.
  useEffect(() => {
    return () => {
      playingRef.current = false;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      try {
        videoRef.current?.pause();
        audioRef.current?.pause();
      } catch {
        // Ignore.
      }
    };
  }, []);

  const startMusic = () => {
    const audio = audioRef.current;
    if (!audio || !project.music || !musicUrl) return;
    const target = clamp(project.music.volume, 0, 1);
    audio.volume = target;
    if (target <= 0) {
      audio.pause();
      return;
    }
    try {
      const list = itemsRef.current;
      const index = clamp(activeIndexRef.current, 0, Math.max(0, list.length - 1));
      let elapsed = 0;
      for (let i = 0; i < index; i += 1) elapsed += keptDuration(list[i].trimStart, list[i].trimEnd);
      const video = videoRef.current;
      if (list[index] && video && Number.isFinite(video.currentTime)) {
        elapsed += clamp(video.currentTime - list[index].trimStart, 0, keptDuration(list[index].trimStart, list[index].trimEnd));
      }
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        try {
          audio.currentTime = elapsed % audio.duration;
        } catch {
          audio.currentTime = 0;
        }
      }
      audio.play().catch(() => undefined);
    } catch {
      // Preview can continue without music.
    }
  };

  const togglePlay = () => {
    if (items.length === 0) return;
    setPreviewError(null);
    if (playingRef.current) {
      pausePlayback();
      updateProgressUI();
      return;
    }
    const list = itemsRef.current;
    const index = clamp(activeIndexRef.current, 0, list.length - 1);
    const item = list[index];
    if (!item) return;
    const video = videoRef.current;

    playingRef.current = true;
    setIsPlaying(true);
    startMusic();

    if (video) {
      if (pendingSeekRef.current) {
        // onSeeked will call play().
      } else if (video.ended || video.currentTime >= item.trimEnd - 0.03 || video.currentTime < item.trimStart - 0.05) {
        pendingSeekRef.current = true;
        try {
          video.currentTime = item.trimStart;
        } catch {
          pendingSeekRef.current = false;
          requestPlay(video);
        }
      } else {
        requestPlay(video);
      }
    }
    // If the video element is still mounting, onLoadedMetadata/onCanPlay will play it.
    startRaf();
  };

  const restart = () => {
    if (items.length === 0) return;
    setPreviewError(null);
    playingRef.current = false;
    setIsPlaying(false);
    cancelRaf();
    const first = itemsRef.current[0];
    activeIndexRef.current = 0;
    pendingSeekRef.current = true;
    posterImgRef.current = null;
    posterForItemRef.current = null;
    setActiveIndex(0);
    const video = videoRef.current;
    if (video && first) {
      video.pause();
      try {
        video.currentTime = first.trimStart;
      } catch {
        pendingSeekRef.current = false;
      }
    }
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      try {
        audio.currentTime = 0;
      } catch {
        // Ignore.
      }
    }
    const total = itemsRef.current.reduce((sum, item) => sum + keptDuration(item.trimStart, item.trimEnd), 0);
    if (progressRef.current) progressRef.current.style.transform = 'scaleX(0)';
    if (timeRef.current) timeRef.current.textContent = `${formatMMSS(0)} / ${formatMMSS(total)}`;
    setDrawVersion((value) => value + 1);
  };

  const onLoadedMetadata = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    if (!activeItem) return;
    if (activeItem.trimStart <= 0.01) {
      pendingSeekRef.current = false;
      try {
        video.currentTime = 0;
      } catch {
        // Ignore.
      }
      if (playingRef.current) {
        requestPlay(video);
        startRaf();
      }
      drawFrameRef.current?.(video.readyState >= 2 ? video : null);
    } else {
      pendingSeekRef.current = true;
      try {
        video.currentTime = activeItem.trimStart;
      } catch {
        pendingSeekRef.current = false;
        if (playingRef.current) {
          requestPlay(video);
          startRaf();
        }
      }
    }
  };

  const onSeeked = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    pendingSeekRef.current = false;
    drawFrameRef.current?.(video.readyState >= 2 ? video : null);
    updateProgressUI();
    if (playingRef.current) {
      requestPlay(video);
      startRaf();
    }
  };

  const onCanPlay = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    if (playingRef.current && !pendingSeekRef.current) {
      requestPlay(video);
      startRaf();
    }
    if (!playingRef.current) drawFrameRef.current?.(video);
  };

  const onTimeUpdate = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    if (!playingRef.current) {
      drawFrameRef.current?.(event.currentTarget);
      updateProgressUI();
    }
  };

  const onEnded = () => {
    if (playingRef.current && !pendingSeekRef.current) {
      advanceRef.current();
    }
  };

  const onVideoError = () => {
    setPreviewError('This clip could not be previewed in the browser. It may still export. Try MP4 H.264 clips from Google Flow.');
    if (playingRef.current) pausePlayback();
  };

  return (
    <div className="ad-preview">
      <div className="phone-shell">
        <div className="preview-stage">
          <canvas ref={canvasRef} width={PREVIEW_W} height={PREVIEW_H} aria-label="Live preview of your TikTok ad" />
          {items.length === 0 ? <span className="preview-badge">Overlay preview</span> : null}
          {items.length > 0 && !isPlaying ? (
            <button type="button" className="preview-big-play" onClick={togglePlay} aria-label="Play ad preview">
              <IconPlay size={30} />
            </button>
          ) : null}
          {activeItem && clipUrl ? (
            <video
              key={`${activeItem.id}:${clipUrl}`}
              ref={videoRef}
              className="preview-video-hidden"
              src={clipUrl}
              playsInline
              preload="auto"
              onLoadedMetadata={onLoadedMetadata}
              onSeeked={onSeeked}
              onCanPlay={onCanPlay}
              onTimeUpdate={onTimeUpdate}
              onEnded={onEnded}
              onError={onVideoError}
            />
          ) : null}
          {musicUrl ? <audio ref={audioRef} src={musicUrl} loop preload="auto" className="preview-audio-hidden" /> : null}
        </div>
      </div>

      <div className="preview-controls">
        <button
          type="button"
          className="btn btn-primary btn-icon preview-toggle"
          onClick={togglePlay}
          disabled={items.length === 0}
          aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
          title={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? <IconPause size={20} /> : <IconPlay size={20} />}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-icon"
          onClick={restart}
          disabled={items.length === 0}
          aria-label="Restart preview"
          title="Restart"
        >
          <IconRestart size={19} />
        </button>
        <div className="preview-meter">
          <span ref={timeRef} className="preview-time">
            {`${formatMMSS(0)} / ${formatMMSS(totalDuration)}`}
          </span>
          <div className="preview-progress" aria-hidden="true">
            <span ref={progressRef} />
          </div>
        </div>
        {onExpand ? (
          <button type="button" className="btn btn-secondary btn-icon" onClick={onExpand} aria-label="Open large preview" title="Large preview">
            <IconExpand size={19} />
          </button>
        ) : null}
      </div>

      {previewError ? (
        <p className="preview-error" role="alert">
          {previewError}
        </p>
      ) : null}
      {items.length > 0 ? (
        <p className="preview-caption-note muted small">
          Clip {safeIndex + 1} of {items.length} · {activeScene?.text ? `“${activeScene.text}”` : 'No caption linked'}
        </p>
      ) : (
        <p className="preview-caption-note muted small">Add a clip to play. The overlay design is shown on a sample backdrop.</p>
      )}
    </div>
  );
}
