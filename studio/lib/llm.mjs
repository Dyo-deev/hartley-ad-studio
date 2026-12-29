/** Local language model through llama.cpp's llama-server (MIT). Started on demand, stopped to free memory. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { LLAMA_SERVER, MODELS_DIR } from './config.mjs';
import { procRssMB } from './hardware.mjs';

export const LLM_MODEL = join(MODELS_DIR, 'qwen3-4b-instruct-2507-q4km', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}

export function llmAvailable() { return existsSync(LLAMA_SERVER) && existsSync(LLM_MODEL); }

export class Llm {
  constructor() { this.child = null; this.port = 0; this.starting = null; this.tail = ''; }
  get alive() { return !!this.child && this.child.exitCode === null; }
  rssMB() { return this.alive ? procRssMB(this.child.pid) : 0; }

  async ensure() {
    if (this.alive && this.port && !this.starting) return;
    if (this.starting) return this.starting;
    if (!llmAvailable()) throw new Error('The local language model is not installed (open Models and install "Qwen3 4B" and "llama.cpp").');
    this.starting = (async () => {
      this.port = await freePort();
      const threads = String(Number(process.env.STUDIO_THREADS || 0) || Math.max(1, (await import('node:os')).cpus().length));
      const child = spawn(LLAMA_SERVER, ['-m', LLM_MODEL, '--host', '127.0.0.1', '--port', String(this.port), '-c', '8192', '-np', '1', '-t', threads, '--no-webui'],
        { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LD_LIBRARY_PATH: `${join(LLAMA_SERVER, '..')}:${process.env.LD_LIBRARY_PATH || ''}` } });
      this.child = child;
      this.tail = '';
      const keep = (d) => { this.tail = (this.tail + d).slice(-2000); };
      child.stdout.on('data', keep); child.stderr.on('data', keep);
      child.on('exit', () => { if (this.child === child) this.child = null; });
      const t0 = Date.now();
      for (;;) {
        if (!this.alive) throw new Error(`llama-server exited during start-up: ${this.tail.slice(-300)}`);
        try { const r = await fetch(`http://127.0.0.1:${this.port}/health`); if (r.ok) break; } catch { /* not yet */ }
        if (Date.now() - t0 > 120000) { child.kill('SIGKILL'); throw new Error('llama-server did not become ready within 2 minutes.'); }
        await new Promise((r) => setTimeout(r, 400));
      }
    })();
    try { await this.starting; } finally { this.starting = null; }
  }

  /** Chat completion; with a JSON schema the output is constrained to valid JSON. */
  async chat(messages, { schema, maxTokens = 1500, temperature = 0.7, signal, onProgress } = {}) {
    await this.ensure();
    const body = { messages, max_tokens: maxTokens, temperature, top_p: 0.9, stream: true };
    if (schema) body.response_format = { type: 'json_schema', json_schema: { name: 'out', strict: true, schema } };
    const res = await fetch(`http://127.0.0.1:${this.port}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!res.ok) throw new Error(`Language model error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    let text = ''; let tokens = 0; let buf = '';
    const dec = new TextDecoder();
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const j = JSON.parse(data);
          const d = j.choices?.[0]?.delta?.content;
          if (d) { text += d; tokens += 1; if (tokens % 8 === 0) onProgress?.(Math.min(95, (tokens / maxTokens) * 100), `Writing (${tokens} tokens)`); }
        } catch { /* partial */ }
      }
    }
    return { text, tokens };
  }

  async stop() {
    const c = this.child;
    if (!c) return;
    c.kill('SIGTERM');
    await new Promise((r) => { c.once('exit', r); setTimeout(() => { c.kill('SIGKILL'); r(); }, 3000).unref(); });
    this.child = null;
  }
  evict() { return this.stop(); }
}
