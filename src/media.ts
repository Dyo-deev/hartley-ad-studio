import { putMedia } from './db';
import { setAssetURLFromBlob } from './assetUrls';

export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export function looksLikeImage(file: File): boolean {
  return file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif|bmp|avif)$/i.test(file.name);
}

export function looksLikeVideo(file: File): boolean {
  return file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name);
}

export function looksLikeAudio(file: File): boolean {
  return file.type.startsWith('audio/') || /\.(mp3|m4a|wav|aac|ogg|oga|flac)$/i.test(file.name);
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), type, quality);
    } catch {
      resolve(null);
    }
  });
}

export function blobToUint8(blob: Blob): Promise<Uint8Array> {
  return blob.arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

export function loadImageElement(url: string, timeoutMs = 15000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('The image took too long to load.'));
    }, timeoutMs);
    img.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(new Error('This image could not be opened. Use a JPG, PNG or WebP photo.'));
    };
    img.decoding = 'async';
    img.src = url;
  });
}

export async function analyzeImage(blob: Blob): Promise<{ width: number; height: number }> {
  if (!blob.size) throw new Error('This image file is empty.');
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(url);
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('This image could not be opened. Use a JPG, PNG or WebP photo.');
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawVideoCover(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, width: number, height: number): void {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  const scale = Math.max(width / vw, height / vh);
  const sw = width / scale;
  const sh = height / scale;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);
}

export interface VideoAnalysis {
  duration: number;
  width: number;
  height: number;
  posterBlob: Blob | null;
}

/** Read duration, size and a 9:16 poster. Rejects files the browser cannot decode. */
export function analyzeVideo(blob: Blob, displayName = 'This clip'): Promise<VideoAnalysis> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    let settled = false;
    let metaTimer = 0;
    let seekTimer = 0;

    const cleanup = () => {
      window.clearTimeout(metaTimer);
      window.clearTimeout(seekTimer);
      video.onerror = null;
      video.onloadedmetadata = null;
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        // Ignore cleanup errors on older Safari.
      }
      URL.revokeObjectURL(url);
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };

    const finish = (duration: number, width: number, height: number, posterBlob: Blob | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ duration, width, height, posterBlob });
    };

    metaTimer = window.setTimeout(() => {
      fail(`${displayName} took too long to open. Use an MP4 clip exported from Google Flow.`);
    }, 20000);

    video.onerror = () => {
      fail(`${displayName} could not be opened in this browser. Use an MP4 (H.264) clip from Google Flow.`);
    };

    video.onloadedmetadata = () => {
      window.clearTimeout(metaTimer);
      const duration = video.duration;
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!Number.isFinite(duration) || duration <= 0.15) {
        fail(`${displayName} has no usable duration. Re-export it from Google Flow and try again.`);
        return;
      }
      if (!width || !height) {
        fail(`${displayName} has no readable video picture. Re-export it from Google Flow and try again.`);
        return;
      }

      const capture = async () => {
        if (settled) return;
        let posterBlob: Blob | null = null;
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 270;
          canvas.height = 480;
          const ctx = canvas.getContext('2d');
          if (ctx && video.readyState >= 2) {
            drawVideoCover(ctx, video, canvas.width, canvas.height);
            posterBlob = await canvasToBlob(canvas, 'image/jpeg', 0.82);
          }
        } catch {
          posterBlob = null;
        }
        finish(duration, width, height, posterBlob);
      };

      const onSeeked = () => {
        video.removeEventListener('seeked', onSeeked);
        window.clearTimeout(seekTimer);
        void capture();
      };
      video.addEventListener('seeked', onSeeked);
      try {
        video.currentTime = Math.min(0.2, Math.max(0.05, duration * 0.08));
      } catch {
        void capture();
        return;
      }
      // Some browsers do not fire seeked for a paused local video. Capture anyway.
      seekTimer = window.setTimeout(() => {
        video.removeEventListener('seeked', onSeeked);
        void capture();
      }, 2600);
    };

    video.src = url;
    try {
      video.load();
    } catch {
      fail(`${displayName} could not be opened. Use an MP4 clip exported from Google Flow.`);
    }
  });
}

function audioDurationFromElement(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      audio.removeAttribute('src');
      reject(new Error('Audio metadata timed out.'));
    }, 10000);
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute('src');
      fn();
    };
    audio.onloadedmetadata = () =>
      done(() => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) resolve(audio.duration);
        else reject(new Error('No duration.'));
      });
    audio.onerror = () => done(() => reject(new Error('Audio could not be opened.')));
    audio.src = url;
  });
}

/** Accept an uploaded music file and return its duration in seconds. */
export async function analyzeAudio(blob: Blob): Promise<{ duration: number }> {
  if (!blob.size) throw new Error('This audio file is empty.');
  const url = URL.createObjectURL(blob);
  try {
    const duration = await audioDurationFromElement(url);
    return { duration };
  } catch {
    // Fallback for browsers with limited <audio> metadata support.
    try {
      const Ctx: typeof AudioContext | undefined =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) throw new Error('No audio support.');
      const ctx = new Ctx();
      try {
        const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
        if (!Number.isFinite(buffer.duration) || buffer.duration <= 0) throw new Error('No audio duration.');
        return { duration: buffer.duration };
      } finally {
        void ctx.close();
      }
    } catch {
      throw new Error('This audio file could not be opened. Use an MP3, M4A or WAV file.');
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Store a blob in IndexedDB and create its cached object URL. */
export async function storeAssetBlob(
  projectId: string,
  assetId: string,
  blob: Blob,
  name: string,
  mime?: string,
): Promise<string> {
  await putMedia(projectId, assetId, blob, name, mime);
  return setAssetURLFromBlob(projectId, assetId, blob);
}
