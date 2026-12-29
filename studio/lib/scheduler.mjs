/**
 * Resource manager and job scheduler.
 *
 * - Each AI process (Python worker, language model, FFmpeg) is an "owner" with a measured memory footprint.
 * - A job declares which owner it uses and how much memory that owner will need at peak.
 * - A job starts only when the projected total fits the machine budget. Idle resident models are evicted first
 *   (model switching); if it can never fit, the job fails immediately with the numbers instead of crashing the machine.
 * - Heavy jobs (image, language model, render) run one at a time; light jobs can overlap if memory allows.
 * - A job that names `away` skills may run on a connected helper computer instead (see helpers.mjs). It costs nothing here then.
 */
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

const OWNER_CONCURRENCY = { py: 1, aux: 1, llm: 1, ffmpeg: 2, node: 4 };
const OWNER_NAME = { py: 'AI generator', aux: 'voice and sound worker', llm: 'language model', ffmpeg: 'video encoder' };

export class Scheduler extends EventEmitter {
  /** helperFor(skills, { free }) finds a connected computer for a job, if there is one. */
  constructor({ budgetMB, helperFor = () => null }) {
    super();
    this.budgetMB = budgetMB;
    this.helperFor = helperFor;
    this.owners = new Map(); // name -> { rssMB(), evict() }
    this.queue = [];
    this.running = new Map();
    this.history = [];
    this.ticking = false;
    this.retick = false;
  }

  registerOwner(name, impl) { this.owners.set(name, impl); }

