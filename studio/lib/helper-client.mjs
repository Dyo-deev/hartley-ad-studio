/** The other side of helpers.mjs: runs on a second computer, takes jobs from a studio, and sends the finished files back. */
import { createReadStream, createWriteStream, mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HELPER_METHODS, codeVersion } from './helpers.mjs';

const wait = (ms, signal) => new Promise((r) => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });

/**
 * info: { name, threads, factor, can }. worker: something with call(method, params, { signal, onProgress }).
 * Runs until `signal` is aborted. Connection problems are retried; a refused key or version ends it with an error.
 */
export async function runHelper({ studio, key, info, worker, folder, signal, log = () => {}, retryMs = 8000, beatMs = 3000 }) {
  const base = studio.replace(/\/+$/, '');
  const call = async (method, path, body, extra = {}) => {
    const file = body instanceof Readable;
    const res = await fetch(base + path, { method, signal: extra.signal, headers: { authorization: `Bearer ${key}`, ...(file ? { 'content-length': String(extra.size) } : { 'content-type': 'application/json' }) }, body: body && !file ? JSON.stringify(body) : body, ...(file ? { duplex: 'half' } : {}) });
    if (extra.raw && res.ok) return res;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `The studio answered ${res.status}.`), { status: res.status });
    return data;
  };

  async function work(id, job) {
    const dir = join(folder, 'jobs', job.job);
    mkdirSync(dir, { recursive: true });
    const at = `id=${id}&job=${job.job}`;
    const stop = new AbortController();
    const end = () => stop.abort();
    signal?.addEventListener('abort', end, { once: true });
    let last = { pct: 0, message: 'Receiving files' };
    let beating = false;
    const beat = setInterval(async () => {
      if (beating) return;
      beating = true;
      try { if ((await call('POST', `/progress?${at}`, last)).cancel) stop.abort(); } catch (e) { if (e.status) stop.abort(); } finally { beating = false; }
    }, beatMs);
    try {
      if (!HELPER_METHODS.includes(job.method)) throw new Error(`Unknown kind of work: ${job.method}`);
      const outs = [];
      const params = {};
      for (const [k, v] of Object.entries(job.params)) {
        if (v && typeof v === 'object' && Number.isInteger(v.in)) {
          params[k] = join(dir, `in-${v.in}${v.ext.replace(/[^.a-z0-9]/gi, '')}`);
          const res = await call('GET', `/file?${at}&n=${v.in}`, undefined, { raw: true, signal: stop.signal });
          await pipeline(Readable.fromWeb(res.body), createWriteStream(params[k]));
        } else if (v && typeof v === 'object' && Number.isInteger(v.out)) {
          params[k] = join(dir, `out-${v.out}${v.ext.replace(/[^.a-z0-9]/gi, '')}`);
          outs.push([v.out, params[k]]);
        } else if (v && typeof v === 'object' && v.workdir) { // kept between jobs, so an interrupted clip can continue here
          params[k] = join(folder, 'work', String(v.workdir).replace(/[^a-f0-9]/g, ''));
          mkdirSync(params[k], { recursive: true });
        } else params[k] = v;
      }
      const result = await worker.call(job.method, params, { signal: stop.signal, onProgress: (m) => { last = { pct: m.pct, message: m.message }; } });
      last = { pct: last.pct, message: 'Sending the result' };
      for (const [n, file] of outs) {
        let size; try { size = statSync(file).size; } catch { continue; }
        await call('PUT', `/file?${at}&n=${n}`, createReadStream(file), { size });
      }
      const clean = Object.fromEntries(Object.entries(result || {}).filter(([, v]) => !(typeof v === 'string' && v.startsWith(dir))));
      await call('POST', `/done?${at}`, { result: clean });
      log(`Finished: ${job.label}`);
    } catch (e) {
      if (signal?.aborted) return; // this program is being closed: saying goodbye gives the job back to the studio
      const cancelled = stop.signal.aborted || !!e.cancelled;
      log(cancelled ? `Stopped: ${job.label}` : `Failed: ${job.label}: ${e.message}`);
      await call('POST', `/done?${at}`, { error: e.message, cancelled }).catch(() => {});
    } finally {
      clearInterval(beat);
      signal?.removeEventListener('abort', end);
      rmSync(dir, { recursive: true, force: true });
    }
  }

  let id = null; let lost = false;
  while (!signal?.aborted) {
    try {
      if (!id) {
        ({ id } = await call('POST', '/hello', { ...info, code: codeVersion() }));
        log(`Connected to ${base}. Waiting for work.`);
        lost = false;
      }
      const job = await call('GET', `/work?id=${id}`, undefined, { signal });
      if (job.job) { log(`Working on: ${job.label}`); await work(id, job); }
    } catch (e) {
      if (signal?.aborted) break;
      if (e.status === 401 || e.status === 409) throw e;
      id = null;
      if (e.status === 410) continue; // the studio was restarted
      if (!lost) log(`The studio at ${base} does not answer (${e.cause?.code || e.message}). Trying again.`);
      lost = true;
      await wait(retryMs, signal);
    }
  }
  if (id) await call('POST', `/bye?id=${id}`).catch(() => {});
}
