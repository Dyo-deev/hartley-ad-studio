import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Scheduler } from '../lib/scheduler.mjs';
import { buildAss, chunkWords } from '../lib/captions.mjs';
import { buildTimeline, relayout, sanitizeTimeline } from '../lib/timeline.mjs';
import { buildGraph, PRESETS } from '../lib/render.mjs';
import { faceForward, makeBrief, normalizePlan, outline, planFromTemplate, scenesFor, scriptScenes, shareOut, wholeSentences } from '../lib/director.mjs';
import { scenePrompt } from '../lib/prompts.mjs';
import { MODES, getMode, describeVoice, sceneCountFor, KOKORO_VOICES } from '../lib/modes.mjs';
import { CATALOGUED, IMPLEMENTED, territoryBlock, byId } from '../lib/registry.mjs';
import { Store } from '../lib/store.mjs';
import { list as listModels } from '../lib/installer.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('17 production modes, each with an arc, look and cameras', () => {
  assert.equal(MODES.length, 17);
  for (const m of MODES) { assert.ok(m.arc.length >= 5, m.id); assert.ok(m.look && m.cameras.length >= 3 && m.sceneSec > 0, m.id); }
  assert.throws(() => getMode('nonsense'));
});

test('voice metadata is derived from real Kokoro ids', () => {
  assert.equal(KOKORO_VOICES.length, 54);
  assert.deepEqual(describeVoice('bf_emma'), { id: 'bf_emma', name: 'Emma', gender: 'female', accent: 'British English', lang: 'en-gb', english: true });
  assert.equal(describeVoice('zm_yunxi').lang, 'cmn');
});

test('HunyuanVideo is blocked in GB, EU and KR but not elsewhere (licence territory)', () => {
  const h = byId('hunyuanvideo');
  for (const c of ['GB', 'FR', 'DE', 'KR']) assert.ok(territoryBlock(h, c), c);
  assert.equal(territoryBlock(h, 'US'), null);
  const gb = listModels({ country: 'GB' }).find((m) => m.id === 'hunyuanvideo');
  assert.equal(gb.status, 'blocked');
  assert.equal(listModels({ country: 'US' }).find((m) => m.id === 'hunyuanvideo').status, 'not-integrated');
});

test('catalogued models are never selectable; implemented ones carry checksums and licences', () => {
  for (const c of CATALOGUED) assert.ok(c.why || c.restrictions, c.id);
  for (const m of listModels({}).filter((x) => x.integration === 'catalogued')) assert.equal(m.available, false);
  for (const m of IMPLEMENTED) {
    assert.ok(m.license?.name && m.license.url, m.id);
    for (const f of m.files) assert.match(f.sha256, /^[0-9a-f]{64}$/, `${m.id}/${f.path}`);
    if (m.archive) assert.match(m.archive.sha256, /^[0-9a-f]{64}$/);
  }
});

test('scheduler: heavy jobs run one at a time, in order, and memory-hungry owners evict idle ones', async () => {
  const s = new Scheduler({ budgetMB: 6900 });
  let py = 0; let llm = 3600; let evicted = 0; const order = [];
  s.registerOwner('py', { rssMB: () => py, evict: async () => { py = 0; } });
  s.registerOwner('llm', { rssMB: () => llm, evict: async () => { llm = 0; evicted++; } });
  const mk = (label) => s.submit({ kind: 'image', label, owner: 'py', needMB: 5800, heavy: true, run: async () => { py = 5800; order.push(`start ${label}`); await sleep(30); order.push(`end ${label}`); return label; } });
  const [a, b] = [mk('A'), mk('B')];
  assert.deepEqual(await Promise.all([a.promise, b.promise]), ['A', 'B']);
  assert.deepEqual(order, ['start A', 'end A', 'start B', 'end B']);
  assert.equal(evicted, 1, 'the idle language model was unloaded to make room');
});

