import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const STUDIO_HOME = resolve(process.env.STUDIO_HOME || join(homedir(), '.cache', 'cloud-ultra-studio'));
export const MODELS_DIR = join(STUDIO_HOME, 'models');
export const BIN_DIR = join(STUDIO_HOME, 'bin');
export const DATA_DIR = resolve(process.env.STUDIO_DATA || join(STUDIO_HOME, 'data'));
export const PY_DIR = join(REPO_ROOT, 'studio', 'py');
export const DIST_DIR = join(REPO_ROOT, 'dist');

function firstExisting(list) {
  return list.find((p) => p && existsSync(p));
}

export const PYTHON = process.env.STUDIO_PYTHON
  || firstExisting([
    process.env.STUDIO_VENV && join(process.env.STUDIO_VENV, 'bin', 'python'),
    join(STUDIO_HOME, 'venv', 'bin', 'python'),
    '/var/tmp/cu-studio/venv/bin/python',
  ])
  || 'python3';

export const FFMPEG = process.env.FFMPEG_PATH
  || firstExisting(['/opt/freebuff/ffmpeg/bin/ffmpeg', '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'])
  || 'ffmpeg';
export const FFPROBE = process.env.FFPROBE_PATH
  || firstExisting([join(dirname(FFMPEG), 'ffprobe'), '/usr/bin/ffprobe', '/usr/local/bin/ffprobe'])
  || 'ffprobe';

export const LLAMA_SERVER = firstExisting([
  process.env.LLAMA_SERVER,
  join(BIN_DIR, 'llama.cpp', 'llama-server'),
  '/usr/local/bin/llama-server',
]) || join(BIN_DIR, 'llama.cpp', 'llama-server');

export const PORT = Number(process.env.STUDIO_PORT || 4100);
export const HOST = process.env.STUDIO_HOST || '127.0.0.1';

/** Territories the licence of some models excludes. Detected from setting, env or time zone. */
export function detectCountry(timeZone) {
  if (process.env.STUDIO_COUNTRY) return process.env.STUDIO_COUNTRY.toUpperCase();
  const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const map = { 'Europe/London': 'GB', 'Europe/Belfast': 'GB', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE', 'Europe/Madrid': 'ES', 'Europe/Rome': 'IT', 'Europe/Dublin': 'IE',
    'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE', 'Europe/Vienna': 'AT', 'Europe/Stockholm': 'SE', 'Europe/Warsaw': 'PL', 'Europe/Lisbon': 'PT', 'Europe/Athens': 'GR',
    'Asia/Seoul': 'KR', 'America/New_York': 'US', 'America/Chicago': 'US', 'America/Los_Angeles': 'US', 'America/Denver': 'US' };
  return map[tz] || '';
}

export const EU_COUNTRIES = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE'];
export const HUNYUAN_EXCLUDED = [...EU_COUNTRIES, 'GB', 'KR'];

export function ensureDirs() {
  for (const d of [STUDIO_HOME, MODELS_DIR, BIN_DIR, DATA_DIR]) mkdirSync(d, { recursive: true });
}
