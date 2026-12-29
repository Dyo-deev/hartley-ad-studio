/** Timeline -> 1080x1920 H.264/AAC MP4 with FFmpeg: transitions, grading, burned captions, mixed and mastered audio. */
import { copyFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MODELS_DIR } from './config.mjs';
import { CAPTION_FONTS, CAPTION_SIZE, buildAss, fontsNeeded } from './captions.mjs';
import { runFfmpeg, probe } from './ffmpeg.mjs';
import { captionLines, relayout } from './timeline.mjs';

export const GRADE_FILTERS = {
  natural: 'eq=contrast=1.03:saturation=1.05',
  cinematic: 'eq=contrast=1.08:saturation=0.95:gamma=0.98,colorbalance=rs=-0.04:bs=0.05:rh=0.05:bh=-0.04,vignette=PI/6',
  cold: 'eq=contrast=1.1:saturation=0.8,colorbalance=rs=-0.05:bs=0.08:bh=0.04,vignette=PI/5',
  warm: 'eq=contrast=1.04:saturation=1.1,colorbalance=rs=0.05:bs=-0.05:rh=0.04:bh=-0.03',
  noir: 'eq=contrast=1.2:saturation=0.35:brightness=-0.02,vignette=PI/4',
  vivid: 'eq=contrast=1.1:saturation=1.3',
  faded: 'eq=contrast=0.92:saturation=0.75:brightness=0.03,colorbalance=rs=0.04:bs=-0.04',
  none: '',
};

export const PRESETS = {
  tiktok: { label: 'TikTok, Reels and Shorts: 1080x1920, 30 fps', width: 1080, height: 1920, fps: 30, crf: 18, preset: 'veryfast', audioBitrate: '192k' },
  high: { label: 'Best quality: 1080x1920, 30 fps, larger file', width: 1080, height: 1920, fps: 30, crf: 14, preset: 'medium', audioBitrate: '320k' },
  film: { label: 'Film look: 1080x1920, 24 fps', width: 1080, height: 1920, fps: 24, crf: 17, preset: 'veryfast', audioBitrate: '192k' },
  draft: { label: 'Quick draft: 540x960, 30 fps', width: 540, height: 960, fps: 30, crf: 24, preset: 'ultrafast', audioBitrate: '128k' },
};

const f3 = (n) => Number(n).toFixed(3);

