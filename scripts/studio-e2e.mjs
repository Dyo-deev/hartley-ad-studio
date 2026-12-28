#!/usr/bin/env node
/**
 * End-to-end acceptance test against a running engine (npm run studio).
 * idea -> script -> storyboard -> real images -> real camera-move clips -> real voice -> music/SFX -> multi-scene render
 * -> ffprobe verification -> quality report. Fails loudly; nothing is simulated.
 *
 *   node scripts/studio-e2e.mjs --idea "..." --mode mystery --duration 20 --quality draft [--planner template] [--url http://127.0.0.1:4100]
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: a } = parseArgs({ options: { idea: { type: 'string', default: 'A night-shift librarian finds a book that describes tomorrow in her own handwriting.' }, mode: { type: 'string', default: 'mystery' },
  duration: { type: 'string', default: '20' }, quality: { type: 'string', default: 'draft' }, planner: { type: 'string', default: 'auto' }, language: { type: 'string', default: 'en-gb' }, voice: { type: 'string', default: '' },
  url: { type: 'string', default: process.env.STUDIO_URL || 'http://127.0.0.1:4100' }, project: { type: 'string', default: '' }, preset: { type: 'string', default: 'tiktok' }, 'keep-going': { type: 'boolean', default: false } } });

const api = async (path, opts = {}) => {
  const r = await fetch(a.url + path, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${opts.method || 'GET'} ${path} -> ${r.status} ${j.error || ''}`);
  return j;
};
const results = [];
const ok = (name, pass, detail = '') => { results.push({ name, pass }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const t0 = Date.now();
const mins = () => `${((Date.now() - t0) / 60000).toFixed(1)} min`;

let sys = await api('/api/system');
for (let i = 0; i < 30 && !sys.capabilities.runtime.checked; i++) { await new Promise((r) => setTimeout(r, 1000)); sys = await api('/api/system'); }
console.log(`Machine: ${sys.hardware.cpu.model}, ${sys.hardware.cpu.threads} threads, ${sys.hardware.memory.limitMB} MB RAM, GPU: ${sys.hardware.gpus.map((g) => g.name).join(', ') || 'none'}`);
for (const k of ['image', 'motion', 'tts', 'render', 'qc']) ok(`capability ${k} available`, !!sys.capabilities[k].available);
if (results.some((r) => !r.pass)) process.exit(1);

let pid = a.project;
if (!pid) {
  const p = await api('/api/projects', { method: 'POST', body: { idea: a.idea, mode: a.mode, durationSec: Number(a.duration), quality: a.quality, language: a.language, voice: a.voice || undefined } });
  pid = p.id;
}
console.log(`Project ${pid}`);
await api(`/api/projects/${pid}/produce`, { method: 'POST', body: { planner: a.planner, preset: a.preset } });
let last = '';
for (;;) {
  await new Promise((r) => setTimeout(r, 4000));
  const p = await api(`/api/projects/${pid}`);
  const pr = p.production;
  const jobs = await api('/api/jobs');
  const run = jobs.running[0];
  const line = `[${mins()}] ${pr?.state} stage=${pr?.stage}${run ? ` | ${run.label} ${Math.round(run.pct)}% ${run.message}` : ''}`;
  if (line !== last) console.log(line);
  last = line;
  if (['done', 'failed', 'cancelled', 'interrupted'].includes(pr?.state)) break;
}
const p = await api(`/api/projects/${pid}`);
ok('production finished', p.production.state === 'done', p.production.error || '');
if (p.production.state !== 'done') process.exit(1);

console.log(`\nPlan by: ${p.plan.planner}  "${p.plan.title}"  mode=${p.plan.mode}`);
ok('script has scenes with narration', p.plan.scenes.length >= 3 && p.plan.scenes.every((s) => s.narration.length > 5), `${p.plan.scenes.length} scenes`);
for (const s of p.plan.scenes) console.log(`  ${s.index}. [${s.shot}/${s.camera}] "${s.narration}"\n     ${s.visual}`);
ok('every scene has a real generated image', p.plan.scenes.every((s) => s.image?.path && existsSync(`${sys.home}/data/projects/${pid}/${s.image.path}`)));
ok('every scene has a camera-move clip', p.plan.scenes.every((s) => s.motion?.path));
ok('every scene has voice audio', p.plan.scenes.every((s) => s.audio?.voicePath));
ok('music bed exists', !!p.plan.music.path, p.plan.music.method);
const r = p.renders[0];
ok('a render exists', !!r, r?.path);
const file = `${sys.home}/data/projects/${pid}/${r.path}`;
const pr = spawnSync(process.env.FFPROBE_PATH || 'ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], { encoding: 'utf8' });
const info = JSON.parse(pr.stdout);
const v = info.streams.find((s) => s.codec_type === 'video'); const au = info.streams.find((s) => s.codec_type === 'audio');
ok('ffprobe: H.264', v.codec_name === 'h264', `${v.width}x${v.height} ${v.avg_frame_rate}`);
ok('ffprobe: 9:16 vertical', a.preset === 'draft' ? v.width === 540 && v.height === 960 : v.width === 1080 && v.height === 1920);
ok('ffprobe: has AAC audio', au?.codec_name === 'aac', `${au?.sample_rate} Hz ${au?.channels}ch`);
ok('ffprobe: duration plausible', Number(info.format.duration) > 8, `${Number(info.format.duration).toFixed(1)} s`);
const q = p.qc;
console.log(`\nQuality report: ${q.verdict} (${q.score}%)  ${q.summary}`);
for (const c of q.checks) console.log(`  ${c.status.toUpperCase().padEnd(5)} ${c.name} - ${c.detail}`);
for (const s of q.scenes) for (const i of s.issues) console.log(`  scene ${s.index}: ${i.severity} ${i.text}`);
ok('quality report produced', q.checks.length > 8);
console.log(`\n${results.filter((x) => x.pass).length}/${results.length} checks passed in ${mins()}.`);
console.log(`Video: ${file}`);
process.exit(results.every((x) => x.pass) ? 0 : 1);
