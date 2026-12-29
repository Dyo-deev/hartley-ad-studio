#!/usr/bin/env node
/**
 * Sets the studio up on this computer. No accounts, no keys, nothing to pay.
 *   node scripts/studio-setup.mjs [--list] [--basic] [--no-models] [--no-python]
 * 1. checks FFmpeg and the free disk space
 * 2. makes a Python environment in STUDIO_HOME/venv and installs studio/requirements.txt
 * 3. downloads the models and checks each one against its pinned SHA-256. Finished files are kept, so it can be run again.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { FFMPEG, REPO_ROOT, STUDIO_HOME, ensureDirs } from '../studio/lib/config.mjs';
import { IMPLEMENTED } from '../studio/lib/registry.mjs';
import * as models from '../studio/lib/installer.mjs';

const flag = { type: 'boolean', default: false };
const { values } = parseArgs({ options: { list: flag, basic: flag, 'no-models': flag, 'no-python': flag } });
const wanted = values['no-models'] ? [] : IMPLEMENTED.filter((m) => m.essential && !(values.basic && ['video', 'lipsync'].includes(m.group)));
const todo = wanted.map((m) => models.describe(m)).filter((d) => d.status !== 'installed' && d.status !== 'verified');
const gb = (mb) => (mb < 100 ? `${Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`);
const total = todo.reduce((n, d) => n + d.sizeMB, 0);

if (values.list) {
  for (const m of wanted) { const d = models.describe(m); console.log(`${todo.some((t) => t.id === m.id) ? 'to load ' : 'present '} ${String(Math.round(d.sizeMB)).padStart(6)} MB  ${m.name}  (${m.license.name})`); }
  console.log(`\nStill to load: ${gb(total)}, into ${STUDIO_HOME}`);
  process.exit(0);
}

const stop = (message) => { console.error(`\n${message}`); process.exit(1); };
ensureDirs();
console.log(`Files go to ${STUDIO_HOME}`);

const ff = spawnSync(FFMPEG, ['-hide_banner', '-filters'], { encoding: 'utf8' });
const enc = spawnSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
if (ff.status !== 0) stop('FFmpeg was not found. Install it (for example "sudo apt install ffmpeg") or set FFMPEG_PATH, then run this again.');
if (!/\bass\b/.test(ff.stdout) || !/libx264/.test(enc.stdout)) stop(`This FFmpeg (${FFMPEG}) lacks libx264 or libass, which are needed for the export and the captions.`);
const disk = statfsSync(STUDIO_HOME);
const free = (disk.bavail * disk.bsize) / 1048576;
const need = total + (values['no-python'] || existsSync(join(STUDIO_HOME, 'venv')) ? 0 : 2600) + 1024;
if (free < need) stop(`Not enough disk space: ${gb(need)} needed, ${gb(free)} free. "--basic" leaves out the video and lip-sync models; STUDIO_HOME chooses another disk.`);

if (!values['no-python']) {
  const venv = join(STUDIO_HOME, 'venv');
  const py = join(venv, 'bin', 'python');
  if (!existsSync(py) && spawnSync(process.env.PYTHON || 'python3', ['-m', 'venv', venv], { stdio: 'inherit' }).status !== 0) stop('Python 3.12 or newer with "venv" is needed (on Ubuntu: "sudo apt install python3-venv").');
  console.log('Installing the Python packages. This takes a few minutes.');
  if (spawnSync(py, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '-r', join(REPO_ROOT, 'studio', 'requirements.txt')], { stdio: 'inherit' }).status !== 0) stop('The Python packages could not be installed. The lines above say why.');
}

if (todo.length) console.log(`Loading ${todo.length} model${todo.length === 1 ? '' : 's'}, ${gb(total)}. You can stop with Ctrl+C and run this again later.`);
for (const d of todo) {
  process.stdout.write(`${d.name} (${Math.round(d.sizeMB)} MB) `);
  let last = 0;
  try {
    await models.install(d.id, { onProgress: (p) => { if (p.pct - last >= 20) { last = p.pct; process.stdout.write(`${Math.round(p.pct)}% `); } } });
  } catch (e) { stop(`${d.name}: ${e.message}\nRun this again to continue. Files that are complete are kept.`); }
  console.log('ok');
}
console.log('\nReady. "npm run build" once, then "npm run studio", then open http://127.0.0.1:4100');