/** Build the FFmpeg inputs and filter graph for a timeline. Pure function: used by the renderer and by tests. */
export function buildGraph(tl, project, { preset, assetPath, assFile, fontsDir }) {
  const { width: W, height: H, fps } = preset;
  const S = tl.settings;
  const inputs = []; // { path, loop? }
  const add = (path, opts = {}) => { inputs.push({ path, ...opts }); return inputs.length - 1; };
  const filters = [];
  const vids = tl.tracks.video;
  if (!vids.length) throw new Error('There are no video clips to render.');

  // ---- video clips
  const labels = [];
  vids.forEach((c, i) => {
    const hasMotion = c.src && existsSync(assetPath(c.src));
    const src = hasMotion ? c.src : c.still;
    if (!src) throw new Error(`Scene ${i + 1} has no image or video yet.`);
    const idx = hasMotion ? add(assetPath(src)) : add(assetPath(src), { loop: true });
    const speed = c.speed || 1;
    const need = c.duration * speed;
    const grade = GRADE_FILTERS[c.grade || S.grade] ?? '';
    const chain = [
      hasMotion ? `trim=start=${f3(c.trimIn)}:duration=${f3(need)}` : `trim=duration=${f3(need)}`,
      'setpts=PTS-STARTPTS',
      speed !== 1 ? `setpts=PTS/${speed}` : null,
      `fps=${fps}`,
      `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${W}:${H}`, 'setsar=1', 'format=yuv420p',
      hasMotion ? `tpad=stop_mode=clone:stop_duration=${f3(Math.max(0, c.duration))}` : null,
      `trim=duration=${f3(c.duration)}`, 'setpts=PTS-STARTPTS',
      grade || null,
      S.grain > 0 ? `noise=alls=${Math.round(S.grain)}:allf=t` : null,
      `fps=${fps}`, // setpts/trim leave the frame rate undefined, which xfade rejects
    ].filter(Boolean).join(',');
    filters.push(`[${idx}:v]${chain}[v${i}]`);
    labels.push(`v${i}`);
  });
  // ---- transitions
  let cur = labels[0];
  let curLen = vids[0].duration;
  for (let i = 1; i < vids.length; i++) {
    const c = vids[i];
    const tr = c.transitionIn && c.transitionIn.type !== 'none' ? Math.min(c.effectiveTransition || c.transitionIn.duration, curLen * 0.9, c.duration * 0.9) : 0;
    const out = `x${i}`;
    if (tr > 0.04) {
      filters.push(`[${cur}][${labels[i]}]xfade=transition=${c.transitionIn.type}:duration=${f3(tr)}:offset=${f3(curLen - tr)}[${out}]`);
      curLen = curLen + c.duration - tr;
    } else {
      filters.push(`[${cur}][${labels[i]}]concat=n=2:v=1:a=0[${out}]`);
      curLen += c.duration;
    }
    cur = out;
  }
  const total = curLen;
  let vout = cur;
  if (assFile) {
    filters.push(`[${vout}]ass=${assFile.replace(/\\/g, '/').replace(/:/g, '\\:')}:fontsdir=${fontsDir.replace(/:/g, '\\:')}[vcap]`);
    vout = 'vcap';
  }
  filters.push(`[${vout}]fade=t=in:st=0:d=0.25,fade=t=out:st=${f3(Math.max(0, total - 0.4))}:d=0.4[vfinal]`);

  // ---- audio
  const bus = { voice: [], sfx: [], music: [] };
  const clipAudio = (c, kind, vol) => {
    const idx = add(assetPath(c.src), kind === 'music' && c.length && c.length < total - 0.5 ? { repeat: true } : {});
    const label = `${kind}${bus[kind].length}`;
    const start = Math.max(0, c.start || 0);
    const dur = c.duration && c.duration > 0 ? c.duration : total;
    const ms = Math.round(start * 1000);
    const fade = kind === 'music' ? `,afade=t=in:st=0:d=1.2,afade=t=out:st=${f3(Math.max(0, Math.min(dur, total - start) - 1.8))}:d=1.8` : '';
    filters.push(`[${idx}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=start=${f3(c.trimIn || 0)}:duration=${f3(dur)},asetpts=PTS-STARTPTS${fade},volume=${f3(vol)},adelay=${ms}|${ms}[${label}]`);
    bus[kind].push(label);
  };
  for (const c of tl.tracks.voice) if (!c.muted && c.src) clipAudio(c, 'voice', (c.volume ?? 1) * S.voiceVolume);
  if (S.sfx) for (const c of tl.tracks.sfx) if (!c.muted && c.src) clipAudio(c, 'sfx', (c.volume ?? 1) * S.sfxVolume);
  if (S.music) for (const c of tl.tracks.music) if (!c.muted && c.src) clipAudio(c, 'music', (c.volume ?? 1) * S.musicVolume);

  const mixBus = (kind, name) => {
    if (!bus[kind].length) return null;
    if (bus[kind].length === 1) { filters.push(`[${bus[kind][0]}]anull[${name}]`); return name; }
    filters.push(`${bus[kind].map((l) => `[${l}]`).join('')}amix=inputs=${bus[kind].length}:normalize=0:dropout_transition=0:duration=longest[${name}]`);
    return name;
  };
  const voice = mixBus('voice', 'voicebus');
  const sfx = mixBus('sfx', 'sfxbus');
  const music = mixBus('music', 'musicbus');
  const final = [];
  if (voice) {
    filters.push(`[${voice}]highpass=f=80,acompressor=threshold=-20dB:ratio=3:attack=8:release=120:makeup=3,asplit=2[vmix][vkey]`);
    final.push('vmix');
  }
  if (music) {
    if (voice && S.duck) {
      filters.push(`[${music}][vkey]sidechaincompress=threshold=0.03:ratio=8:attack=15:release=400:makeup=1[musicd]`);
      final.push('musicd');
    } else final.push(music);
  } else if (voice) filters.push('[vkey]anullsink');
  if (sfx) final.push(sfx);
  let aout = null;
  if (final.length) {
    filters.push(final.length === 1 ? `[${final[0]}]anull[amix]` : `${final.map((l) => `[${l}]`).join('')}amix=inputs=${final.length}:normalize=0:dropout_transition=0:duration=longest[amix]`);
    filters.push(`[amix]apad=whole_dur=${f3(total)},atrim=duration=${f3(total)},loudnorm=I=${S.loudness}:TP=-1.5:LRA=9,alimiter=limit=0.89:level=false,aresample=48000[afinal]`);
    aout = 'afinal';
  }
  return { inputs, filters, vout: 'vfinal', aout, total };
}