test('scheduler: a job that can never fit fails immediately with the numbers; cancel works', async () => {
  const s = new Scheduler({ budgetMB: 6900 });
  const big = s.submit({ kind: 'x', label: 'huge', owner: 'py', needMB: 9000, run: async () => 1 });
  await assert.rejects(big.promise, (e) => e.code === 'INSUFFICIENT_MEMORY' && /9000/.test(e.message) && /6900/.test(e.message));
  const run = s.submit({ kind: 'x', label: 'long', owner: 'py', needMB: 10, heavy: true, run: async (ctx) => { await new Promise((_, rej) => ctx.signal.addEventListener('abort', () => rej(Object.assign(new Error('Cancelled.'), { cancelled: true })))); } });
  const queued = s.submit({ kind: 'x', label: 'second', owner: 'py', needMB: 10, heavy: true, run: async () => 2 });
  await sleep(20);
  assert.ok(s.snapshot().queued[0].waiting.includes('long'), 'queued job explains what it waits for');
  s.cancel(run.id);
  await assert.rejects(run.promise);
  assert.equal(await queued.promise, 2);
});

test('captions: chunks break on punctuation and length; ASS has one event per word in word-pop', () => {
  const words = 'She never told anyone what she found. Not a single soul'.split(' ').map((w, i) => ({ w, start: i * 0.3, end: i * 0.3 + 0.28 }));
  const chunks = chunkWords(words);
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((c) => c.length <= 4));
  const ass = buildAss([{ words }], { style: 'word-pop' });
  assert.equal(ass.split('\n').filter((l) => l.startsWith('Dialogue:')).length, words.length);
  assert.match(ass, /PlayResX: 1080/);
  assert.match(buildAss([{ words }], { style: 'karaoke' }), /\\kf/);
});

function demoProject() {
  const brief = makeBrief({ idea: 'A lighthouse keeper finds a bottle', mode: 'mystery', durationSec: 20 });
  const plan = planFromTemplate(brief);
  plan.scenes.forEach((s, i) => {
    s.image = { path: `assets/scenes/${s.id}/image.png` };
    s.motion = { path: `assets/scenes/${s.id}/motion.mp4` };
    s.audio = { voicePath: `assets/scenes/${s.id}/voice.wav`, voiceSeconds: 3, lead: 0.3, sceneSeconds: 4 + i * 0.5, words: [{ w: 'Hello', start: 0, end: 0.4 }, { w: 'there', start: 0.4, end: 0.8 }], sfx: i === 0 ? [{ name: 'rain', path: 'assets/scenes/s1/sfx-rain.wav', seconds: 3 }] : [] };
  });
  plan.music.path = 'assets/audio/music.wav';
  return { id: 'p_00000000', brief, plan, timeline: null };
}

test('timeline: clips laid out back to back minus transition overlap; audio and captions follow their scene', () => {
  const p = demoProject();
  const tl = buildTimeline(p);
  const v = tl.tracks.video;
  assert.equal(v[0].start, 0);
  assert.ok(Math.abs(v[1].start - (v[0].duration - 0.3)) < 1e-9);
  assert.ok(Math.abs(tl.duration - (v.reduce((a, c) => a + c.duration, 0) - 0.3 * (v.length - 1))) < 1e-9);
  assert.equal(tl.tracks.voice[1].start, v[1].start + 0.3);
  // trimming scene 1 shifts everything after it, voices stay glued to their scene
  v[0].duration = 2;
  relayout(tl);
  assert.ok(Math.abs(tl.tracks.voice[1].start - (tl.tracks.video[1].start + 0.3)) < 1e-9);
  assert.equal(tl.tracks.music[0].duration, tl.duration);
});

test('timeline editor input is sanitised: unknown clips dropped, ranges clamped, caption words keep their timing', () => {
  const p = demoProject();
  const cur = buildTimeline(p);
  const input = JSON.parse(JSON.stringify(cur));
  input.tracks.video[1].speed = 99; input.tracks.video[1].duration = -5; input.tracks.video[1].transitionIn = { type: 'evil', duration: 2 };
  input.tracks.video.push({ id: 'hacked', sceneId: 's1', duration: 5 });
  input.tracks.captions[0].words[0].w = 'Changed';
  input.settings.loudness = 5;
  const out = sanitizeTimeline(input, cur, p);
  assert.equal(out.tracks.video.length, cur.tracks.video.length);
  assert.equal(out.tracks.video[1].speed, 4);
  assert.equal(out.tracks.video[1].duration, 0.5);
  assert.equal(out.tracks.video[1].transitionIn, null);
  assert.equal(out.tracks.captions[0].words[0].w, 'Changed');
  assert.equal(out.tracks.captions[0].words[0].start, 0);
  assert.equal(out.settings.loudness, -8);
});

