import test from 'node:test';
import assert from 'node:assert/strict';
import { against, ageIn, describe, looks, mistaken, noun, person, withoutNames } from '../lib/people.mjs';
import { makeBrief, normalizePlan } from '../lib/director.mjs';
import { characterPrompt, scenePrompt, videoPrompt } from '../lib/prompts.mjs';

const elias = person({ name: 'Elias Thorne', role: 'fisherman', kind: 'person', gender: 'male', age: 72, appearance: '70s, white-streaked grey hair, weathered face', wardrobe: 'blue woollen coat' });
const bruno = person({ name: 'Bruno', role: 'dog', kind: 'animal', gender: 'male', age: 4, appearance: 'golden retriever', wardrobe: 'red collar' });

test('the age is understood however it is written, and only when it is one', () => {
  const cases = { '60 years old, grey beard': 60, '25-year-old, tall': 25, '70s, thin': 74, 'in her late 40s, red hair': 48, 'in his early sixties': 62, 'elderly, thin': 74, 'middle-aged baker': 50, '8, freckles': 8, 'tall, 1950s style': null, '80s hairstyle, leather jacket': null, 'red hair, freckles': null };
  for (const [text, age] of Object.entries(cases)) assert.equal(ageIn(text), age, text);
});

test('sex and age come first and plainly, names never reach a model', () => {
  assert.equal(describe(elias), 'an old man, 72 years old');
  assert.equal(looks(elias), 'white-streaked grey hair, weathered face, wearing blue woollen coat');
  assert.equal(describe(person({ gender: 'female', age: 8 })), 'a girl, 8 years old');
  assert.deepEqual([3, 15, 25, 40, 50, 80].map((age) => noun({ kind: 'person', gender: 'male', age, appearance: '' })), ['boy', 'teenage boy', 'young man', 'man', 'middle-aged man', 'old man']);
  assert.equal(describe(bruno), 'a dog');
  assert.equal(withoutNames("Elias waves. Bruno runs to Elias Thorne's boat, the Eliasson house is dark", [elias, bruno]), "the old man waves. the dog runs to the old man's boat, the Eliasson house is dark");
  const [mia, ana] = [['Mia', 8], ['Ana', 9]].map(([name, age]) => person({ name, age, gender: 'female' }));
  assert.equal(withoutNames('Mia hugs Ana', [mia, ana]), 'the girl hugs the other girl');
});

test('the picture model is told what must not appear', () => {
  assert.match(against([elias]), /woman.*young/);
  assert.ok(!/woman/.test(against([elias, person({ name: 'Rosa', gender: 'female', age: 60 })])));
  assert.equal(against([bruno]), '');
});

test('every description says who is in the picture: portrait, scene and video', () => {
  const brief = makeBrief({ idea: 'An old fisherman and his dog', mode: 'emotional' });
  const scene = { beat: 'x', narration: 'He waits.', visual: 'Elias stands on the pier with Bruno', action: 'Bruno wags his tail', location: 'Pier', characters: ['Elias', 'Bruno'], shot: 'medium shot', camera: 'push_in', lighting: 'fog', sfx: [] };
  const raw = { title: 'Sea', logline: 'x', locations: [{ name: 'Pier', description: 'harbour', lighting: 'fog', timeOfDay: 'dawn', weather: 'fog' }], music: 'calm', characters: [{ ...elias, name: 'Elias' }, bruno], scenes: [scene] };
  const plan = normalizePlan(raw, brief, 'llm');
  assert.deepEqual(plan.characters.map((c) => [c.kind, c.gender, c.age]), [['person', 'male', 72], ['animal', 'male', null]]);
  for (const text of [characterPrompt(plan.characters[0]).parts.join(', '), scenePrompt(plan, plan.scenes[0], brief).parts.join(', '), videoPrompt(plan, { ...plan.scenes[0], visualKind: 'ai-video' }, brief)]) {
    assert.match(text, /old man, 72 years old/); assert.ok(!/Elias|Bruno/.test(text), text);
  }
  assert.match(scenePrompt(plan, plan.scenes[0], brief).parts[0], /medium shot of an old man, 72 years old, on the left, and a dog, on the right/);
});

