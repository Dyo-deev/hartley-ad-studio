import { spawn } from 'node:child_process';
import { FFMPEG, FFPROBE } from './config.mjs';

export function probe(path) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path]);
    let out = ''; let err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffprobe failed: ${err.slice(-300)}`));
      const j = JSON.parse(out);
      const v = j.streams.find((s) => s.codec_type === 'video');
      const a = j.streams.find((s) => s.codec_type === 'audio');
      const [fn, fd] = (v?.avg_frame_rate || '0/1').split('/').map(Number);
      resolve({ duration: Number(j.format.duration), size: Number(j.format.size), format: j.format.format_name, bitrate: Number(j.format.bit_rate),
        video: v ? { codec: v.codec_name, profile: v.profile, width: v.width, height: v.height, fps: fd ? fn / fd : 0, pixFmt: v.pix_fmt, frames: Number(v.nb_frames) || null } : null,
        audio: a ? { codec: a.codec_name, sampleRate: Number(a.sample_rate), channels: a.channels } : null });
    });
  });
}

/** Run FFmpeg; `onProgress(seconds)` is called with the encoded output time. */
export function runFfmpeg(args, { onProgress, signal, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', ...args], { cwd });
    let err = ''; let buf = '';
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        const m = line.match(/^out_time_(?:us|ms)=(\d+)/);
        if (m) onProgress?.(Number(m[1]) / 1e6);
      }
    });
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    const abort = () => p.kill('SIGKILL');
    signal?.addEventListener('abort', abort, { once: true });
    p.on('error', reject);
    p.on('close', (code, sig) => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return reject(Object.assign(new Error('Cancelled.'), { cancelled: true }));
      if (code === 0) return resolve();
      reject(new Error(sig === 'SIGKILL' ? 'FFmpeg was killed (out of memory?).' : `FFmpeg failed: ${err.trim().split('\n').slice(-4).join(' ')}`));
    });
  });
}

/** Run FFmpeg and capture stderr (for analysis filters that print to the log). */
export function analyze(args, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-nostats', ...args]);
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    signal?.addEventListener('abort', () => p.kill('SIGKILL'), { once: true });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(err) : reject(new Error(`FFmpeg analysis failed: ${err.slice(-300)}`))));
  });
}