test('render graph: xfade offsets, ass burn-in, voice ducking the music, loudnorm and limiter', () => {
  const p = demoProject();
  const tl = buildTimeline(p);
  const g = buildGraph(tl, p, { preset: PRESETS.tiktok, assetPath: (r) => `/x/${r}`, assFile: '/tmp/c.ass', fontsDir: '/fonts' });
  const text = g.filters.join(';');
  assert.match(text, /xfade=transition=fade:duration=0\.300:offset=/);
  assert.match(text, /ass=\/tmp\/c\.ass:fontsdir=\/fonts/);
  assert.match(text, /sidechaincompress/);
  assert.match(text, /loudnorm=I=-14/);
  assert.match(text, /alimiter/);
  for (const line of g.filters.filter((l) => /^\[\d+:v\]/.test(l))) assert.match(line, /fps=30\[v\d+\]$/, 'each clip ends with a constant frame rate so xfade accepts it');
  assert.equal(g.vout, 'vfinal');
  assert.equal(g.aout, 'afinal');
  assert.ok(Math.abs(g.total - tl.duration) < 1e-6);
  const first = text.match(/xfade=[^\[]*offset=([\d.]+)/);
  assert.ok(Math.abs(Number(first[1]) - (tl.tracks.video[0].duration - 0.3)) < 1e-3);
});

test('director: plans are normalised (enums, word limits, ids, no repeated or static camera)', () => {
  const brief = makeBrief({ idea: 'A test idea', mode: 'horror', durationSec: 20 });
  const raw = { title: 'T', logline: 'L', characters: [{ name: 'Ann', role: 'x', gender: 'female', appearance: 'a', wardrobe: 'b' }], locations: [{ name: 'Hall', description: 'A hall at night', lighting: 'dim', timeOfDay: 'midday', weather: 'indoors' }],
    music: 'bogus', scenes: Array.from({ length: 4 }, () => ({ beat: 'b', narration: Array(80).fill('word').join(' '), visual: 'v', location: 'hall', characters: ['ann', 'ghost'], shot: 'weird', camera: 'static', lighting: 'l', sfx: ['rain', 'nope'] })) };
  const plan = normalizePlan(raw, brief, 'llm');
  assert.equal(plan.locations[0].timeOfDay, 'night', 'night story is not shot at midday');
  assert.equal(plan.music.style, getMode('horror').music);
  for (const [i, s] of plan.scenes.entries()) {
    assert.ok(s.narration.split(' ').length <= 16);
    assert.equal(s.shot, 'medium shot');
    assert.ok(s.sfx.length <= 2 && !s.sfx.includes('nope'));
    assert.deepEqual(s.characterIds, ['c1']);
    assert.notEqual(s.camera, 'static');
    if (i) assert.notEqual(s.camera, plan.scenes[i - 1].camera);
  }
});

test('director: no sentence is cut in half', () => {
  assert.equal(wholeSentences('The dough does not need to be rushed. It just needs to rest for a while.', 11), 'The dough does not need to be rushed.');
  assert.equal(wholeSentences('Short. And sweet.', 11), 'Short. And sweet.');
  assert.equal(wholeSentences('When the last boat had left the harbour, nobody was there to see how the old man lit his lamp again', 10), 'When the last boat had left the harbour.');
  assert.equal(wholeSentences('朝の港は静かです。', 5), '朝の港は静かです。');
});

test('director: the author\'s own words are spoken exactly as written, whoever plans the scenes', () => {
  const script = 'Every morning at four, the oven wakes up. Rosa is already there. She folds the dough three times, never four! Why? Nobody knows. But the bread has been perfect since 1962.';
  for (const n of [1, 2, 3, 4, 6, 9]) { const parts = shareOut(script, n); assert.equal(parts.join(' '), script); assert.ok(parts.length <= n && parts.every(Boolean)); }
  const brief = makeBrief({ idea: 'A baker', script, durationSec: 60 });
  assert.ok(brief.durationSec < 20, 'the words decide the length');
  const n = scenesFor(brief, getMode(brief.mode));
  const plans = [planFromTemplate(brief), normalizePlan({ title: 'x', logline: 'x', characters: [], locations: [], music: 'calm', scenes: Array.from({ length: n }, () => ({ narration: 'Something the model made up.', visual: 'x', action: 'x', location: '', characters: [], shot: 'wide shot', camera: 'push_in', lighting: '', sfx: [] })) }, brief, 'llm')];
  for (const plan of plans) assert.equal(plan.scenes.map((s) => s.narration).join(' '), script);
});

test('director: a script with speakers becomes scenes in which everybody says their own lines', () => {
  const script = 'The oven wakes up at four.\nRosa: Is it ready?\nOmar: Almost. Listen!\nOmar: Now.\nNobody speaks for a while. The street is still dark.\nRemember: never open it early.';
  const brief = makeBrief({ idea: 'A bakery', script, conversation: true, characters: [{ name: 'Rosa', gender: 'female', age: 61, appearance: 'white hair' }] });
  const mode = getMode(brief.mode); const own = scriptScenes({ ...brief, script: script.replace('\nRemember: never open it early.', '') }, mode);
  assert.deepEqual(own.map((s) => [s.narration, ...s.lines.map((l) => `${l.speaker}|${l.line}`)]), [['The oven wakes up at four.'], ['', 'Rosa|Is it ready?', 'Omar|Almost. Listen!'], ['', 'Omar|Now.'], ['Nobody speaks for a while. The street is still dark.']]);
  assert.deepEqual(scriptScenes(makeBrief({ idea: 'A bakery', script: 'Remember: never open it early.' }), mode).map((s) => [s.narration, s.lines.length]), [['Remember: never open it early.', 0]], 'without speaking people a colon is only a colon');
  const b = makeBrief({ idea: 'A bakery', script: script.replace('\nRemember: never open it early.', ''), conversation: true, characters: brief.characters });
  const made = { title: 'x', logline: 'x', locations: [], music: 'calm', characters: [{ name: 'Omar', role: 'apprentice', kind: 'person', gender: 'male', age: 25, appearance: 'short black hair', wardrobe: 'shirt' }], scenes: [{ narration: 'Wrong words.', visual: 'An oven glows', action: 'x', location: '', characters: [], shot: 'wide shot', camera: 'push_in', lighting: '', sfx: [] }, { lines: [{ speaker: 'Omar', line: 'Hm.' }, { speaker: 'Omar', line: 'Hm.' }], visual: 'Both behind the counter', action: 'x', location: '', characters: ['Omar'], shot: 'wide shot', camera: 'push_in', lighting: '', sfx: [] }] };
  for (const plan of [normalizePlan(made, b, 'llm'), planFromTemplate(b)]) {
    const name = (id) => plan.characters.find((c) => c.id === id).name;
    assert.deepEqual(plan.scenes.map((s) => [s.narration, ...s.dialogue.map((d) => `${name(d.characterId)}|${d.line}`)]), own.map((s) => [s.narration, ...s.lines.map((l) => `${l.speaker}|${l.line}`)]), plan.planner);
    assert.deepEqual(plan.scenes[1].characterIds.map(name), ['Rosa', 'Omar']); assert.equal(plan.scenes[1].lipFace, 'both');
    assert.deepEqual(plan.scenes[2].characterIds.map(name), ['Omar']); assert.ok(plan.scenes[2].lipSync && !plan.scenes[3].lipSync);
  }
});

test('director: nobody loses their lines, and only people count as speakers', () => {
  const mode = getMode('cinematic'); const brief = (script, more = {}) => makeBrief({ idea: 'A bakery', script, dialogue: true, ...more });
  const read = (b) => scriptScenes(b, mode).map((s) => [s.narration, ...s.lines.map((l) => `${l.speaker}|${l.line}`)]);
  assert.deepEqual(read(brief('Narrator: The oven wakes up.\nVoice-over: So does she.\nRosa: Morning!')), [['The oven wakes up. So does she.'], ['', 'Rosa|Morning!']]);
  assert.deepEqual(read(brief('Remember: never open it.\nThe secret of good bread is simple: time.')).flat().join(' '), 'Remember: never open it. The secret of good bread is simple: time.');
  // the model forgot Omar and Ada, and invented others instead
  const b = brief('Rosa: Ready?\nOmar: Almost.\nAda: Now!');
  const others = ['Tom', 'Kim', 'Lee', 'Max', 'Zoe', 'Rosa Klein'].map((name) => ({ name, kind: 'person', gender: 'female', age: 40, role: 'guest', appearance: 'x', wardrobe: 'x' }));
  const plan = normalizePlan({ title: 'x', characters: others, locations: [], scenes: [{ visual: 'x', action: 'x', characters: ['Tom'] }, { visual: 'x', action: 'x', characters: [] }] }, b, 'llm');
  assert.deepEqual(plan.scenes.flatMap((s) => s.dialogue.map((d) => `${plan.characters.find((c) => c.id === d.characterId).name}|${d.line}`)), ['Rosa Klein|Ready?', 'Omar|Almost.', 'Ada|Now!']);
  assert.equal(plan.characters.length, 6); assert.notEqual(plan.characters[1].voice, plan.characters[2].voice);
  assert.throws(() => brief('ABCDEFG'.split('').map((x) => `${x}nna: Hello.`).join('\n')), /At most 6 people/);
});

test('director: Chinese and Japanese texts have no spaces and still get their scenes', () => {
  const script = '清晨四点，烤炉醒了。面包师罗莎已经在揉面。她的祖父教过她耐心。每一条面包都有自己的声音。你听，它在唱歌。'; const mode = getMode('cinematic');
  const brief = makeBrief({ idea: '面包店', script, language: 'cmn' });
  const scenes = scriptScenes(brief, mode);
  assert.ok(scenes.length >= 2 && scenes.length <= 4, `${scenes.length} scenes`); assert.equal(scenes.map((s) => s.narration).join('').replace(/\s/g, ''), script);
  assert.ok(brief.durationSec >= 9 && brief.durationSec <= 14, `${brief.durationSec} s`);
  assert.equal(wholeSentences(script, 10).replace(/\s/g, ''), '清晨四点，烤炉醒了。面包师罗莎已经在揉面。');
});

test('director: what is known before anything is written', () => {
  const talk = outline(makeBrief({ idea: 'A bakery', durationSec: 15, conversation: true }));
  assert.ok(talk.scenes[0].talks === 2 && talk.scenes[1].talks === 0 && talk.scenes[0].seconds > talk.scenes[1].seconds); assert.deepEqual(talk.speakers, []);
  assert.deepEqual(talk.scenes.slice(0, 2).map((s) => s.visualKind), ['photo-video', 'ai-video'], 'people start from their picture');
  const own = outline(makeBrief({ idea: 'A bakery', dialogue: true, visuals: 'camera-move', script: 'The oven wakes up at four in the morning.\nRosa: Is it ready?\nOmar: Almost.' }));
  assert.deepEqual([own.speakers, own.narrated, own.scenes.map((s) => s.talks)], [['Rosa', 'Omar'], true, [0, 2]]);
});

test('director: sound effects must be justified by the scene text; music follows the mode', async () => {
  const { inferSfx } = await import('../lib/prompts.mjs');
  const mode = getMode('emotional');
  assert.deepEqual(inferSfx('Sunlight rising over the sea at the pier', ['fire', 'drip'], mode), ['waves']);
  assert.deepEqual(inferSfx('She watches the rain on the window', ['rain', 'thunder'], mode), ['rain']);
  assert.ok(inferSfx('A quiet empty page', ['footsteps'], mode).length <= 2);
  const brief = makeBrief({ idea: 'sea story', mode: 'emotional', durationSec: 20 });
  const plan = normalizePlan({ title: 't', logline: 'l', characters: [], locations: [{ name: 'Pier', description: 'a harbour pier', lighting: 'l', timeOfDay: 'dawn', weather: 'overcast' }], music: 'mystery',
    scenes: Array.from({ length: 4 }, () => ({ beat: 'b', narration: 'n', visual: 'People on the pier', location: 'Pier', characters: [], shot: 'wide shot', camera: 'pan_left', lighting: 'l', sfx: ['fire'] })) }, brief, 'llm');
  assert.equal(plan.music.style, 'emotional');
  assert.ok(plan.scenes.every((s) => !s.sfx.includes('fire')));
});

test('director: continuity locks reach every prompt; low identity weight when no face is expected', () => {
  const brief = makeBrief({ idea: 'x y z', mode: 'mystery' });
  const plan = planFromTemplate({ ...brief, characters: [{ name: 'Mira', appearance: '30s, dark hair', wardrobe: 'blue cardigan', gender: 'female' }] });
  plan.characters[0].reference = { embedding: 'assets/c/ref.pt' };
  plan.scenes[0].shot = 'close-up'; plan.scenes[1].shot = 'wide shot';
  const a = scenePrompt(plan, plan.scenes[0], brief);
  const b = scenePrompt(plan, plan.scenes[1], brief);
  assert.ok(a.parts.join(' ').includes('dark hair') && a.parts.join(' ').includes('blue cardigan'));
  assert.deepEqual(a.refs, ['assets/c/ref.pt']);
  assert.ok(a.ipScale > b.ipScale);
  assert.throws(() => makeBrief({ idea: 'x' }), /idea/i);
  assert.equal(sceneCountFor(20, getMode('mystery')), 4);
});

test('store: assets cannot escape the project folder; project ids are validated', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  const p = store.create(makeBrief({ idea: 'hello world', mode: 'comedy' }));
  assert.ok(store.assetPath(p.id, 'assets/a.png').startsWith(store.root(p.id)));
  assert.throws(() => store.assetPath(p.id, '../../etc/passwd'), /Invalid asset path/);
  assert.ok(store.assetPath(p.id, '/../x').startsWith(store.root(p.id)), 'absolute-looking paths are re-rooted inside the project');
  assert.throws(() => store.root('../evil'), /Invalid project id/);
  store.update(p.id, (x) => { x.status = 'planned'; });
  store.flush();
  const again = new Store(dir);
  assert.equal(again.get(p.id).status, 'planned');
  assert.equal(again.list().length, 1);
  store.remove(p.id);
  assert.equal(store.list().length, 0);
});