test('two people: each is also described alone, and never closer than both faces fit', () => {
  const brief = makeBrief({ idea: 'Two friends', mode: 'emotional' });
  const rosa = person({ name: 'Rosa', gender: 'female', age: 60, appearance: 'short white hair', wardrobe: 'green scarf' });
  const scene = (characters, shot) => ({ beat: 'x', narration: 'Hello.', visual: 'They talk on the pier', action: 'They laugh', location: 'Pier', characters, shot, camera: 'push_in', lighting: 'fog', sfx: [] });
  const plan = normalizePlan({ title: 'Sea', logline: 'x', locations: [{ name: 'Pier', description: 'harbour', lighting: 'fog', timeOfDay: 'dawn', weather: 'fog' }], music: 'calm', characters: [elias, rosa], scenes: [scene(['Rosa', 'Elias'], 'close-up'), scene(['Rosa'], 'close-up')] }, brief, 'llm');
  const both = scenePrompt(plan, plan.scenes[0], brief); const alone = scenePrompt(plan, plan.scenes[1], brief);
  assert.equal(both.people.length, 2);
  assert.match(both.people[0].join(', '), /medium shot of an old woman, 60 years old, short white hair, wearing green scarf.*harbour/); assert.ok(!/man, 72|beard|coat/.test(both.people[0].join(', ').replace(/woman/g, '')));
  assert.match(both.people[1].join(', '), /medium shot of an old man, 72 years old.*blue woollen coat.*harbour/); assert.ok(!/woman|scarf/.test(both.people[1].join(', ')));
  assert.match(both.parts[0], /medium shot/); assert.match(alone.parts[0], /close-up of an old woman/); assert.deepEqual(alone.people, []);
});

test('what the author wrote about a person is final, whatever the language model makes of it', () => {
  const brief = makeBrief({ idea: 'A baker at work', characters: [{ name: 'Rosa', gender: 'female', age: 61, appearance: 'short white hair', wardrobe: 'blue apron' }, { name: 'Tom', gender: 'male', appearance: 'about 30 years old' }] });
  const raw = { title: 'Bread', logline: 'x', locations: [], music: 'calm', characters: [{ name: 'rosa', role: 'baker', kind: 'person', gender: 'male', age: 25, appearance: 'long red hair', wardrobe: 'jeans' }],
    scenes: [{ beat: 'x', narration: 'Bread.', visual: 'Rosa kneads', action: 'She folds', location: '', characters: ['Rosa'], shot: 'close-up', camera: 'push_in', lighting: '', sfx: [] }] };
  const [rosa, tom] = normalizePlan(raw, brief, 'llm').characters;
  assert.deepEqual([rosa.gender, rosa.age, rosa.appearance, rosa.wardrobe, rosa.role], ['female', 61, 'short white hair', 'blue apron', 'baker']);
  assert.deepEqual([tom.name, tom.gender, tom.age], ['Tom', 'male', 30]);
});

test('clothes: nobody wears an apron on bare skin, and clothes are not said twice', () => {
  const said = (appearance, wardrobe, kind) => looks(person({ name: 'x', kind, appearance, wardrobe }));
  assert.equal(said('silver hair, wears a white apron with flour stains', 'white apron'), 'silver hair, wearing white apron, over a plain long-sleeved shirt');
  assert.equal(said('messy hair', 'faded green jacket, leather apron'), 'messy hair, wearing faded green jacket, leather apron');
  assert.equal(said('grey beard', 'apron over a checked shirt'), 'grey beard, wearing apron over a checked shirt');
  assert.equal(said('golden fur', 'red collar', 'animal'), 'golden fur, with red collar'); assert.equal(said('short hair, wears glasses', ''), 'short hair, wears glasses');
});

test('a conversation: two people in the picture, every line with its speaker, and mouths that take turns', () => {
  const brief = makeBrief({ idea: 'A baker and her apprentice', conversation: true });
  assert.equal(brief.dialogue, true);
  const people = [person({ name: 'Rosa Klein', gender: 'female', age: 60 }), person({ name: 'Omar', gender: 'male', age: 25 })];
  const scene = (lines, characters) => ({ beat: 'x', lines, visual: 'They stand behind the counter, seen from behind', action: 'They nod', location: 'Bakery', characters, shot: 'medium shot', camera: 'push_in', lighting: '', sfx: [] });
  const raw = { title: 'Bread', logline: 'x', locations: [{ name: 'Bakery', description: 'x', lighting: '', timeOfDay: 'morning', weather: 'indoors' }], music: 'calm', characters: people, scenes: [
    scene([{ speaker: 'Omar', line: 'Is it ready?' }, { speaker: 'Rosa', line: 'Give it a minute.' }], ['Rosa', 'Omar']),
    scene([{ speaker: 'Rosa', line: 'Smell that.' }, { speaker: 'Rosa', line: 'Wonderful.' }], ['Rosa Klein']),
    scene([{ speaker: 'Somebody', line: 'One more?' }, { speaker: 'Omar', line: 'Always.' }], ['Rosa', 'Omar'])] };
  const { scenes } = normalizePlan(raw, brief, 'llm');
  assert.deepEqual(scenes.map((s) => s.characterIds), [['c1', 'c2'], ['c1', 'c2'], ['c1', 'c2']]);
  assert.deepEqual(scenes.map((s) => s.dialogue.map((d) => d.characterId)), [['c2', 'c1'], ['c1', 'c2'], ['c1', 'c2']]);
  assert.ok(scenes.every((s) => s.lipSync && s.lipFace === 'both' && s.narration === '' && s.visual.includes('seen from the front')));
});

