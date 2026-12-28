#!/usr/bin/env node
/**
 * One-command setup for the local studio engine (no accounts, no API keys, no paid services):
 *   node scripts/studio-setup.mjs [--no-models] [--no-python]
 * 1. creates a Python virtual environment in STUDIO_HOME/venv and installs studio/requirements.txt (CPU PyTorch)
 * 2. downloads every essential model from the registry with SHA-256 verification (resumable: finished files are kept)
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT, STUDIO_HOME, ensureDirs } from '../studio/lib/config.mjs';
import { IMPLEMENTED } from '../studio/lib/registry.mjs';
import * as models from '../studio/lib/installer.mjs';

const { values } = parseArgs({ options: { 'no-models': { type: 'boolean', default: false }, 'no-python': { type: 'boolean', default: false } } });
ensureDirs();
console.log(`Studio home: ${STUDIO_HOME}`);

if (!values['no-python']) {
  const venv = join(STUDIO_HOME, 'venv');
  const py = join(venv, 'bin', 'python');
  if (!existsSync(py)) {
    console.log('Creating Python virtual environment...');
    const r = spawnSync(process.env.PYTHON || 'python3', ['-m', 'venv', venv], { stdio: 'inherit' });
    if (r.status !== 0) { console.error('Could not create the virtual environment. Install Python 3.10+ with venv support.'); process.exit(1); }
  }
  console.log('Installing Python packages (PyTorch CPU build is large; this can take a few minutes)...');
  const r = spawnSync(py, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', join(REPO_ROOT, 'studio', 'requirements.txt')], { stdio: 'inherit' });
  if (r.status !== 0) { console.error('pip install failed.'); process.exit(1); }
}

if (!values['no-models']) {
  for (const m of IMPLEMENTED.filter((x) => x.essential)) {
    const d = models.describe(m);
    if (d.status === 'installed' || d.status === 'verified') { console.log(`ok       ${m.id}`); continue; }
    process.stdout.write(`download ${m.id} (${d.sizeMB} MB) ... `);
    let last = 0;
    await models.install(m.id, { onProgress: (p) => { if (p.pct - last >= 10) { last = p.pct; process.stdout.write(`${Math.round(p.pct)}% `); } } });
    console.log('done');
  }
}
console.log('\nSetup complete. Start the studio with: npm run studio   (then open http://127.0.0.1:4100)');
