/** Tests for clips, lip-sync decisions, the library, the timeline's memory of edits and older projects. No models needed. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AssetStore } from '../lib/assets.mjs';
import { buildSrt, retime, wrap } from '../lib/captions.mjs';
import { assignVisuals, fittingVoice, makeBrief, normalizePlan, planFromTemplate, planWithLlm } from '../lib/director.mjs';
import { videoPrompt } from '../lib/prompts.mjs';
import { MODEL_SETS, NEED } from '../lib/needs.mjs';
import { IMPLEMENTED, byId } from '../lib/registry.mjs';
import { upgrade } from '../lib/store.mjs';
import { applyLips, lipStage, mouths } from '../lib/stages/lips.mjs';
import { mouthOf } from '../lib/people.mjs';
import { clipStage } from '../lib/stages/clips.mjs';
import { buildTimeline, isOutdated, relayout } from '../lib/timeline.mjs';
import { CAMERA_PHRASES, FRAME_STEPS, VIDEO_KINDS, VIDEO_QUALITIES, clipPrompt, estimateSeconds, guessFactor, planClip } from '../lib/video-specs.mjs';

test('clip lengths: every scene is filled without slowing below the limit, or says that it is not', () => {
  for (const slowest of [0.65, 0.85]) for (let s = 1; s <= 9; s += 0.25) {
    const c = planClip({ seconds: s, slowest });
    assert.ok(FRAME_STEPS.includes(c.frames) && (c.frames - 1) % 4 === 0, 'the model needs 4n + 1 frames');
    if (c.covers) assert.ok(c.drawnSeconds >= s * slowest - 1e-6 && c.speed >= slowest - 1e-3, `${s} s: ${JSON.stringify(c)}`);
    else assert.ok(s * slowest > 10 * 0.99 || c.parts === 3);
  }
  assert.equal(planClip({ seconds: 2.4 }).parts, 1);
  assert.equal(planClip({ seconds: 40 }).covers, false);
});

test('picture sizes fit the video model and the 9:16 screen', () => {
  for (const q of Object.values(VIDEO_QUALITIES)) {
    assert.equal(q.width % 32, 0); assert.equal(q.height % 32, 0);
    assert.ok(Math.abs(q.height / q.width - 16 / 9) < 0.06);
  }
});

test('time estimates grow with size, length, parts and slower computers', () => {
  const e = (o) => estimateSeconds({ quality: 'standard', frames: 49, parts: 1, ...o });
  assert.ok(e({ quality: 'draft' }) < e({}) && e({}) < e({ quality: 'high' }));
  assert.ok(e({ frames: 81 }) > e({}) && e({ parts: 2 }) > e({}) * 1.6 && e({ fromPicture: true }) > e({}) && e({ upscale: true }) > e({}));
  assert.ok(Math.abs(e({ factor: 2 }) - 2 * e({})) <= 1);
  assert.equal(guessFactor({ threads: 4, avx512: true }), 1);
  assert.ok(guessFactor({ threads: 2, avx512: false, avx2: true }) > 3);
  assert.ok(guessFactor({ threads: 16, avx512: true }) < 0.5);
});

test('prompts: one camera sentence and one style, nothing doubled', () => {
  const p = clipPrompt({ prompt: 'a fox runs through snow  ', style: 'nature', camera: 'follow' });
  assert.match(p, /^a fox runs through snow\. The camera follows/);
  assert.equal(p.split(CAMERA_PHRASES.follow).length, 2);
  assert.ok(clipPrompt({ prompt: 'x'.repeat(5000) }).length <= 1500);
});

const project = (n = 3) => {
  const brief = makeBrief({ idea: 'A baker shows how bread is made', mode: 'cinematic', durationSec: 12, visuals: 'ai-video', seed: 7 });
  const plan = planFromTemplate({ ...brief, characters: [{ name: 'Rosa', appearance: 'a baker in her fifties', wardrobe: 'a white apron', gender: 'female' }] });
  plan.scenes = plan.scenes.slice(0, n);
  for (const s of plan.scenes) {
    s.motion = { kind: 'ai-video', path: `assets/scenes/${s.id}/clip-1.mp4`, raw: `assets/scenes/${s.id}/video-1.mp4`, seconds: 3.4, covers: true, stale: false, fitStale: false, lips: null, versions: [] };
    s.visualKind = 'ai-video';
    s.audio = { voicePath: `assets/scenes/${s.id}/voice.wav`, voiceSeconds: 2.5, lead: 0.3, sceneSeconds: 3, words: [{ w: 'Hello', start: 0, end: 0.4 }], sfx: [{ name: 'rain', path: `assets/scenes/${s.id}/rain.wav`, seconds: 3 }] };
  }
  plan.music.path = 'assets/audio/music.wav';
  return { id: 'p_00000000', brief, plan, timeline: null };
};

test('video prompts: names become people, and a talking person is asked to face the camera', () => {
  const p = project();
  const s = p.plan.scenes[0];
  Object.assign(s, { visual: 'Rosa kneads the dough', action: 'Rosa folds the dough over', characterIds: ['c1'], lipSync: false, camera: 'push_in' });
  const quiet = videoPrompt(p.plan, s, p.brief);
  assert.ok(!quiet.includes('Rosa') && /the ((young|middle-aged|old) )?woman kneads the dough/i.test(quiet) && quiet.includes('white apron'), quiet);
  assert.ok(/folds the dough over/.test(quiet) && !/into the camera/.test(quiet) && quiet.includes(CAMERA_PHRASES.push_in));
  s.lipSync = true;
  const talks = videoPrompt(p.plan, s, p.brief);
  assert.match(talks, /woman looks straight into the camera from beginning to end\. The face stays frontal/);
  assert.ok(!/folds the dough over/.test(talks) && /kneads the dough/.test(talks), 'what she does would turn her face away; what is in the picture stays');
  assert.ok(!/\b(talks?|speaks?|says?|lips)\b/.test(talks), `the mouth is left to the lip-sync: ${talks}`);
  assert.ok(talks.includes(CAMERA_PHRASES.static) && !talks.includes(CAMERA_PHRASES.push_in), 'a camera that moves pushes a speaker out of the picture; while somebody speaks it stays still');
  const noLips = videoPrompt(p.plan, s, p.brief, { lips: false });
  assert.ok(/folds the dough over/.test(noLips) && !/into the camera/.test(noLips), 'without lip-sync on this computer she is shown at work, with her voice over it');
  p.plan.characters.push({ ...p.plan.characters[0], id: 'c2', name: 'Leo', gender: 'male', age: 16, appearance: 'short dark curls', wardrobe: 'a denim jacket' });
  const pair = videoPrompt(p.plan, { ...s, visual: 'Rosa and Leo stand behind the counter', characterIds: ['c1', 'c2'], visualKind: 'photo-video' }, p.brief);
  assert.match(pair, /^A middle-aged woman and a teenage boy look straight into the camera from beginning to end\. Both faces stay frontal/, pair);
  assert.ok(/stand behind the counter/.test(pair) && !/shallow depth of field/.test(pair) && !/Rosa|Leo/.test(pair), pair);
  assert.ok(pair.includes(CAMERA_PHRASES.static) && !pair.includes(CAMERA_PHRASES.push_in), pair);
  s.videoPrompt = 'My own words';
  assert.match(videoPrompt(p.plan, s, p.brief), /^My own words\./);
});

test('speaking characters: every other scene is a talking scene with a visible mouth, and the narrator is the same person', async () => {
  const brief = makeBrief({ idea: 'A fisherman tells why he goes out', mode: 'emotional', durationSec: 12, dialogue: true, language: 'en-gb' });
  let asked;
  const raw = { title: 'T', logline: 'L', music: 'warm', characters: [{ name: 'Elias', role: 'fisherman', gender: 'male', appearance: 'old', wardrobe: 'coat' }], locations: [{ name: 'Dock', description: 'a dock', lighting: 'soft', timeOfDay: 'dawn', weather: 'clear' }] };
  const llm = { chat: async (messages, o) => { asked = { messages, schema: o.schema.properties.scenes.prefixItems }; return { text: JSON.stringify({ ...raw, scenes: asked.schema.map((x) => ({ beat: 'b', ...(x.properties.line ? { line: 'I still go out, for the silence.', characters: ['Somebody else'], shot: 'wide shot' } : { narration: 'The sea never asks me anything.', characters: [], shot: 'wide shot' }), visual: 'v', action: 'a', location: 'Dock', camera: 'push_in', lighting: 'l', sfx: [] })) }) }; } };
  const plan = await planWithLlm(brief, llm);
  assert.deepEqual(plan.scenes.map((s) => s.lipSync), plan.scenes.map((_, i) => i % 2 === 0));
  assert.ok(asked.schema[0].properties.line && !asked.schema[0].properties.narration && asked.schema[1].properties.narration);
  for (const s of plan.scenes.filter((x) => x.lipSync)) assert.deepEqual([s.shot, s.narration, s.dialogue, s.camera], ['medium shot', '', [{ characterId: 'c1', line: 'I still go out, for the silence.' }], 'static']);
  assert.equal(plan.scenes[1].shot, 'wide shot');
  assert.notEqual(plan.scenes[1].camera, 'static');
  assert.equal(brief.voiceAuto, true);
  assert.equal(fittingVoice(brief, plan), plan.characters[0].voice);
  assert.match(plan.characters[0].voice, /^bm_/);
});

test('the narrator fits the story unless somebody chose a voice', () => {
  const brief = makeBrief({ idea: 'x y z', language: 'en-gb' });
  const told = (narration) => normalizePlan({ title: 't', characters: [{ name: 'Tom', gender: 'male', appearance: 'a' }], scenes: [{ narration, visual: 'v', characters: ['Tom'] }] }, brief, 'llm');
  assert.match(fittingVoice(brief, told('I never came back.')), /^bm_/);
  assert.match(fittingVoice(brief, told('He never came back. It was late.')), /^bf_/);
  const italian = { ...brief, language: 'it' };
  assert.match(fittingVoice(italian, told('I pescatori tornano a casa.')), /^if_/, 'the Italian article "i" is not the English "I"');
  assert.equal(makeBrief({ idea: 'x y z', language: 'en-gb', voice: 'bm_george' }).voiceAuto, false);
});

test('only generated scenes are called AI video', () => {
  assert.deepEqual(Object.entries(VIDEO_KINDS).filter(([, k]) => k.real).map(([id]) => id), ['ai-video', 'photo-video']);
  const scenes = Array.from({ length: 5 }, (_, i) => ({ characterIds: i === 0 ? ['c1'] : [] }));
  assert.deepEqual(assignVisuals(scenes, 'mixed').map((s) => s.visualKind), ['photo-video', 'camera-move', 'ai-video', 'camera-move', 'ai-video']);
  assert.ok(assignVisuals(scenes, 'camera-move').every((s) => s.visualKind === 'camera-move'));
});

test('timeline: a new take, recording or tune is noticed, and hand-made levels survive the rebuild', () => {
  const p = project();
  p.timeline = buildTimeline(p);
  assert.equal(isOutdated(p), false);
  const voice = p.timeline.tracks.voice[1]; voice.volume = 0.4; voice.muted = true; voice.offset = 0.75;
  p.timeline.tracks.sfx[0].volume = 0.2;
  Object.assign(p.timeline.tracks.video[2], { duration: 2, userEdited: true, speed: 1.5 });
  const change = (fn) => { const q = structuredClone(p); fn(q.plan); return isOutdated(q); };
  assert.ok(change((x) => { x.scenes[1].motion.path = 'assets/scenes/s2/clip-2.mp4'; }), 'new take');
  assert.ok(change((x) => { x.scenes[1].audio.voicePath = 'other.wav'; }), 'new recording');
  assert.ok(change((x) => { x.scenes[0].audio.sfx = []; }), 'effect removed');
  assert.ok(change((x) => { x.music.path = 'other.wav'; }), 'other music');
  assert.ok(change((x) => { x.scenes.pop(); }), 'scene removed');
  p.plan.scenes[1].motion.path = 'assets/scenes/s2/clip-2.mp4';
  const next = buildTimeline(p);
  assert.equal(next.tracks.video[1].src, 'assets/scenes/s2/clip-2.mp4');
  assert.deepEqual([next.tracks.voice[1].volume, next.tracks.voice[1].muted, next.tracks.voice[1].offset], [0.4, true, 0.75]);
  assert.equal(next.tracks.sfx[0].volume, 0.2);
  assert.deepEqual([next.tracks.video[2].duration, next.tracks.video[2].speed], [2, 1.5]);
});

test('timeline: titles tied to a scene move with it', () => {
  const p = project();
  const tl = buildTimeline(p);
  tl.tracks.text.push({ id: 'o000001', text: 'Hi', sceneId: 's2', offset: 0.5, duration: 1 }, { id: 'o000002', text: 'Free', sceneId: null, offset: 1, duration: 1 });
  tl.tracks.video[0].duration = 5;
  relayout(tl);
  assert.equal(tl.tracks.text[0].start, tl.tracks.video[1].start + 0.5);
  assert.equal(tl.tracks.text[1].start, 1);
  p.timeline = tl; p.plan.scenes.splice(1, 1);
  assert.deepEqual(buildTimeline(p).tracks.text.map((t) => t.id), ['o000002'], 'its scene is gone');
});

test('lip-sync: used only for the voice it was made for, and can be switched off again', () => {
  const s = project().plan.scenes[0];
  const clip = s.motion.path;
  const stage = { ...lipStage, lipsReady: () => true };
  assert.equal(stage.lipsPending(s), false, 'not asked for');
  Object.assign(s, { lipSync: true, lipFace: 'largest' });
  assert.equal(stage.lipsPending(s), true);
  assert.equal({ ...stage, lipsReady: () => false }.lipsPending.call({ lipsReady: () => false }, s), false, 'models missing');
  s.motion.lips = { path: 'assets/scenes/s1/talk.mp4', from: clip, voice: s.audio.voicePath, face: 'largest' };
  applyLips(s);
  assert.equal(s.motion.path, 'assets/scenes/s1/talk.mp4');
  assert.equal(stage.lipsPending(s), false);
  s.lipSync = false; applyLips(s);
  assert.equal(s.motion.path, clip);
  s.lipSync = true; s.lipFace = 'left'; applyLips(s);
  assert.equal(s.motion.path, clip, 'somebody else should speak');
  assert.equal(stage.lipsPending(s), true);
  s.lipFace = 'largest'; s.audio.voicePath = 'assets/scenes/s1/voice-2.wav'; applyLips(s);
  assert.equal(s.motion.path, clip, 'a new recording needs a new match');
  s.motion.lips = { path: null, error: 'No clear face', from: clip, voice: s.audio.voicePath, face: 'largest' }; applyLips(s);
  assert.equal(s.motion.path, clip);
  assert.equal(stage.lipsPending(s), false, 'a scene without a face is not tried over and over');
});

test('two people who talk to each other: each line moves the mouth of its own speaker', () => {
  const ids = ['c1', 'c2'];
  assert.deepEqual([mouthOf(ids, [{ characterId: 'c2' }]), mouthOf(ids, [{ characterId: 'c1' }, { characterId: 'c2' }]), mouthOf(['c1'], [{ characterId: 'c1' }]), mouthOf(ids, [])], ['right', 'both', 'largest', 'largest']);
  const s = { characterIds: ids, lipFace: 'both', audio: { lines: [{ start: 0, end: 1.4, characterId: 'c2' }, { start: 1.7, end: 3, characterId: 'c1' }] } };
  assert.deepEqual(mouths(s), { who: 'largest', turns: [{ start: 0, end: 1.4, who: 'right' }, { start: 1.7, end: 3, who: 'left' }] });
  assert.deepEqual(mouths({ ...s, audio: { lines: null } }), { who: 'largest' }, 'an uploaded recording does not say who speaks when');
  assert.deepEqual(mouths({ ...s, lipFace: 'left' }), { who: 'left' });
});

test('clips are made again only when something about them changed', () => {
  const p = project();
  const s = p.plan.scenes[0];
  const stage = { ...clipStage };
  assert.equal(stage.sceneLength(s), 3.4);
  assert.equal(stage.clipPending(p, s), false);
  for (const patch of [{ stale: true }, { fitStale: true }, { path: null }, { kind: 'photo-video' }, { seconds: 2 }]) assert.equal(stage.clipPending(p, { ...s, motion: { ...s.motion, ...patch } }), true, JSON.stringify(patch));
  assert.equal(stage.clipPending(p, { ...s, motion: { ...s.motion, seconds: 2, covers: false } }), false, 'the longest possible clip is not made over and over');
});

test('captions: edited words keep the times of the words around them; subtitles are valid SRT', () => {
  const words = ['One', 'two', 'three', 'four'].map((w, i) => ({ w, start: i, end: i + 0.8 }));
  const r = retime(words, 'One brand new three four');
  assert.deepEqual(r.map((x) => x.w), ['One', 'brand', 'new', 'three', 'four']);
  assert.equal(r[3].start, 2); assert.equal(r[4].end, 3.8);
  assert.ok(r[1].start >= 0.8 && r[2].end <= 2.001 && r[1].end <= r[2].start + 1e-6);
  assert.deepEqual(retime(words, '   '), []);
  assert.deepEqual(wrap('a long title for a small box', 10), ['a long', 'title for', 'a small', 'box']);
  assert.match(buildSrt([{ words }]), /^1\n00:00:00,000 --> 00:00:03,800\nOne two three four\n$/);
});

test('library: files stay inside their item, survive a restart and copies outlive the original', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-assets-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = new AssetStore(dir);
  const x = a.create({ kind: 'video', name: 'Rain', source: 'generated', file: 'clip.mp4' });
  writeFileSync(a.path(x.id, 'clip.mp4'), 'data');
  assert.throws(() => a.path(x.id, '../../x'), /Invalid file name/);
  assert.throws(() => a.get('../x'), /Invalid library id/);
  assert.throws(() => a.create({ kind: 'program' }), /Unknown kind/);
  a.update(x.id, { name: 'Heavy rain' });
  const again = new AssetStore(dir);
  assert.equal(again.list('video')[0].name, 'Heavy rain');
  assert.equal(again.list('image').length, 0);
  again.copyTo(x.id, 'clip.mp4', join(dir, 'copy.mp4'));
  again.remove(x.id);
  assert.equal(existsSync(join(dir, 'assets', x.id)), false);
  assert.equal(readFileSync(join(dir, 'copy.mp4'), 'utf8'), 'data');
  assert.throws(() => again.get(x.id), /no longer in the library/);
});

test('projects from the first version open with every new field in place', () => {
  const old = { id: 'p_11111111', version: 1, brief: { idea: 'x', mode: 'mystery' }, plan: { scenes: [{ id: 's1', image: { path: 'i.png' }, motion: { path: 'm.mp4' } }] }, timeline: { tracks: { video: [] }, settings: {} } };
  const p = upgrade(old);
  const s = p.plan.scenes[0];
  assert.deepEqual([s.visualKind, s.motion.kind, s.motion.poster, s.lipSync, s.lipFace], ['camera-move', 'camera-move', 'i.png', false, 'largest'], 'an old still is not turned into "AI video"');
  assert.deepEqual([p.timeline.tracks.text, p.renders, p.brief.visuals], [[], [], 'camera-move']);
  assert.equal(upgrade(p), p);
});

test('every feature names models that can be installed, and none needs more memory than its models say', () => {
  const ids = new Set(IMPLEMENTED.map((m) => m.id));
  for (const [set, list] of Object.entries(MODEL_SETS)) for (const id of list) assert.ok(ids.has(id), `${set}: ${id}`);
  assert.equal(byId('musetalk-1.5').requires.ramMB, NEED.lipsync);
  assert.ok(byId('fastwan2.2-ti2v-5b').requires.ramMB >= NEED.video);
});
