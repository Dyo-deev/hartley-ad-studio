import { FFmpeg } from '@ffmpeg/ffmpeg';
import { getAssetURL } from './assetUrls';
import { MAX_SCENE_WORDS, OUTPUT_FPS, OUTPUT_HEIGHT, OUTPUT_WIDTH } from './constants';
import { getMediaBlob } from './db';
import { buildOverlayBlob, ensureOverlayFonts, loadOverlayImage } from './overlay';
import type { AssetRef, MusicState, Project, TimelineItem } from './types';
import { clamp, computeExportSignature, publicUrl, roundTo, slugify } from './utils';

const X264_PRESET = 'veryfast';
const X264_CRF = '21';

export class ExportError extends Error {
  technical?: string;
  constructor(message: string, technical?: string) {
    super(message);
    this.name = 'ExportError';
    this.technical = technical;
  }
}

export class ExportCancelledError extends Error {
  constructor() {
    super('Export cancelled.');
    this.name = 'ExportCancelledError';
  }
}

export interface ExportProgress {
  percent: number;
  message: string;
}

export interface ExportResult {
  blob: Blob;
  filename: string;
  bytes: number;
  duration: number;
  signature: string;
}

interface ExportOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ExportProgress) => void;
}

function report(onProgress: ExportOptions['onProgress'], percent: number, message: string): void {
  onProgress?.({ percent: clamp(Math.round(percent), 0, 100), message });
}

function videoExtension(name: string, mime: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.mov')) return 'mov';
  if (lower.endsWith('.webm')) return 'webm';
  if (lower.endsWith('.mkv')) return 'mkv';
  if (lower.endsWith('.m4v')) return 'm4v';
  if (lower.endsWith('.mp4')) return 'mp4';
  if (/quicktime/.test(mime)) return 'mov';
  if (/webm/.test(mime)) return 'webm';
  return 'mp4';
}

function audioExtension(name: string, mime: string): string {
  const lower = name.toLowerCase();
  for (const ext of ['mp3', 'm4a', 'wav', 'aac', 'ogg', 'oga', 'flac']) {
    if (lower.endsWith(`.${ext}`)) return ext === 'oga' ? 'ogg' : ext;
  }
  if (/mpeg/.test(mime)) return 'mp3';
  if (/mp4|x-m4a/.test(mime)) return 'm4a';
  if (/wav/.test(mime)) return 'wav';
  if (/aac/.test(mime)) return 'aac';
  if (/ogg/.test(mime)) return 'ogg';
  if (/flac/.test(mime)) return 'flac';
  return 'mp3';
}

function segmentArgs(
  inName: string,
  overlayName: string,
  segName: string,
  start: number,
  end: number,
  duration: number,
  hasAudio: boolean,
): string[] {
  const S = start.toFixed(3);
  const E = end.toFixed(3);
  const D = duration.toFixed(3);
  const W = OUTPUT_WIDTH;
  const H = OUTPUT_HEIGHT;
  const FPS = OUTPUT_FPS;

  const videoChain =
    `[0:v]trim=start=${S}:end=${E},setpts=PTS-STARTPTS,` +
    `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=bicubic,crop=${W}:${H},setsar=1,fps=${FPS},format=yuv420p[v0];` +
    `[v0][1:v]overlay=0:0,format=yuv420p[vout]`;

  const args = ['-i', inName, '-loop', '1', '-framerate', String(FPS), '-i', overlayName];

  if (hasAudio) {
    const audioChain =
      `[0:a]atrim=start=${S}:end=${E},asetpts=PTS-STARTPTS,aresample=48000,` +
      `aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${D}[aout]`;
    args.push(
      '-filter_complex',
      `${videoChain};${audioChain}`,
      '-map',
      '[vout]',
      '-map',
      '[aout]',
    );
  } else {
    args.push(
      '-f',
      'lavfi',
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=48000',
      '-filter_complex',
      `${videoChain};[2:a]atrim=duration=${D},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[aout]`,
      '-map',
      '[vout]',
      '-map',
      '[aout]',
    );
  }

  args.push(
    '-t',
    D,
    '-r',
    String(FPS),
    '-c:v',
    'libx264',
    '-preset',
    X264_PRESET,
    '-crf',
    X264_CRF,
    '-profile:v',
    'high',
    '-level',
    '4.1',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    segName,
  );
  return args;
}

function technicalTail(logTail: string[], error?: unknown): string {
  const parts: string[] = [];
  if (error) parts.push(String((error as { message?: string })?.message || error));
  const logs = logTail.slice(-12).join('\n');
  if (logs) parts.push(logs);
  return parts.join('\n').slice(0, 2600);
}

