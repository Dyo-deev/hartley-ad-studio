// Copies the single-thread ffmpeg.wasm core and its module worker into public/.
// The app loads these same-origin files, so it needs no CDN and no API keys.
import { cp, mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'ffmpeg');
// Use the ESM core: the module worker loads it with dynamic import().
const coreSrc = path.join(root, 'node_modules', '@ffmpeg', 'core', 'dist', 'esm');
const ffmpegEsm = path.join(root, 'node_modules', '@ffmpeg', 'ffmpeg', 'dist', 'esm');

async function main() {
  if (!existsSync(coreSrc) || !existsSync(ffmpegEsm)) {
    console.log('[copy-ffmpeg] packages not installed yet; skipping');
    return;
  }
  await mkdir(outDir, { recursive: true });

  // Single-thread core only (never core-mt; SharedArrayBuffer is not needed).
  for (const file of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) {
    const from = path.join(coreSrc, file);
    const to = path.join(outDir, file);
    await cp(from, to);
  }

  // Copy the worker bundle and its relative imports. These are small files.
  await mkdir(path.join(outDir, 'worker'), { recursive: true });
  for (const file of await readdir(ffmpegEsm)) {
    if (file === 'worker.js' || file === 'const.js' || file === 'errors.js' || file === 'utils.js' || file === 'types.js') {
      await cp(path.join(ffmpegEsm, file), path.join(outDir, 'worker', file));
    }
  }

  // Some releases of worker.js resolve shared constants from the package root.
  const workerPath = path.join(outDir, 'worker', 'worker.js');
  let worker = await readFile(workerPath, 'utf8');
  // Keep the worker self-contained: no references to files outside its folder.
  worker = worker.replace(/from "\.\.\/const\.js"/g, 'from "./const.js"');
  const rootConst = path.join(ffmpegEsm, 'const.js');
  if (existsSync(rootConst)) {
    await cp(rootConst, path.join(outDir, 'worker', 'const.js'));
  }
  if (existsSync(path.join(ffmpegEsm, 'const.js'))) {
    // .js files already copied when present.
  }
  await writeFile(workerPath, worker, 'utf8');

  for (const name of ['ffmpeg-core.js', 'ffmpeg-core.wasm', 'worker/worker.js']) {
    const s = await stat(path.join(outDir, name));
    console.log(`[copy-ffmpeg] ${name}: ${(s.size / 1024 / 1024).toFixed(2)} MB`);
  }
}

main().catch((error) => {
  console.error('[copy-ffmpeg] failed:', error);
  process.exit(1);
});
