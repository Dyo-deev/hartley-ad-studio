import { execFile } from 'node:child_process';
import { readFileSync, statfsSync, existsSync } from 'node:fs';
import { cpus, loadavg, totalmem, freemem, platform, arch, release } from 'node:os';
import { promisify } from 'node:util';
import { STUDIO_HOME } from './config.mjs';

const exec = promisify(execFile);

function readInt(path) {
  try {
    const t = readFileSync(path, 'utf8').trim();
    return t === 'max' ? null : Number(t);
  } catch { return null; }
}

function meminfo() {
  const out = {};
  try {
    for (const line of readFileSync('/proc/meminfo', 'utf8').split('\n')) {
      const m = line.match(/^(\w+):\s+(\d+)/);
      if (m) out[m[1]] = Number(m[2]) / 1024; // MB
    }
  } catch { /* not linux */ }
  return out;
}

/** Memory limit the process may really use: the smaller of the machine and any container limit. */
export function memoryLimitMB() {
  const mi = meminfo();
  const total = mi.MemTotal || totalmem() / 1048576;
  const cg = readInt('/sys/fs/cgroup/memory.max') ?? readInt('/sys/fs/cgroup/memory/memory.limit_in_bytes');
  const cgMB = cg && cg < 1e15 ? cg / 1048576 : null;
  return Math.round(cgMB ? Math.min(total, cgMB) : total);
}

export function cpuLimit() {
  const n = cpus().length;
  try {
    const [q, p] = readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(' ');
    if (q !== 'max') return Math.max(1, Math.round((Number(q) / Number(p)) * 10) / 10);
  } catch { /* none */ }
  return n;
}

async function gpus() {
  try {
    const { stdout } = await exec('nvidia-smi', ['--query-gpu=name,memory.total,memory.used,driver_version', '--format=csv,noheader,nounits'], { timeout: 4000 });
    return stdout.trim().split('\n').filter(Boolean).map((l) => {
      const [name, total, used, driver] = l.split(',').map((s) => s.trim());
      return { vendor: 'NVIDIA', name, vramMB: Number(total), vramUsedMB: Number(used), driver };
    });
  } catch { return []; }
}

let lastStat = null;
function cpuPercent() {
  try {
    const line = readFileSync('/proc/stat', 'utf8').split('\n')[0].split(/\s+/).slice(1).map(Number);
    const idle = line[3] + (line[4] || 0);
    const total = line.reduce((a, b) => a + b, 0);
    const prev = lastStat;
    lastStat = { idle, total };
    if (!prev) return null;
    const dt = total - prev.total;
    return dt > 0 ? Math.round((1 - (idle - prev.idle) / dt) * 1000) / 10 : null;
  } catch { return null; }
}

export function procRssMB(pid) {
  try {
    const m = readFileSync(`/proc/${pid}/status`, 'utf8').match(/VmRSS:\s+(\d+)/);
    return m ? Math.round(Number(m[1]) / 1024) : 0;
  } catch { return 0; }
}

/**
 * Memory that only this process holds. Model files that are read through memory mapping (the video model) are left out:
 * the system drops those pages whenever something else needs the space.
 */
export function procPrivateMB(pid) {
  try {
    const t = readFileSync(`/proc/${pid}/status`, 'utf8');
    const kb = (k) => Number((t.match(new RegExp(`${k}:\\s+(\\d+)`)) || [])[1] || 0);
    const own = kb('RssAnon') + kb('RssShmem');
    return Math.round((own || kb('VmRSS')) / 1024);
  } catch { return 0; }
}

export async function detect() {
  const c = cpus();
  const mi = meminfo();
  let disk = null;
  try {
    const s = statfsSync(existsSync(STUDIO_HOME) ? STUDIO_HOME : '/');
    disk = { freeGB: Math.round((s.bavail * s.bsize) / 1e8) / 10, totalGB: Math.round((s.blocks * s.bsize) / 1e8) / 10 };
  } catch { /* ignore */ }
  const g = await gpus();
  const flags = (() => { try { return readFileSync('/proc/cpuinfo', 'utf8').match(/^flags\s*:(.*)$/m)?.[1] || ''; } catch { return ''; } })();
  return {
    platform: `${platform()} ${release()} ${arch()}`,
    cpu: { model: c[0]?.model?.trim() || 'unknown', threads: c.length, limit: cpuLimit(), avx2: /\bavx2\b/.test(flags), avx512: /\bavx512f\b/.test(flags) },
    memory: { totalMB: Math.round(mi.MemTotal || totalmem() / 1048576), limitMB: memoryLimitMB(), availableMB: Math.round(mi.MemAvailable || freemem() / 1048576), swapMB: Math.round(mi.SwapTotal || 0) },
    gpus: g,
    cuda: g.length > 0,
    disk,
  };
}

export async function usage() {
  const mi = meminfo();
  return {
    cpuPercent: cpuPercent(),
    load: loadavg().map((x) => Math.round(x * 100) / 100),
    memoryUsedMB: Math.round((mi.MemTotal || 0) - (mi.MemAvailable || 0)),
    memoryAvailableMB: Math.round(mi.MemAvailable || freemem() / 1048576),
    gpus: await gpus(),
    time: Date.now(),
  };
}