function humanizeFFmpegFailure(logTail: string[], error?: unknown): string {
  const hay = `${String((error as { message?: string })?.message || error || '')}\n${logTail.slice(-40).join('\n')}`;
  if (/memory|allocat|out of bounds|OOM|RangeError|Cannot enlarge/i.test(hay)) {
    return 'This device ran out of memory. Try fewer clips or shorter trims, close other tabs, then export again.';
  }
  if (/moov atom not found|Invalid data found|could not find codec|Decoder .* not found|Error while decoding|Invalid NAL unit|Packet mismatch/i.test(hay)) {
    return 'A clip could not be decoded. Re-export it as an MP4 from Google Flow, then upload it again.';
  }
  if (/matches no streams|does not contain any stream|Stream map .* matches no streams/i.test(hay)) {
    return 'A clip has no usable video or audio stream. Re-export it from Google Flow, then upload it again.';
  }
  if (/Unknown encoder|Encoder not found/i.test(hay)) {
    return 'The video engine is missing its H.264 encoder. Reload the page, then try again.';
  }
  return 'The export did not finish. Try again with fewer clips or shorter trims.';
}

interface PreparedClip {
  item: TimelineItem;
  blob: Blob;
  overlayBlob: Blob;
  duration: number;
}

/**
 * Load the ffmpeg.wasm worker without letting a stalled network request hang
 * forever. Cancelling rejects immediately, and a slow load gives a clear error
 * so the user can retry. The worker is terminated on timeout to free resources.
 */
