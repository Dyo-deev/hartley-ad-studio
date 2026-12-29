/** Bridge to the long-lived Python AI worker (JSON lines over stdin/stdout). */
import { spawn } from 'node:child_process';
import { FFMPEG, PY_DIR, PYTHON, STUDIO_HOME } from './config.mjs';
import { procPrivateMB } from './hardware.mjs';

export class PyWorker {
  constructor() {
    this.child = null;
    this.ready = null;
    this.pending = new Map();
    this.nextId = 1;
    this.stderrTail = '';
    this.threads = Number(process.env.STUDIO_THREADS || 0) || undefined;
  }

  get pid() { return this.child?.pid; }
  get alive() { return !!this.child && this.child.exitCode === null && !this.child.killed; }
  rssMB() { return this.alive ? procPrivateMB(this.child.pid) : 0; }

  async ensure() {
    if (this.alive && this.ready) return this.ready;
    this.stderrTail = '';
    const env = { ...process.env, STUDIO_HOME, FFMPEG_PATH: FFMPEG, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', TOKENIZERS_PARALLELISM: 'false', PYTHONUNBUFFERED: '1',
      GLIBC_TUNABLES: process.env.GLIBC_TUNABLES || 'glibc.malloc.hugetlb=1' }; // large memory pages: the video model ran about 20 % faster with them
    if (this.threads) env.STUDIO_THREADS = String(this.threads);
    const child = spawn(PYTHON, ['-I', `${PY_DIR}/worker.py`], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (line.trim()) this.#onLine(line);
      }
    });
    child.stderr.on('data', (d) => { this.stderrTail = (this.stderrTail + d).slice(-3000); });
    child.on('exit', (code, signal) => {
      const why = signal === 'SIGKILL'
        ? 'The AI worker was killed by the system, almost certainly because the machine ran out of memory.'
        : `The AI worker stopped unexpectedly (${signal || `exit ${code}`}). ${this.stderrTail.split('\n').slice(-3).join(' ').slice(0, 300)}`;
      for (const [, p] of this.pending) p.reject(Object.assign(new Error(p.expected ? 'The AI worker was stopped.' : why), { workerDied: true }));
      this.pending.clear();
      if (this.child === child) { this.child = null; this.ready = null; }
    });
    child.on('error', (e) => { for (const [, p] of this.pending) p.reject(e); this.pending.clear(); });
    this.ready = new Promise((resolve, reject) => {
      this.onReady = resolve;
      child.once('exit', () => reject(new Error(`AI worker failed to start. ${this.stderrTail.slice(-400)}`)));
      setTimeout(() => reject(new Error('AI worker did not start within 60 s.')), 60000).unref();
    });
    return this.ready;
  }

  #onLine(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.type === 'ready') { this.onReady?.(m); return; }
    const p = this.pending.get(m.id);
    if (!p) return;
    if (m.type === 'progress') p.onProgress?.(m);
    else if (m.type === 'result') { this.pending.delete(m.id); p.resolve(m.result); }
    else if (m.type === 'error') { this.pending.delete(m.id); p.reject(Object.assign(new Error(m.error), { trace: m.trace, cancelled: !!m.cancelled })); }
  }

  async call(method, params = {}, { onProgress, signal } = {}) {
    await this.ensure();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, onProgress };
      this.pending.set(id, entry);
      const abort = () => { try { this.child?.stdin.write(`${JSON.stringify({ cancel: true })}\n`); } catch { /* ignore */ } };
      if (signal) {
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      }
      this.child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }

  /** Free model memory. If the process is still large afterwards, stop it; it restarts on the next call. */
  async evict() {
    if (!this.alive) return;
    try { await this.call('unload', {}); } catch { /* ignore */ }
    if (this.rssMB() > 500) await this.stop();
  }

  async stop() {
    const c = this.child;
    if (!c) return;
    for (const [, p] of this.pending) p.expected = true;
    c.kill('SIGTERM');
    await new Promise((r) => { c.once('exit', r); setTimeout(() => { c.kill('SIGKILL'); r(); }, 4000).unref(); });
  }
}