export async function renderTimeline(project, { store, presetName = 'tiktok', outPath, signal, onProgress, tmpDir }) {
  const preset = PRESETS[presetName];
  if (!preset) throw new Error(`Unknown render preset "${presetName}".`);
  const tl = JSON.parse(JSON.stringify(project.timeline));
  relayout(tl);
  const assetPath = (rel) => store.assetPath(project.id, rel);
  mkdirSync(tmpDir, { recursive: true });
  let assFile = null;
  const fontsDir = join(tmpDir, 'fonts');
  const language = project.brief?.language || '';
  const lines = tl.settings.captions ? captionLines(tl) : [];
  const texts = (tl.tracks.text || []).map((t) => ({ ...t, duration: Math.min(t.duration, Math.max(0.2, tl.duration - t.start)) }));
  if (lines.length || texts.length) {
    mkdirSync(fontsDir, { recursive: true });
    for (const key of fontsNeeded(lines, texts, language)) {
      const font = CAPTION_FONTS[key];
      const from = join(MODELS_DIR, font.model, font.file);
      if (!existsSync(from)) throw new Error(key === 'latin' ? 'Captions and text need the caption font. Install Poppins on the Models page.' : `${key === 'ja' ? 'Japanese' : 'Chinese'} letters need the font ${font.family}. Install "Noto Sans JP and SC" on the Models page.`);
      copyFileSync(from, join(fontsDir, font.file));
    }
    assFile = join(tmpDir, 'captions.ass');
    writeFileSync(assFile, buildAss(lines, { style: tl.settings.captionStyle, width: preset.width, height: preset.height, fontSize: Math.round(CAPTION_SIZE * preset.width / 1080), accent: tl.settings.captionAccent, position: tl.settings.captionPosition, texts, language }));
  }
  const g = buildGraph(tl, project, { preset, assetPath, assFile, fontsDir });
  const args = [];
  for (const i of g.inputs) { if (i.loop) args.push('-loop', '1', '-framerate', String(preset.fps)); if (i.repeat) args.push('-stream_loop', '-1'); args.push('-i', i.path); }
  writeFileSync(join(tmpDir, 'filtergraph.txt'), g.filters.join(';\n'));
  args.push('-/filter_complex', join(tmpDir, 'filtergraph.txt'), '-map', `[${g.vout}]`);
  if (g.aout) args.push('-map', `[${g.aout}]`);
  args.push('-c:v', 'libx264', '-preset', preset.preset, '-crf', String(preset.crf), '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p', '-r', String(preset.fps), '-g', String(preset.fps * 2),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709');
  if (g.aout) args.push('-c:a', 'aac', '-b:a', preset.audioBitrate, '-ar', '48000', '-ac', '2');
  args.push('-t', f3(g.total), '-movflags', '+faststart', outPath);
  mkdirSync(dirname(outPath), { recursive: true });
  await runFfmpeg(args, { signal, onProgress: (s) => onProgress?.(Math.min(99, (s / g.total) * 100), `Encoding ${s.toFixed(1)} s of ${g.total.toFixed(1)} s`) });
  const info = await probe(outPath);
  return { path: outPath, preset: presetName, info, duration: info.duration };
}