test('a person who speaks is always seen from the front, other scenes are left alone', () => {
  assert.equal(faceForward('Elias sits on a bench, back to the camera, hands folded'), 'Elias sits on a bench, facing the camera, hands folded');
  assert.equal(faceForward('Mia, seen from behind, looks at the sea'), 'Mia, seen from the front, looks at the sea');
  assert.equal(faceForward('She stands with her back turned to us'), 'She stands, facing the camera');
  assert.equal(faceForward('He carries the box back to the car'), 'He carries the box back to the car');
  const brief = makeBrief({ idea: 'An old fisherman talks about the sea', dialogue: true, durationSec: 12, visuals: 'ai-video' });
  const scene = (more) => ({ beat: 'x', visual: 'Elias stands on the pier, his back to the camera', action: 'He waves', location: 'Pier', characters: ['Elias'], shot: 'wide shot', camera: 'push_in', lighting: 'fog', sfx: [], ...more });
  const plan = normalizePlan({ title: 'Sea', logline: 'x', characters: [{ name: 'Elias', role: 'fisherman', gender: 'male', appearance: '70 years old', wardrobe: 'blue coat' }],
    locations: [{ name: 'Pier', description: 'harbour', lighting: 'fog', timeOfDay: 'dawn', weather: 'fog' }], music: 'calm', scenes: [scene({ line: 'I go out every day.' }), scene({ narration: 'The sea listens.' })] }, brief, 'llm');
  assert.deepEqual(plan.scenes.map((s) => [s.lipSync, s.shot, s.visual]), [[true, 'medium shot', 'Elias stands on the pier, facing the camera'], [false, 'wide shot', 'Elias stands on the pier, his back to the camera']]);
});
