#!/usr/bin/env node
/**
 * Makes a real video with a running studio (npm run studio) and checks the result. Nothing is simulated: script, clips,
 * voices, lip-sync, music and export come from the installed models, and the file is read back with ffprobe.
 *
 *   node scripts/studio-e2e.mjs --idea "..." [--duration 12] [--visuals ai-video|mixed|camera-move] [--dialogue | --conversation]
 *        [--video-quality draft|standard|high] [--mode cinematic] [--planner auto|template] [--project p_xxxxxxxx]
 *        [--language ja] [--script "Your own words. \n starts a new line, for example for another speaker."]
 *
 * --project continues with a video that already exists (for example after a stop).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { FFPROBE } from '../studio/lib/config.mjs';

const text = (d = '') => ({ type: 'string', default: d });
const { values: a } = parseArgs({ options: { idea: text('A baker opens the shop before sunrise and shows the first bread of the day.'), mode: text('cinematic'), duration: text('12'), visuals: text('ai-video'), 'video-quality': text('standard'),
  look: text('cinematic'), planner: text('auto'), language: text('en-gb'), voice: text(), script: text(), preset: text('tiktok'), project: text(), url: text(process.env.STUDIO_URL || 'http://127.0.0.1:4100'), dialogue: { type: 'boolean', default: false }, conversation: { type: 'boolean', default: false } } });
if (a.conversation) a.dialogue = true;

const api = async (path, body) => {
  const r = await fetch(a.url + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path}: ${r.status} ${j.error || ''}`);
  return j;
};
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const results = [];
const ok = (name, pass, detail = '') => { results.push(!!pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const t0 = Date.now();
const mins = () => `${((Date.now() - t0) / 60000).toFixed(1).padStart(5)} min`;
const finish = () => { const good = results.filter(Boolean).length; console.log(`\n${good} of ${results.length} checks passed, ${mins().trim()}.`); process.exit(good === results.length ? 0 : 1); };

let sys = await api('/api/system');
for (let i = 0; i < 40 && !sys.capabilities.runtime.checked; i++) { await wait(1000); sys = await api('/api/system'); }
const cap = sys.capabilities;
console.log(`Computer: ${sys.hardware.cpu.model}, ${sys.hardware.cpu.threads} threads, ${sys.hardware.memory.limitMB} MB of memory, graphics card: ${sys.hardware.gpus.map((g) => g.name).join(', ') || 'none'}`);
for (const [k, on] of [['video', a.visuals !== 'camera-move'], ['image', true], ['tts', true], ['render', true], ['qc', true], ['lipSync', a.dialogue]]) if (on) ok(`${k} works on this computer`, cap[k].available, cap[k].reason || '');
if (results.includes(false)) finish();

const pid = a.project || (await api('/api/projects', { idea: a.idea, mode: a.mode, durationSec: Number(a.duration), visuals: a.visuals, videoQuality: a['video-quality'], look: a.look, language: a.language, voice: a.voice || undefined, script: a.script.replace(/\\n/g, '\n') || undefined, dialogue: a.dialogue, conversation: a.conversation })).id;
console.log(`Video ${pid}: ${a.project ? 'continued' : a.idea}\n`);
await api(`/api/projects/${pid}/produce`, { planner: a.planner, preset: a.preset });
let last = '';
for (;;) {
  await wait(3000);
  const { production } = await api(`/api/projects/${pid}`);
  const job = (await api('/api/jobs')).running[0];
  const line = `${production?.stage || ''}: ${job ? job.label : 'preparing'}`;
  if (line !== last) console.log(`${mins()}  ${line}`);
  last = line;
  if (['done', 'failed', 'cancelled', 'interrupted'].includes(production?.state)) break;
}

const p = await api(`/api/projects/${pid}`);
const at = (rel) => `${sys.data || `${sys.home}/data`}/projects/${pid}/${rel}`;
const there = (rel) => !!rel && existsSync(at(rel)) && statSync(at(rel)).size > 1000;
const S = p.plan?.scenes || [];
console.log('');
ok('production finished', p.production.state === 'done', p.production.error || mins().trim());
if (p.production.state !== 'done') finish();
console.log(`\n"${p.plan.title}", written by ${p.plan.planner === 'llm' ? 'Qwen3 4B' : `the ${p.plan.planner} planner`}`);
for (const s of S) console.log(`  ${s.index}. [${s.visualKind}, ${s.shot}] ${s.dialogue.length ? s.dialogue.map((d) => `${p.plan.characters.find((c) => c.id === d.characterId)?.name}: "${d.line}"`).join(' ') : s.narration}\n     ${s.visual} ${s.action}`);
console.log('');
const real = S.filter((s) => s.visualKind === 'ai-video' || s.visualKind === 'photo-video');
ok('every scene has its clip and its voice', S.length >= 2 && S.every((s) => there(s.motion?.path) && there(s.audio?.voicePath)), `${S.length} scenes`);
if (a.visuals !== 'camera-move') ok('AI video scenes were drawn by the video model and move by themselves', real.length > 0 && real.every((s) => there(s.motion.raw) && s.motion.motionBeyondCamera > 1), real.map((s) => `scene ${s.index}: movement ${s.motion.motionBeyondCamera}, ${Math.round(s.motion.elapsed)} s of work`).join('; '));
const talk = S.filter((s) => s.lipSync);
if (a.dialogue) ok('the lips of speaking people were matched to their voice', talk.length > 0 && talk.every((s) => there(s.motion.lips?.path) && s.motion.path === s.motion.lips.path), talk.map((s) => `scene ${s.index}: ${s.motion.lips?.path ? `${s.motion.lips.frames} frames` : s.motion.lips?.error || 'not matched'}`).join('; ') || 'nobody speaks');
const spoken = S.filter((s) => s.audio?.voicePath);
ok('every spoken word has its own time, for the captions', spoken.length > 0 && spoken.every((s) => s.audio.aligned && s.audio.words.length > 0), `${spoken.reduce((n, s) => n + s.audio.words.length, 0)} words`);
ok('music was made', there(p.plan.music.path), p.plan.music.style);

const r = p.renders[0];
ok('the video was exported', there(r?.path), r?.path);
if (!there(r?.path)) finish();
const info = JSON.parse(spawnSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', at(r.path)], { encoding: 'utf8' }).stdout);
const v = info.streams.find((s) => s.codec_type === 'video'); const au = info.streams.find((s) => s.codec_type === 'audio');
const [w, h] = a.preset === 'draft' ? [540, 960] : [1080, 1920];
ok(`ffprobe: vertical ${w}x${h}, H.264, yuv420p`, v.width === w && v.height === h && v.codec_name === 'h264' && v.pix_fmt === 'yuv420p', `${v.width}x${v.height}, ${v.avg_frame_rate} fps`);
ok('ffprobe: AAC stereo sound', au?.codec_name === 'aac' && au.channels === 2, `${au?.sample_rate} Hz`);
ok('ffprobe: the length fits the timeline', Math.abs(Number(info.format.duration) - p.timeline.duration) < 0.25, `${Number(info.format.duration).toFixed(1)} s, ${(info.format.size / 1048576).toFixed(1)} MB`);

const q = p.qc;
console.log(`\nQuality check: ${q.verdict}, ${q.score}%. ${q.summary}`);
for (const c of q.checks) console.log(`  ${c.status.padEnd(4)}  ${c.name}: ${c.detail}`);
for (const s of q.scenes) for (const i of s.issues) console.log(`  scene ${s.index}, ${i.severity}: ${i.text}`);
ok('the quality check found no failure', q.checks.length > 10 && !q.checks.some((c) => c.status === 'fail'));
console.log(`\nFile: ${at(r.path)}`);
finish();