async function loadEngine(ffmpeg: FFmpeg, signal: AbortSignal | undefined, logTail: () => string): Promise<void> {
  const timeoutMs = 60000;
  let timer = 0;
  let onAbort: (() => void) | null = null;
  const loadPromise = ffmpeg.load({
    coreURL: publicUrl('ffmpeg/ffmpeg-core.js'),
    wasmURL: publicUrl('ffmpeg/ffmpeg-core.wasm'),
    classWorkerURL: publicUrl('ffmpeg/worker/worker.js'),
  });
  try {
    await Promise.race([
      loadPromise,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => {
          try {
            ffmpeg.terminate();
          } catch {
            // The worker may already be gone.
          }
          reject(
            new ExportError(
              'The video engine took too long to start. Check your connection, then tap Export again.',
              logTail(),
            ),
          );
        }, timeoutMs);
        onAbort = () => reject(new ExportCancelledError());
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

async function runFFmpeg(
  project: Project,
  clips: PreparedClip[],
  music: MusicState | null,
  musicBlob: Blob | null,
  options: ExportOptions,
): Promise<Blob> {
  const { signal, onProgress } = options;
  const ffmpeg = new FFmpeg();
  let logTail: string[] = [];
  let activeProgress: ((value: number) => void) | null = null;

  ffmpeg.on('log', (event: { message: string }) => {
    logTail.push(event.message);
    if (logTail.length > 220) logTail = logTail.slice(-160);
  });
  ffmpeg.on('progress', (event: { progress: number }) => {
    if (activeProgress && Number.isFinite(event.progress)) {
      activeProgress(clamp(event.progress, 0, 1));
    }
  });

  const abortListener = () => {
    try {
      ffmpeg.terminate();
    } catch {
      // The worker may already be gone.
    }
  };
  if (signal?.aborted) throw new ExportCancelledError();
  signal?.addEventListener('abort', abortListener, { once: true });

  const failIfAborted = () => {
    if (signal?.aborted) throw new ExportCancelledError();
  };

  try {
    report(onProgress, 4, 'Loading the video engine (about 31 MB, once per visit)…');
    try {
      await loadEngine(ffmpeg, signal, () => logTail.slice(-12).join('\n'));
    } catch (error) {
      failIfAborted();
      if (error instanceof ExportError) throw error;
      throw new ExportError(
        'The video engine could not start. Check your connection, reload the page, then try again.',
        technicalTail(logTail, error),
      );
    }
    failIfAborted();

    const totalDuration = clips.reduce((sum, clip) => sum + clip.duration, 0);
    const n = clips.length;
    const SEG_START = 7;
    const SEG_END = 78;
    const JOIN_END = 90;
    const MUX_END = 96;

    let doneDuration = 0;
    const segmentNames: string[] = [];

    for (let i = 0; i < n; i += 1) {
      failIfAborted();
      const clip = clips[i];
      const item = clip.item;
      const duration = clip.duration;
      const inExt = videoExtension(item.name, item.mime);
      const inName = `in_${i}.${inExt}`;
      const ovName = `ov_${i}.png`;
      const segName = `seg_${i}.mp4`;
      const shortName = item.name.length > 28 ? `${item.name.slice(0, 25)}…` : item.name;

      report(
        onProgress,
        SEG_START + ((SEG_END - SEG_START) * doneDuration) / totalDuration,
        `Encoding clip ${i + 1} of ${n}: ${shortName}`,
      );

      const clipBytes = new Uint8Array(await clip.blob.arrayBuffer());
      const overlayBytes = new Uint8Array(await clip.overlayBlob.arrayBuffer());
      await ffmpeg.writeFile(inName, clipBytes);
      await ffmpeg.writeFile(ovName, overlayBytes);
      failIfAborted();

      const onSegmentProgress = (value: number) => {
        const overall = SEG_START + ((SEG_END - SEG_START) * (doneDuration + value * duration)) / totalDuration;
        report(onProgress, overall, `Encoding clip ${i + 1} of ${n}…`);
      };
      activeProgress = onSegmentProgress;

      const logMark = logTail.length;
      let ret = await ffmpeg.exec(
        segmentArgs(inName, ovName, segName, item.trimStart, item.trimEnd, duration, true),
      );
      // Log lines can arrive a moment after exec() resolves. Let them land before reading.
      await new Promise((resolve) => setTimeout(resolve, 40));
      let firstLogs = logTail.slice(logMark).join('\n');

      // Clips without an audio track fail only because [0:a] is missing. Retry once
      // with silent stereo audio; clips that do have speech keep their original audio.
      if (ret !== 0) {
        try {
          await ffmpeg.deleteFile(segName);
        } catch {
          // No partial segment was written.
        }
        report(
          onProgress,
          SEG_START + ((SEG_END - SEG_START) * doneDuration) / totalDuration,
          `Encoding clip ${i + 1} of ${n} (adding silent audio)…`,
        );
        const retryMark = logTail.length;
        ret = await ffmpeg.exec(
          segmentArgs(inName, ovName, segName, item.trimStart, item.trimEnd, duration, false),
        );
        await new Promise((resolve) => setTimeout(resolve, 40));
        const retryLogs = logTail.slice(retryMark).join('\n');
        if (ret !== 0) firstLogs = retryLogs || firstLogs;
      }

      activeProgress = null;
      failIfAborted();

      if (ret !== 0) {
        const logs = firstLogs ? firstLogs.split('\n') : logTail.slice(-30);
        throw new ExportError(humanizeFFmpegFailure(logs), technicalTail(logs));
      }

      segmentNames.push(segName);
      doneDuration += duration;
      try {
        await ffmpeg.deleteFile(inName);
        await ffmpeg.deleteFile(ovName);
      } catch {
        // Temp cleanup does not affect the finished segments.
      }
    }

    failIfAborted();
    let baseName = segmentNames[0];
    if (n > 1) {
      const concatList = segmentNames.map((name) => `file '${name}'`).join('\n') + '\n';
      await ffmpeg.writeFile('concat.txt', new TextEncoder().encode(concatList));
      report(onProgress, SEG_END, 'Joining clips — reordering and trims are locked in…');
      activeProgress = (value) => report(onProgress, SEG_END + ((JOIN_END - SEG_END) * value), 'Joining clips…');
      const mark = logTail.length;
      const ret = await ffmpeg.exec([
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        'concat.txt',
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        'joined.mp4',
      ]);
      activeProgress = null;
      failIfAborted();
      if (ret !== 0) {
        const logs = logTail.slice(mark);
        throw new ExportError(humanizeFFmpegFailure(logs), technicalTail(logs));
      }
      baseName = 'joined.mp4';
    }

    let finalName = baseName;
    const D = totalDuration.toFixed(3);
    const useMusic = Boolean(music && musicBlob && music.volume > 0.001);
    if (useMusic && music && musicBlob) {
      failIfAborted();
      const musicExt = audioExtension(music.name, music.mime);
      const musicName = `music.${musicExt}`;
      await ffmpeg.writeFile(musicName, new Uint8Array(await musicBlob.arrayBuffer()));
      const volume = clamp(music.volume, 0, 1).toFixed(2);
      const fadeDur = Math.min(1.2, totalDuration);
      const fadeStart = Math.max(0, totalDuration - fadeDur).toFixed(3);
      const fadeDurStr = fadeDur.toFixed(3);
      const filter =
        `[1:a]volume=${volume},atrim=duration=${D},afade=t=out:st=${fadeStart}:d=${fadeDurStr}[m];` +
        `[0:a][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`;
      report(onProgress, JOIN_END, 'Adding music under your dialogue…');
      activeProgress = (value) => report(onProgress, JOIN_END + ((MUX_END - JOIN_END) * value), 'Adding music…');
      const mark = logTail.length;
      const ret = await ffmpeg.exec([
        '-i',
        baseName,
        '-stream_loop',
        '-1',
        '-i',
        musicName,
        '-filter_complex',
        filter,
        '-map',
        '0:v:0',
        '-map',
        '[aout]',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-t',
        D,
        '-movflags',
        '+faststart',
        'final.mp4',
      ]);
      activeProgress = null;
      failIfAborted();
      if (ret !== 0) {
        const logs = logTail.slice(mark);
        throw new ExportError(humanizeFFmpegFailure(logs), technicalTail(logs));
      }
      finalName = 'final.mp4';
    }

    report(onProgress, 98, 'Finishing your 1080 × 1920 MP4…');
    const data = await ffmpeg.readFile(finalName);
    if (!(data instanceof Uint8Array)) {
      throw new ExportError('The finished video could not be read from the video engine.');
    }
    const blob = new Blob([data.slice()], { type: 'video/mp4' });
    if (blob.size < 1024) {
      throw new ExportError('The export produced an empty file. Try again with a shorter clip.');
    }
    report(onProgress, 100, 'Export complete.');
    return blob;
  } catch (error) {
    if (signal?.aborted || error instanceof ExportCancelledError) throw new ExportCancelledError();
    if (error instanceof ExportError) throw error;
    failIfAborted();
    throw new ExportError(humanizeFFmpegFailure(logTail, error), technicalTail(logTail, error));
  } finally {
    signal?.removeEventListener('abort', abortListener);
    try {
      ffmpeg.terminate();
    } catch {
      // Freeing the wasm heap already happened.
    }
  }
}

/**
 * Full browser-side export:
 * 1. builds transparent 1080x1920 overlays (captions + product card + AI label)
 * 2. normalises, trims and overlays every clip with single-thread ffmpeg.wasm
 * 3. joins clips, mixes optional music, and returns a 1080x1920 H.264/AAC MP4.
 */
export async function exportProjectVideo(project: Project, options: ExportOptions = {}): Promise<ExportResult> {
  const { signal, onProgress } = options;
  const failIfAborted = () => {
    if (signal?.aborted) throw new ExportCancelledError();
  };

  if (project.timeline.length === 0) {
    throw new ExportError('Add at least one clip before exporting.');
  }
  const mainPhoto: AssetRef | undefined = project.product.photos[0];
  if (!mainPhoto) {
    throw new ExportError('Add a main product photo before exporting.');
  }
  if (project.scenes.some((scene) => scene.text.trim().split(/\s+/).filter(Boolean).length > MAX_SCENE_WORDS)) {
    throw new ExportError(`Every scene must be ${MAX_SCENE_WORDS} spoken words or fewer. Fix the script, then export again.`);
  }
  for (const item of project.timeline) {
    if (!(item.trimEnd - item.trimStart >= 0.4)) {
      throw new ExportError('A clip is trimmed too short. Keep at least 0.4 seconds.');
    }
  }

  report(onProgress, 1, 'Preparing captions and product card…');
  await ensureOverlayFonts();
  failIfAborted();

  let photoUrl: string;
  try {
    photoUrl = await getAssetURL(project.id, mainPhoto.id);
  } catch {
    throw new ExportError('The main product photo is missing from local storage. Re-upload it, then try again.');
  }
  const photoImg = await loadOverlayImage(photoUrl);
  if (!photoImg) {
    throw new ExportError('The main product photo could not be opened. Replace it with a JPG or PNG, then try again.');
  }

  const prepared: PreparedClip[] = [];
  for (let i = 0; i < project.timeline.length; i += 1) {
    failIfAborted();
    const item = project.timeline[i];
    const scene = item.sceneId ? project.scenes.find((s) => s.id === item.sceneId) ?? null : null;
    const [clipBlob, overlayBlob] = await Promise.all([
      getMediaBlob(project.id, item.assetId),
      buildOverlayBlob(project, scene, photoImg),
    ]);
    if (!clipBlob) {
      throw new ExportError(`Clip ${i + 1} (“${item.name}”) is missing from local storage. Upload it again, then retry.`);
    }
    prepared.push({
      item,
      blob: clipBlob,
      overlayBlob,
      duration: roundTo(item.trimEnd - item.trimStart, 2),
    });
  }
  failIfAborted();

  let musicBlob: Blob | null = null;
  if (project.music) {
    const blob = await getMediaBlob(project.id, project.music.assetId);
    if (!blob) {
      throw new ExportError('The music file is missing from local storage. Remove it and upload it again.');
    }
    if (project.music.volume > 0.001) musicBlob = blob;
  }

  const blob = await runFFmpeg(project, prepared, project.music, musicBlob, options);
  const totalDuration = roundTo(
    prepared.reduce((sum, clip) => sum + clip.duration, 0),
    2,
  );
  const filename = `${slugify(project.product.name || 'hartley')}-tiktok-ad-1080x1920.mp4`;
  return {
    blob,
    filename,
    bytes: blob.size,
    duration: totalDuration,
    signature: computeExportSignature(project),
  };
}
