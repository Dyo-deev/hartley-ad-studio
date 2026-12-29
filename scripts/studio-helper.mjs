#!/usr/bin/env node
/**
 * Lends this computer to a Cloud Ultra Studio that runs on another one in your network. It draws clips and matches lips;
 * the studio keeps the project. Set this computer up like a studio first (npm install, npm run studio:setup).
 *
 *   npm run studio:helper -- --studio http://192.168.1.20:4200 --key <from Settings in the studio> [--name "Desktop"]
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { STUDIO_HOME } from '../studio/lib/config.mjs';
import { detect, memoryLimitMB } from '../studio/lib/hardware.mjs';
import { runHelper } from '../studio/lib/helper-client.mjs';
import { isAvailable } from '../studio/lib/installer.mjs';
import { HELPER_SKILLS, NEED } from '../studio/lib/needs.mjs';
import { PyWorker } from '../studio/lib/pyworker.mjs';
import { guessFactor } from '../studio/lib/video-specs.mjs';

const text = { type: 'string', default: '' };
const { values: a } = parseArgs({ options: { studio: text, key: { ...text, default: process.env.STUDIO_HELPER_KEY || '' }, name: { ...text, default: hostname() } } });
const stop = (m) => { console.error(m); process.exit(1); };
if (!/^https?:\/\//.test(a.studio) || !a.key) stop('Usage: npm run studio:helper -- --studio http://ADDRESS:4200 --key KEY\nBoth are shown in the studio under Settings, "Help from another computer".');

const hw = await detect();
const limit = memoryLimitMB() * 0.88;
const can = Object.entries(HELPER_SKILLS).filter(([, s]) => s.models.every(isAvailable) && limit >= NEED[s.need]).map(([k]) => k);
if (!can.length) stop('No video or lip-sync model is installed here, or this computer has too little memory. Run "npm run studio:setup" first.');
let factor = guessFactor(hw.cpu);
try { factor = JSON.parse(readFileSync(join(STUDIO_HOME, 'speed.json'), 'utf8')).video || factor; } catch { /* not measured yet */ }

const worker = new PyWorker();
const ctl = new AbortController();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => ctl.abort());
const folder = join(STUDIO_HOME, 'helper');
mkdirSync(folder, { recursive: true });
console.log(`${a.name}: ${hw.cpu.threads} threads, can do ${can.join(', ')}. Stop with Ctrl+C.`);
try {
  await runHelper({ studio: a.studio, key: a.key, info: { name: a.name, threads: hw.cpu.threads, factor, can }, worker, folder, signal: ctl.signal, log: (m) => console.log(`${new Date().toLocaleTimeString()}  ${m}`) });
} catch (e) { await worker.stop(); stop(e.message); }
await worker.stop();
process.exit(0);
