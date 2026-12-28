#!/usr/bin/env node
/**
 * Dependency / model verification (safe for CI: only HEAD requests, nothing is downloaded).
 * For every integrated model: the URL still resolves, the size matches the pinned size, a licence is recorded.
 * For every catalogued model: a licence and a reason are recorded. Exits non-zero on any mismatch.
 */
import { CATALOGUED, IMPLEMENTED } from '../studio/lib/registry.mjs';

let bad = 0;
const fail = (m) => { bad++; console.log(`FAIL  ${m}`); };
const sizeOf = async (url) => {
  const r = await fetch(url, { method: 'HEAD', redirect: 'follow', headers: { 'user-agent': 'cloud-ultra-studio-ci' } });
  if (!r.ok) return { status: r.status };
  return { status: r.status, size: Number(r.headers.get('content-length')) || null, linked: r.headers.get('x-linked-size') ? Number(r.headers.get('x-linked-size')) : null };
};
for (const m of IMPLEMENTED) {
  if (!m.license?.name || !m.license?.url) fail(`${m.id}: no licence recorded`);
  const files = m.archive ? [{ path: 'archive', url: m.archive.url, size: m.archive.size }] : m.files;
  for (const f of files) {
    try {
      const r = await sizeOf(f.url);
      const got = r.linked ?? r.size;
      if (r.status !== 200) fail(`${m.id}/${f.path}: HTTP ${r.status}`);
      else if (got && got !== f.size) fail(`${m.id}/${f.path}: size changed upstream (${got} != pinned ${f.size})`);
      else console.log(`ok    ${m.id}/${f.path}`);
    } catch (e) { fail(`${m.id}/${f.path}: ${e.message}`); }
  }
}
for (const c of CATALOGUED) {
  if (!c.license?.name) fail(`${c.id}: no licence recorded`);
  if (!c.why) fail(`${c.id}: no reason recorded`);
}
console.log(bad ? `\n${bad} problem(s).` : `\nAll ${IMPLEMENTED.length} integrated and ${CATALOGUED.length} catalogued entries verified.`);
process.exit(bad ? 1 : 0);