  /** Jobs that run on this computer. */
  #here() { return [...this.running.values()].filter((j) => !j.helper); }
  /** Look at the queue again, for example because a helper computer came or went. */
  poke() { queueMicrotask(() => this.#tick()); }

  #ownerRss(name) { return this.owners.get(name)?.rssMB?.() ?? 0; }
  #activeNeed(name) {
    let n = 0;
    for (const j of this.#here()) if (j.owner === name) n = Math.max(n, j.needMB);
    return n;
  }
  #projected(owner, needMB) {
    let total = 0;
    const names = new Set([...this.owners.keys(), owner]);
    for (const name of names) {
      const cur = Math.max(this.#ownerRss(name), this.#activeNeed(name));
      total += name === owner ? Math.max(this.#ownerRss(name) > 0 && this.#activeNeed(name) === 0 ? 0 : cur, needMB) : cur;
    }
    return total;
  }

  snapshot() {
    const owners = {};
    for (const name of this.owners.keys()) owners[name] = { rssMB: this.#ownerRss(name) };
    return {
      budgetMB: this.budgetMB,
      owners,
      residentMB: Object.values(owners).reduce((a, o) => a + o.rssMB, 0),
      running: [...this.running.values()].map((j) => this.#pub(j)),
      queued: this.queue.map((j) => this.#pub(j)),
    };
  }

  #pub(j) {
    return { id: j.id, kind: j.kind, label: j.label, owner: j.owner, needMB: j.needMB, heavy: j.heavy, state: j.state, waiting: j.waiting || null, pct: j.pct, message: j.message,
      createdAt: j.createdAt, startedAt: j.startedAt || null, project: j.project || null, asset: j.asset || null, helper: j.helper?.name || null };
  }

  /** submit({ kind, label, owner, needMB, heavy, away, run(ctx), project }) -> { id, promise, cancel } */
  submit(spec) {
    const job = { id: randomUUID().slice(0, 8), kind: spec.kind, label: spec.label || spec.kind, owner: spec.owner || 'node', needMB: spec.needMB || 0, heavy: !!spec.heavy,
      run: spec.run, state: 'queued', pct: 0, message: 'Queued', createdAt: Date.now(), controller: new AbortController(), priority: spec.priority || 0, project: spec.project, asset: spec.asset, away: spec.away || null, helper: null };
    job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
    job.promise.catch(() => {}); // callers that don't await must not crash the process
    if (job.needMB > this.budgetMB && !(job.away && this.helperFor(job.away, { free: false }))) {
      const err = new Error(`"${job.label}" needs about ${job.needMB} MB of memory but this machine's budget is ${this.budgetMB} MB. It cannot run here without risking a crash.`);
      err.code = 'INSUFFICIENT_MEMORY';
      job.state = 'failed'; job.error = err.message;
      this.#finish(job, err);
      return { id: job.id, promise: job.promise, cancel: () => {} };
    }
    this.queue.push(job);
    this.queue.sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt);
    this.emit('job', this.#pub(job));
    queueMicrotask(() => this.#tick());
    return { id: job.id, promise: job.promise, cancel: () => this.cancel(job.id) };
  }

  cancel(id) {
    const q = this.queue.findIndex((j) => j.id === id);
    if (q >= 0) {
      const [job] = this.queue.splice(q, 1);
      job.state = 'cancelled'; job.message = 'Cancelled';
      this.#finish(job, Object.assign(new Error('Cancelled.'), { cancelled: true }));
      return true;
    }
    const r = this.running.get(id);
    if (r) { r.controller.abort(); r.message = 'Cancelling'; this.emit('job', this.#pub(r)); return true; }
    return false;
  }

  #finish(job, err, value) {
    this.running.delete(job.id);
    job.finishedAt = Date.now();
    if (err) { if (job.state !== 'cancelled' && job.state !== 'failed') job.state = err.cancelled || job.controller.signal.aborted ? 'cancelled' : 'failed'; job.error = err.message; job.reject(err); }
    else { job.state = 'done'; job.pct = 100; job.resolve(value); }
    this.history.unshift({ ...this.#pub(job), finishedAt: job.finishedAt, error: job.error || null });
    this.history.length = Math.min(this.history.length, 100);
    this.emit('job', { ...this.#pub(job), error: job.error || null });
    queueMicrotask(() => this.#tick());
  }

  async #tick() {
    if (this.ticking) { this.retick = true; return; }
    this.ticking = true;
    try {
      do {
        this.retick = false;
        for (const job of [...this.queue]) {
          const helper = this.#helper(job);
          if (helper) { this.queue.splice(this.queue.indexOf(job), 1); this.#start(job, helper); continue; }
          const reason = await this.#blocker(job);
          if (reason === 'FAIL') continue;
          if (reason) {
            if (job.waiting !== reason) { job.waiting = reason; job.message = reason; this.emit('job', this.#pub(job)); }
            continue;
          }
          this.queue.splice(this.queue.indexOf(job), 1);
          this.#start(job);
        }
      } while (this.retick);
    } finally { this.ticking = false; }
  }

  /** Give the job away if the other computer is faster, or if this one is busy or too small. */
  #helper(job) {
    const h = job.away && this.helperFor(job.away, { free: true });
    return h && (h.faster || job.needMB > this.budgetMB || this.#here().some((j) => j.heavy)) ? h : null;
  }

  async #blocker(job) {
    const running = this.#here();
    if (job.needMB > this.budgetMB) {
      if (this.helperFor(job.away || [], { free: false })) return 'Waiting for the helper computer';
      this.queue.splice(this.queue.indexOf(job), 1);
      job.state = 'failed';
      this.#finish(job, new Error(`"${job.label}" needs about ${job.needMB} MB of memory. This computer cannot offer that, and no helper computer is connected.`));
      return 'FAIL';
    }
    const ownerLimit = OWNER_CONCURRENCY[job.owner] ?? 1;
    if (running.filter((j) => j.owner === job.owner).length >= ownerLimit) {
      const r = running.find((j) => j.owner === job.owner);
      return `Waiting for the ${OWNER_NAME[job.owner] || job.owner} to finish "${r.label}"`;
    }
    if (job.heavy) {
      const h = running.find((j) => j.heavy);
      if (h) return `Waiting for "${h.label}" to finish (jobs that use the whole processor run one at a time)`;
    }
    if (job.needMB > 0) {
      let proj = this.#projected(job.owner, job.needMB);
      if (proj > this.budgetMB) {
        // Model switching: free idle residents belonging to other owners, largest first.
        const idle = [...this.owners.entries()].filter(([name]) => name !== job.owner && this.#activeNeed(name) === 0 && this.#ownerRss(name) > 0)
          .sort((a, b) => this.#ownerRss(b[0]) - this.#ownerRss(a[0]));
        for (const [name, impl] of idle) {
          job.message = `Freeing memory: unloading the ${OWNER_NAME[name] || name}`; this.emit('job', this.#pub(job));
          try { await impl.evict?.(); } catch { /* ignore */ }
          proj = this.#projected(job.owner, job.needMB);
          if (proj <= this.budgetMB) break;
        }
      }
      if (proj > this.budgetMB) {
        if (running.length === 0) {
          this.queue.splice(this.queue.indexOf(job), 1);
          const err = Object.assign(new Error(`Not enough memory for "${job.label}": it needs about ${job.needMB} MB, the budget is ${this.budgetMB} MB and ${Math.round(proj - job.needMB)} MB is held by other processes.`), { code: 'INSUFFICIENT_MEMORY' });
          job.state = 'failed';
          this.#finish(job, err);
          return 'FAIL';
        }
        return `Waiting for memory: needs ${job.needMB} MB, ${Math.max(0, this.budgetMB - Math.round(proj - job.needMB))} MB free (running: ${running.map((j) => j.label).join(', ')})`;
      }
    }
    return null;
  }

  #start(job, helper = null) {
    job.state = 'running'; job.waiting = null; job.startedAt = Date.now(); job.message = helper ? `Sending to ${helper.name}` : 'Starting'; job.helper = helper;
    this.running.set(job.id, job);
    this.emit('job', this.#pub(job));
    const ctx = {
      helper, label: job.label,
      signal: job.controller.signal,
      progress: (pct, message) => { job.pct = pct ?? job.pct; job.message = message || job.message; this.emit('job', this.#pub(job)); },
    };
    const failed = (e) => {
      if (!e.helperLost || job.controller.signal.aborted) return this.#finish(job, e);
      // The helper computer went away: do it again, here or on another one.
      this.running.delete(job.id);
      Object.assign(job, { state: 'queued', helper: null, pct: 0, message: e.message });
      this.queue.unshift(job);
      this.emit('job', this.#pub(job));
      return this.poke();
    };
    Promise.resolve().then(() => job.run(ctx)).then((v) => this.#finish(job, null, v), failed);
  }
}
