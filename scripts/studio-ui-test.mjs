#!/usr/bin/env node
/**
 * Uses the interface like a person, on a desktop and on a phone screen: writes, uploads, edits, exports, reloads, deletes.
 * It starts its own studio with an empty data folder, so nothing of yours is touched. No AI model is needed, only the
 * Python packages and FFmpeg: the scenes of the test video are uploaded clips.
 *
 *   npm run build
 *   npm i --no-save playwright-core && npx playwright-core install chromium-headless-shell
 *   npm run studio:ui-test                 (or: -- desktop, -- phone)
 *
 * CHROMIUM_PATH chooses another browser. Pictures of failed steps are kept in the folder shown at the end.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DIST_DIR, FFMPEG, FFPROBE, REPO_ROOT } from '../studio/lib/config.mjs';

const VIEWS = { desktop: { viewport: { width: 1366, height: 860 } }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
const wanted = process.argv.slice(2).filter((v) => VIEWS[v]);

if (!wanted.length) { // both, side by side, each with its own studio
  const codes = await Promise.all(Object.keys(VIEWS).map((v) => new Promise((done) => {
    let out = ''; const c = spawn(process.execPath, [process.argv[1], v], { stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('exit', (code) => { console.log(`\n== ${v}\n${out.trimEnd()}`); done(code); });
  })));
  process.exit(codes.some(Boolean) ? 1 : 0);
}

const view = wanted[0];
if (!existsSync(join(DIST_DIR, 'index.html'))) { console.error('Build the interface first: npm run build'); process.exit(1); }
const { chromium } = await import('playwright-core').catch(() => { console.error('This test needs a browser driver: npm i --no-save playwright-core && npx playwright-core install chromium-headless-shell'); process.exit(1); });

// ------------------------------------------------------------------------------------------------ own studio, own files
const dir = mkdtempSync(join(tmpdir(), `studio-ui-${view}-`));
const files = join(dir, 'files'); mkdirSync(files);
const port = view === 'phone' ? 4181 : 4180; // (browsers refuse some ports, such as 4190)
const url = `http://127.0.0.1:${port}`;
const ff = (...a) => execFileSync(FFMPEG, ['-v', 'error', '-y', ...a]);
ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=3', '-f', 'lavfi', '-i', 'sine=f=440:d=3', '-shortest', '-pix_fmt', 'yuv420p', join(files, 'harbour.mp4'));
ff('-f', 'lavfi', '-i', 'sine=f=330:d=3', join(files, 'tune.mp3'));
writeFileSync(join(files, 'broken.png'), 'this is not a picture');
const server = spawn(process.execPath, [join(REPO_ROOT, 'studio', 'server.mjs')], { env: { ...process.env, STUDIO_PORT: String(port), STUDIO_HOST: '127.0.0.1', STUDIO_DATA: join(dir, 'data'), STUDIO_HELPER_PORT: String(port + 100) }, stdio: 'ignore' });
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const api = async (path, method = 'GET', body) => (await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
const until = async (fn, what, seconds = 20) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(250)) { const v = await fn().catch(() => null); if (v) return v; } throw new Error(`waited too long: ${what}`); };

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
const page = await (await browser.newContext(VIEWS[view])).newPage();
page.setDefaultTimeout(10000);
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)));

const btn = (name, exact = true) => page.getByRole('button', { name, exact });
const dialog = () => page.locator('dialog[open]').last();
const go = async (hash) => { await page.evaluate((h) => { window.location.hash = h; }, hash); await page.locator('.cu h1').first().waitFor(); };
const upload = async (press, file) => { const [c] = await Promise.all([page.waitForEvent('filechooser'), press()]); await c.setFiles(join(files, file)); };
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); };
let failed = 0; let pid = '';
const project = () => api(`/projects/${pid}`);
const step = async (name, run) => {
  try { const more = await run(); console.log(`PASS  ${name}${more ? `  (${more})` : ''}`); }
  catch (e) { failed += 1; console.log(`FAIL  ${name}: ${e.message.split('\n')[0]}`); await page.screenshot({ path: join(dir, `failed-${failed}.png`) }).catch(() => {}); await page.reload().catch(() => {}); }
};

// ------------------------------------------------------------------------------------------------ what a person does
try {
  await until(() => api('/options'), 'the studio starts');
  await page.goto(url); await page.locator('.cu h1').first().waitFor();

  await step('every page opens, fits the screen and logs no error', async () => {
    const pages = ['/', '/new', '/text-to-video', '/image-to-video', '/projects', '/library/clips', '/library/pictures', '/library/sounds', '/library/characters', '/models', '/settings'];
    for (const p of pages) {
      await go(p); await wait(250);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (wide > 1) throw new Error(`${p} is ${wide} pixels too wide`);
    }
    equal(errors, [], 'errors in the browser');
    return `${pages.length} pages`;
  });

  await step('a new empty video', async () => {
    await go('/new');
    if (!(await btn('Start empty').isDisabled())) throw new Error('"Start empty" works without an idea');
    await page.getByLabel('What is your video about?').fill('How bread is made in a small village');
    await btn('Start empty').click(); await page.waitForURL(/#\/p\/p_[a-f0-9]{8}/);
    [pid] = page.url().match(/p_[a-f0-9]{8}/);
  });

  await step('title and narration are saved and survive a reload', async () => {
    await go(`/p/${pid}/script`);
    await page.getByLabel('Title').fill('Village bread'); await btn('Save').first().click(); await page.getByRole('heading', { name: 'Village bread' }).waitFor();
    await page.getByLabel('Narration of scene 1').fill('Every morning at four, the oven wakes up.'); await btn('Save').click();
    await until(async () => (await project()).plan.scenes[0].narration.startsWith('Every morning'), 'the narration is saved');
    await page.reload(); await page.getByLabel('Narration of scene 1').waitFor();
    equal(await page.getByLabel('Narration of scene 1').inputValue(), 'Every morning at four, the oven wakes up.', 'narration');
    await page.getByLabel('Narration of scene 1').fill(''); await btn('Save').click();
    await until(async () => !(await project()).plan.scenes[0].narration, 'the narration is removed');
  });

  await step('scenes: add, describe, move, copy, delete', async () => {
    await go(`/p/${pid}/scenes`);
    await btn('Add a scene').click(); await until(async () => (await project()).plan.scenes.length === 2, 'second scene');
    await page.getByLabel('What we see').nth(1).fill('A baker shapes a loaf'); await btn('Save changes').click();
    await until(async () => (await project()).plan.scenes[1].visual === 'A baker shapes a loaf', 'the description is saved');
    const second = (await project()).plan.scenes[1].id;
    await btn('Move earlier').nth(1).click(); await until(async () => (await project()).plan.scenes[0].id === second, 'moved');
    await btn('Copy scene').first().click(); await until(async () => (await project()).plan.scenes.length === 3, 'copied');
    await btn('Delete scene').nth(1).click(); await dialog().getByRole('button', { name: 'Delete scene' }).click(); await until(async () => (await project()).plan.scenes.length === 2, 'deleted');
  });

  await step('scenes: use an uploaded clip', async () => {
    await go(`/p/${pid}/scenes`);
    await page.getByRole('radio', { name: 'My clip' }).first().click(); await upload(() => dialog().getByRole('button', { name: 'Upload a clip' }).click(), 'harbour.mp4');
    await until(async () => (await project()).plan.scenes[0].motion?.path, 'the first scene has a clip', 240);
    await page.getByRole('radio', { name: 'My clip' }).nth(1).click(); await dialog().locator('.pick').first().click();
    await until(async () => (await project()).plan.scenes.every((s) => s.motion?.path), 'the second scene has a clip', 240);
  });

  await step('characters: unsaved text survives news about something else', async () => {
    await go(`/p/${pid}/characters`);
    await btn('Add a character').click(); await page.locator('.char h3', { hasText: 'New character' }).waitFor();
    const card = page.locator('.char'); await card.getByLabel('Name').fill('Rosa'); await btn('Save changes').click(); await page.locator('.char h3', { hasText: 'Rosa' }).waitFor();
    const looks = card.getByLabel('Looks, the same in every scene'); const place = page.locator('.char-row').first().getByLabel('Description');
    await looks.fill('about 50 years old, short grey hair'); await place.fill('A small stone bakery');
    await api(`/projects/${pid}/plan`, 'PATCH', { logline: 'changed somewhere else' }); await wait(1200);
    equal([await looks.inputValue(), await place.inputValue()], ['about 50 years old, short grey hair', 'A small stone bakery'], 'unsaved text');
  });

  await step('library: a broken file is refused, a sound is added, renamed and deleted', async () => {
    const before = errors.length;
    await go('/library/pictures'); await upload(() => btn('Upload a picture').click(), 'broken.png'); await page.getByRole('alert').filter({ hasText: 'JPEG, PNG or WebP' }).waitFor();
    errors.splice(before); // the browser logs the refused upload itself
    await go('/library/sounds'); await upload(() => btn('Upload a sound').click(), 'tune.mp3'); await dialog().getByLabel('Name').fill('Kitchen tune'); await dialog().getByLabel('Name').blur();
    await until(async () => (await api('/assets')).assets.some((a) => a.name === 'Kitchen tune'), 'renamed');
    await dialog().getByRole('button', { name: 'Delete' }).click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await until(async () => (await api('/assets')).assets.every((a) => a.kind !== 'audio'), 'deleted');
  });

  await step('timeline: a shorter clip and a title are saved', async () => {
    await api(`/projects/${pid}/assemble`, 'POST', {}); await go(`/p/${pid}/timeline`);
    await page.locator('.clip-blk.k-video').first().click(); const was = (await project()).timeline.tracks.video[0].duration;
    await page.getByLabel(/^Length:/).focus(); for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
    await btn('Add text').click(); await page.getByRole('textbox', { name: 'Text', exact: true }).fill('Fresh at six'); await btn('Save').first().click();
    const t = await until(async () => { const x = (await project()).timeline; return x.tracks.text.length ? x : null; }, 'saved');
    if (!(t.tracks.video[0].duration < was - 0.3)) throw new Error(`the length stayed ${t.tracks.video[0].duration} s`);
    await page.reload(); await page.locator('.clip-blk.k-text').first().waitFor();
    return `${was} to ${t.tracks.video[0].duration} s`;
  });

  await step('export: a file with the right size is made', async () => {
    await go(`/p/${pid}/export`); await page.getByLabel('Format').selectOption('draft'); await btn('Export MP4').click();
    const r = await until(async () => (await project()).renders[0], 'the export', 240);
    await page.locator('video').first().waitFor();
    const file = join(dir, 'data', 'projects', pid, r.path);
    const [w, h, len] = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'csv=p=0', file]).toString().split(/[\n,]/);
    equal([Number(w), Number(h), Math.abs(Number(len) - r.duration) < 0.2], [540, 960, true], 'size and length');
    return `${w}x${h}, ${Number(len).toFixed(1)} s`;
  });

  await step('projects: delete after a question', async () => {
    await go('/projects'); await btn('Delete Village bread').click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
    equal((await api('/projects')).projects.length, 1, 'still there after "Cancel"');
    await btn('Delete Village bread').click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Delete project' }).click();
    await until(async () => !(await api('/projects')).projects.length, 'deleted');
  });

  if (errors.length) { failed += 1; console.log(`FAIL  errors in the browser: ${errors.join(' | ')}`); }
} catch (e) { failed += 1; console.log(`FAIL  ${e.message.split('\n')[0]}`); }

await browser.close();
server.kill(); await new Promise((r) => { server.once('exit', r); setTimeout(r, 5000).unref(); });
if (failed) console.log(`${failed} failed. Pictures: ${dir}`); else rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