test('a baker whom the language model calls an animal is a person again, a dog stays a dog', () => {
  const elara = { name: 'Elara', role: 'baker', kind: 'animal', gender: 'female', age: 68, appearance: 'silver hair, kind eyes', wardrobe: 'blue apron' };
  const shadow = { name: 'Shadow', role: 'companion', kind: 'animal', gender: 'male', age: 4, appearance: 'thin, black fur', wardrobe: '' };
  assert.deepEqual([elara, bruno, shadow].map(mistaken), [true, false, false]);
  const plan = normalizePlan({ title: 'x', logline: 'x', locations: [], music: 'calm', characters: [elara, bruno], scenes: [{ beat: 'x', narration: 'x', visual: 'x', action: 'x', location: '', characters: ['Elara'], shot: 'close-up', camera: 'push_in', lighting: '', sfx: [] }] }, makeBrief({ idea: 'A bakery' }), 'llm');
  assert.deepEqual(plan.characters.map((c) => [c.kind, c.age]), [['person', 68], ['animal', null]]);
});

test('somebody who is named in the description is in the scene, also when the writer forgot to list them', () => {
  const scene = (visual) => ({ beat: 'x', narration: 'x', visual, action: 'She folds it', location: '', characters: [], shot: 'medium shot', camera: 'push_in', lighting: '', sfx: [] });
  const plan = normalizePlan({ title: 'x', logline: 'x', locations: [], music: 'calm', characters: [person({ name: 'Mira Klein', age: 72 }), person({ name: 'Leo', gender: 'male', age: 17 })], scenes: [scene('Mira kneads the dough'), scene('Admiral ships on a wall, leopard print')] }, makeBrief({ idea: 'A bakery' }), 'llm');
  assert.deepEqual(plan.scenes.map((s) => s.characterIds), [['c1'], []]);
  assert.deepEqual(plan.scenes.map((s) => s.visualKind), ['photo-video', 'ai-video']);
});

test('pictures: in a scene with lip-sync every speaker has to be sharp and has to look at the camera', async () => {
  const { pictureIssues } = await import('../lib/stages/pictures.mjs');
  const plan = { characters: [{ id: 'c1', kind: 'person' }, { id: 'c2', kind: 'person' }, { id: 'c3', kind: 'animal' }] };
  const face = (x, sharpness, turn = 0.04, areaPct = 6) => ({ x, sharpness, turn, areaPct });
  const picture = (...faces) => ({ faces: [...faces].sort((a, b) => b.areaPct - a.areaPct), sharpness: 60, meanLuma: 110 });
  const talk = { characterIds: ['c1', 'c2'], shot: 'medium shot', lipSync: true, lipFace: 'both' };
  assert.deepEqual(pictureIssues(talk, plan, picture(face(0.28, 158), face(0.75, 152, 0.04, 4.1))), [], 'the good picture of the test video passes');
  assert.deepEqual(pictureIssues(talk, plan, picture(face(0.23, 22.4, 0.04, 5), face(0.81, 124.1, 0.03, 6.2))), ['a speaker is out of focus'], 'its first scene did not: one face was a blur');
  assert.deepEqual(pictureIssues(talk, plan, picture(face(0.37, 150, 0.47), face(0.78, 140))), ['a speaker does not look at the camera']);
  assert.deepEqual(pictureIssues(talk, plan, picture(face(0.3, 150), face(0.8, 140, 0.04, 0.9))), ['only one of the two faces can be seen'], 'a small face far behind does not count');
  assert.deepEqual(pictureIssues({ ...talk, lipFace: 'right' }, plan, picture(face(0.23, 22.4), face(0.81, 124.1))), [], 'who only listens may be soft');
  assert.deepEqual(pictureIssues({ ...talk, lipFace: 'left' }, plan, picture(face(0.23, 22.4), face(0.81, 124.1))), ['a speaker is out of focus']);
  assert.deepEqual(pictureIssues({ ...talk, lipSync: false }, plan, picture(face(0.23, 22.4, 0.8), face(0.81, 124.1))), [], 'without lip-sync people may look where they like');
  assert.deepEqual(pictureIssues({ ...talk, characterIds: ['c1', 'c3'], lipFace: 'right' }, plan, picture(face(0.3, 150))), [], 'a person and an animal: one face is all there is');
  assert.deepEqual(pictureIssues({ ...talk, characterIds: ['c1'], lipFace: 'largest' }, plan, picture(face(0.5, 150, 0.6))), ['a speaker does not look at the camera']);
  assert.deepEqual(pictureIssues({ ...talk, characterIds: ['c1'] }, plan, picture()), ['no face found where a character should be']);
});
