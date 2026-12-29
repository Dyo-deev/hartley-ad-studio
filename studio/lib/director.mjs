/**
 * AI Director: idea -> concept -> script -> characters/locations -> storyboard -> per-scene image prompts.
 * Two planners: the local language model (real writing) and a labelled template planner (structure only).
 */
import { createHash } from 'node:crypto';
import { CAMERA_MOVES, GRADES, MODES, MUSIC_STYLES, SFX_NAMES, SHOTS, TIMES, WEATHER, describeVoice, getMode, sceneCountFor } from './modes.mjs';
import { KINDS, MOST_CHARACTERS, against, describe, describeAll, looks, mistaken, mouthOf, person, withoutNames } from './people.mjs';
import { CAMERA_PHRASES, VIDEO_QUALITIES, VIDEO_STYLES, VISUAL_PLANS } from './video-specs.mjs';

export const VOICE_FAMILIES = {
  'en-us': { female: ['af_heart', 'af_bella', 'af_nicole', 'af_sarah', 'af_sky', 'af_nova'], male: ['am_michael', 'am_fenrir', 'am_adam', 'am_puck', 'am_eric'] },
  'en-gb': { female: ['bf_emma', 'bf_isabella', 'bf_alice', 'bf_lily'], male: ['bm_george', 'bm_daniel', 'bm_lewis', 'bm_fable'] },
  es: { female: ['ef_dora'], male: ['em_alex'] },
  'fr-fr': { female: ['ff_siwis'], male: ['ff_siwis'] },
  hi: { female: ['hf_alpha', 'hf_beta'], male: ['hm_omega', 'hm_psi'] },
  it: { female: ['if_sara'], male: ['im_nicola'] },
  ja: { female: ['jf_alpha', 'jf_tebukuro'], male: ['jm_kumo'] },
  'pt-br': { female: ['pf_dora'], male: ['pm_alex'] },
  cmn: { female: ['zf_xiaoxiao', 'zf_xiaoyi', 'zf_xiaobei'], male: ['zm_yunxi', 'zm_yunyang', 'zm_yunjian'] },
};
export const LANGUAGES = Object.keys(VOICE_FAMILIES);
export const LANGUAGE_NAMES = { 'en-us': 'English (US)', 'en-gb': 'English (UK)', es: 'Spanish', 'fr-fr': 'French', hi: 'Hindi', it: 'Italian', ja: 'Japanese', 'pt-br': 'Portuguese (Brazil)', cmn: 'Mandarin Chinese' };

const clean = (s, max = 400) => String(s ?? '').replace(/\s+/g, ' ').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
const seedFrom = (...parts) => parseInt(createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 7), 16);
const words = (s) => clean(s, 3000).split(' ').filter(Boolean);
const NO_SPACES = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g; // Japanese and Chinese: two characters take about as long to say as one word
const count = (s) => { const t = clean(s, 3000); return Math.ceil((t.match(NO_SPACES) || []).length / 2) + t.replace(NO_SPACES, ' ').split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w)).length; };
const sentencesOf = (s) => (clean(s, 3000).match(/[^.!?…。！？]+[.!?…。！？]*["'”’»)]*\s*/g) || []).map((x) => x.trim()).filter(Boolean);

/** About `most` words, but never half a sentence: a voice that stops in the middle sounds broken. */
export function wholeSentences(text, most) {
  if (count(text) <= most) return clean(text, 3000);
  let out = '';
  for (const s of sentencesOf(text)) { if (out && count(`${out} ${s}`) > most) break; out = `${out} ${s}`.trim(); }
  if (count(out) <= most * 1.45 || words(out).length < most) return out;
  const cut = words(out).slice(0, Math.round(most * 1.45)).join(' '); const at = cut.search(/[,;:–—][^,;:–—]*$/); // one very long sentence ends at a comma
  return `${(at > cut.length * 0.4 ? cut.slice(0, at) : cut).replace(/[\s,;:–—-]+$/, '')}.`;
}

/** The author's own words, divided over at most n scenes at the ends of sentences, as evenly as possible. Nothing is left out. */
export function shareOut(script, n) {
  const all = sentencesOf(script); const parts = []; let left = count(script);
  for (let k = Math.min(n, all.length); k > 0; k--) {
    const share = left / k; let part = '';
    while (all.length > k - 1 && (!part || count(`${part} ${all[0]}`) <= share * 1.15)) part = `${part} ${all.shift()}`.trim();
    if (k === 1) part = [part, ...all.splice(0)].join(' ').trim();
    parts.push(part); left -= count(part);
  }
  return parts;
}

const TALK_SHOTS = ['close-up', 'medium shot'];
const FIRST_PERSON = {
  en: /(^|\W)(I|[Mm]y|[Ww]e|[Oo]ur)(?=\W|$)/, es: /(^|[^\p{L}])(yo|mis?|me|nosotros|nuestr[oa]s?)(?=[^\p{L}]|$)/iu, fr: /(^|[^\p{L}])(je|j['’]\p{L}+|mon|ma|mes|me|nous|notre|nos)(?=[^\p{L}]|$)/iu,
  it: /(^|[^\p{L}])(io|mi|mio|mia|miei|mie|noi|nostr[oaie])(?=[^\p{L}]|$)/iu, pt: /(^|[^\p{L}])(eu|meus?|minhas?|me|nós|noss[oa]s?)(?=[^\p{L}]|$)/iu, hi: /मैं|मेर[ाीे]|हम/, ja: /私|僕|俺|わたし/, cm: /我/,
};

const NARRATOR = /^(?:narrator|narration|voice[\s-]?over|v\.?o\.?)$/i;
const NO_NAME = /^(?:remember|note|tip|hint|warning|caution|fact|question|answer|reason|result|step|rule|lesson|moral|example|spoiler|conclusion|p\.?s\.?|first|second|third|next|finally|today|so|and|but|because)\b/i;

/**
 * The author's own words, scene by scene. A line such as "Rosa: Is it ready?" is spoken by that person, and the reply of
 * somebody else shares the scene. Everything else, and a line marked "Narrator:", is told by the narrator. Names count when
 * the video has speaking people or the author described somebody with that name, so that "Remember: never open it" is not
 * taken for a person.
 */
export function scriptScenes(brief, mode) {
  const known = (brief.characters || []).map((c) => c.name.toLowerCase());
  const rows = String(brief.script || '').split('\n').map((row) => clean(row, 3000)).filter(Boolean).map((row) => {
    const m = /^([\p{L}][\p{L}\p{M} .'’-]{0,38}?)\s*[:：]\s*(\S.*)$/u.exec(row); const name = clean(m?.[1], 40);
    if (NARRATOR.test(name)) return { told: m[2] };
    const speaks = known.includes(name.toLowerCase()) || (brief.dialogue && name.split(' ').length <= 3 && !NO_NAME.test(name));
    return m && speaks ? { speaker: name, line: m[2] } : { told: row };
  });
  const each = Math.max(sceneSeconds(brief, mode) * 2.8, rows.reduce((a, r) => a + count(r.told || r.line), 0) / 18); // words per scene
  const out = [];
  let told = '';
  const flush = () => { if (told) out.push(...shareOut(told, Math.max(1, Math.round(count(told) / each))).map((narration) => ({ narration, lines: [] }))); told = ''; };
  for (const r of rows) {
    if (r.told) { told = `${told} ${r.told}`.trim(); continue; }
    flush();
    const last = out.at(-1);
    if (last?.lines.length === 1 && last.lines[0].speaker.toLowerCase() !== r.speaker.toLowerCase()) last.lines.push(r); else out.push({ narration: '', lines: [r] });
  }
  flush();
  return out;
}
const namesIn = (scene) => [...new Map(scene.lines.map((l) => [l.speaker.toLowerCase(), l.speaker])).values()];
const speakersOf = (own) => [...new Map(own.flatMap(namesIn).map((name) => [name.toLowerCase(), name])).values()];

/** The narrator who fits the story: when it is told in the first person, that is the voice of its main character. */
export function fittingVoice(brief, plan) {
  const told = plan.scenes.map((s) => s.narration).filter(Boolean);
  const count = (c) => plan.scenes.filter((s) => s.characterIds.includes(c.id)).length;
  const main = [...plan.characters].sort((a, b) => count(b) - count(a))[0];
  const own = main && (plan.scenes.some((s) => s.dialogue.length) || told.filter((t) => FIRST_PERSON[brief.language.slice(0, 2)]?.test(t)).length > told.length / 2);
  return own ? main.voice : VOICE_FAMILIES[brief.language].female[0];
}

export function makeBrief(input = {}) {
  const language = LANGUAGES.includes(input.language) ? input.language : 'en-us';
  const mode = getMode(input.mode || 'cinematic');
  const idea = clean(input.idea, 1200);
  if (idea.length < 3) throw new Error('Write your idea first (at least a few words).');
  const script = String(input.script ?? '').replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 3000); // line breaks separate speakers
  const durationSec = Math.max(5, Math.min(90, script ? Math.round(count(script) / 2.4) : Number(input.durationSec) || 20)); // own words decide the length
  const pick = (v, set, d) => (v in set ? v : d);
  const characters = Array.isArray(input.characters) ? input.characters.slice(0, MOST_CHARACTERS).map(person) : []; const dialogue = !!input.dialogue || !!input.conversation;
  if (script && speakersOf(scriptScenes({ script, characters, dialogue }, mode)).length > MOST_CHARACTERS) throw new Error(`At most ${MOST_CHARACTERS} people can speak in one video.`);
  const narrator = input.voice && describeVoice(input.voice).lang === language ? input.voice : VOICE_FAMILIES[language].female[0];
  return {
    idea, mode: mode.id, language, durationSec, voice: narrator, speed: Math.max(0.7, Math.min(1.3, Number(input.speed) || 1)),
    script, style: clean(input.style, 200), captions: input.captions !== false,
    captionStyle: ['word-pop', 'karaoke', 'classic'].includes(input.captionStyle) ? input.captionStyle : 'word-pop',
    characters,
    music: input.music === false ? false : (MUSIC_STYLES.includes(input.music) ? input.music : null),
    sfx: input.sfx !== false,
    visuals: pick(input.visuals, VISUAL_PLANS, 'ai-video'), look: pick(input.look, VIDEO_STYLES, 'cinematic'), videoQuality: pick(input.videoQuality, VIDEO_QUALITIES, 'standard'),
    quality: ['draft', 'standard', 'high'].includes(input.quality) ? input.quality : 'standard', pace: input.pace === 'natural' ? 'natural' : 'economy', smooth: input.smooth !== false, upscale: !!input.upscale,
    dialogue, conversation: !!input.conversation, voiceAuto: input.voiceAuto ?? !input.voice, // the narrator's voice may follow the story
    seed: Number.isFinite(Number(input.seed)) ? Number(input.seed) : seedFrom(idea, Date.now()),
  };
}

export function pickVoice(language, gender, index) {
  const fam = VOICE_FAMILIES[language][gender === 'male' ? 'male' : 'female'];
  return fam[(index + 1) % fam.length];
}

// ------------------------------------------------------------------------------------------------ LLM planner

/**
 * With speaking characters, every other scene belongs to them: one person who talks to the camera, or two who talk to each
 * other. The scenes between show what they talk about. This is fixed here, because the small model forgets it when it may choose.
 */
function speaking(brief, mode, n) {
  const own = brief.script ? scriptScenes(brief, mode) : [];
  if (own.some((s) => s.lines.length)) return own.map((s) => namesIn(s).length);
  return Array.from({ length: n }, (_, i) => (i % 2 || !brief.dialogue ? 0 : brief.conversation && !own.length ? 2 : 1));
}

/** Lip-sync needs a visible mouth, but the small model sometimes turns the speaker away or hides them in the dark. */
const FACING = [
  [/,?\s*\b(?:with\s+)?(?:(?:his|her|their|the)\s+)?back\s+(?:is\s+)?(?:turned\s+)?(?:to|towards?)\s+(?:the\s+)?(?:camera|viewer|lens|us)\b/gi, ', facing the camera'],
  [/\b(?:(?:seen|shown|viewed|filmed)\s+)?from\s+(?:behind|the\s+back|the\s+side|afar|a\s+distance)\b/gi, 'seen from the front'],
  [/\b(?:facing|looking|turned|gazing|staring)\s+away(?:\s+from\s+(?:the\s+)?(?:camera|viewer|lens|us))?\b/gi, 'facing the camera'],
  [/\b(?:in|as\s+a)\s+(?:dark\s+)?silhouette\b|\bsilhouetted\b/gi, 'in soft front light'],
];
export const faceForward = (text) => FACING.reduce((t, [find, put]) => t.replace(find, put), text);

/** `talk`: how many people speak in this scene, 0 to 2. */
const sceneSchema = (talk) => {
  const str = { type: 'string' };
  const said = { speaker: str, line: str };
  const props = {
    beat: str, ...(talk === 2 ? { lines: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'object', properties: said, required: Object.keys(said) } } } : talk ? { line: str } : { narration: str }), visual: str, action: str, location: str,
    characters: { type: 'array', minItems: talk, maxItems: talk || 2, items: str },
    shot: { enum: talk ? TALK_SHOTS : SHOTS }, camera: { enum: CAMERA_MOVES }, lighting: str, sfx: { type: 'array', maxItems: 2, items: { enum: SFX_NAMES } },
  };
  return { type: 'object', properties: props, required: Object.keys(props) };
};

function schemaFor(n, brief, mode) {
  const str = { type: 'string' };
  const talk = speaking(brief, mode, n); const cast = brief.script ? speakersOf(scriptScenes(brief, mode)).length : 0;
  return {
    type: 'object',
    properties: {
      title: str, logline: str,
      characters: { type: 'array', minItems: Math.max(...talk, cast), maxItems: Math.max(3, cast), items: { type: 'object', properties: { name: str, kind: { enum: KINDS }, role: str, gender: { enum: ['female', 'male'] }, age: { type: 'integer', minimum: 1, maximum: 99 }, appearance: str, wardrobe: str }, required: ['name', 'kind', 'role', 'gender', 'age', 'appearance', 'wardrobe'] } },
      locations: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'object', properties: { name: str, description: str, lighting: str, timeOfDay: { enum: TIMES }, weather: { enum: WEATHER } }, required: ['name', 'description', 'lighting', 'timeOfDay', 'weather'] } },
      music: { enum: MUSIC_STYLES },
      scenes: talk.some(Boolean) ? { type: 'array', prefixItems: talk.map(sceneSchema) } : { type: 'array', minItems: n, maxItems: n, items: sceneSchema(0) },
    },
    required: ['title', 'logline', 'characters', 'locations', 'music', 'scenes'],
  };
}

/** Generated clips are short, so AI-video projects use more, shorter scenes. */
export const sceneSeconds = (brief, mode) => (brief.visuals === 'camera-move' ? mode.sceneSec : Math.min(mode.sceneSec, 3.6));
export function scenesFor(brief, mode) {
  const n = sceneCountFor(brief.durationSec, { ...mode, sceneSec: sceneSeconds(brief, mode) });
  return brief.script ? scriptScenes(brief, mode).length : n;
}

/** What is known before the video is written: its scenes, how long they last and who speaks. */
export function outline(brief) {
  const mode = getMode(brief.mode); const own = brief.script ? scriptScenes(brief, mode) : []; const n = scenesFor(brief, mode); const usual = brief.durationSec / n;
  const scenes = speaking(brief, mode, n).map((talks, i) => ({ talks, seconds: own[i] ? count(own[i].narration || own[i].lines.map((l) => l.line).join(' ')) / 2.6 + 0.6 : talks === 2 ? Math.max(usual, 5) : usual }));
  return { scenes: assignVisuals(scenes.map((s) => ({ ...s, characterIds: s.talks ? ['?'] : [] })), brief.visuals).map(({ characterIds, ...s }) => s), speakers: speakersOf(own), narrated: !own.length || own.some((s) => s.narration) };
}

function llmMessages(brief, mode, n) {
  const talk = speaking(brief, mode, n); const most = Math.max(...talk);
  const talking = talk.map((k, i) => (k ? i + 1 : 0)).filter(Boolean).join(', ');
  const own = brief.script ? scriptScenes(brief, mode) : []; const cast = speakersOf(own);
  const maxWords = Math.round(sceneSeconds(brief, mode) * 2.5);
  const system = [
    `You are the director and screenwriter of a vertical short video for TikTok. Output only JSON that follows the schema.`,
    `Production mode: ${mode.name}. ${mode.blurb} Voice-over tone: ${mode.tone}.`,
    `Story arc, one beat per scene, in this order: ${mode.arc.map((b, i) => `${i + 1}) ${b}`).join('; ')}. Write exactly ${n} scenes; if ${n} differs from ${mode.arc.length}, merge or split beats sensibly.`,
    `Rules:`,
    `- narration: the voice-over spoken during the scene, at most ${maxWords} words, plain spoken ${brief.language.startsWith('en') ? 'English' : 'language of the video'}, no stage directions. Scene 1 must hook the viewer in its first sentence. The last scene closes the story.`,
    `- visual: one concrete sentence with who or what is in frame and where, as it looks at the start of the shot. Describe only what a camera can see. No camera terms, no text on screen.`,
    `- action: one simple movement that really happens during the shot and fits in 3 seconds, e.g. "She turns her head towards the window and smiles" or "The fox jumps over the stream, snow flies up". One subject, one movement; no cuts, no time jumps.`,
    most === 2
      ? `- Scenes ${talking} are talking scenes: the same two characters stand or sit side by side and talk to each other. 'lines' are one remark and the reply to it, each at most ${Math.max(6, Math.round(maxWords * 0.75))} words, natural spoken language; 'speaker' is the name of who says it. 'characters' are these two names. 'visual' shows both from the front, close to the camera, both faces clearly visible, in a fitting place. 'action' is only a small gesture, e.g. "He nods slowly while she smiles"; they never walk or turn away. The other scenes show what they talk about, and 'narration' is the voice of the first of the two, who tells it in the first person.`
      : most
      ? `- Scenes ${talking} are talking scenes: one character talks straight to the viewer. 'line' is what they say, in the first person, at most ${maxWords} words. 'visual' shows them from the front, close to the camera, face clearly visible, in a fitting place. 'action' is only a small gesture, e.g. "He nods slowly and smiles"; they never walk or turn away. The other scenes show what they talk about, and 'narration' is the same person's voice going on in the first person.`
      : `- All speech is voice-over. Never describe anyone speaking or moving their lips; show actions, reactions, hands, objects and places instead.`,
    `- characters: invent at most ${Math.max(3, cast.length)} recurring people or animals only if the story needs them. 'kind' says which of the two they are, 'age' is in years, 'role' is what they are, e.g. "baker" or "dog". Give each a fixed 'appearance' (hair, face traits, build, for an animal breed and colour; at most 18 words) and 'wardrobe' (at most 12 words) that never change between scenes. They must be fictional, never real or famous people. For scenes with no person leave 'characters' empty.`,
    `- locations: 1 to 3 places. Each scene's 'location' must repeat a location name exactly. Keep time of day and weather consistent for the same place.`,
    `- shot, camera and sfx must come from the allowed values. Vary shots from scene to scene. Use sfx sparingly (0-2 per scene) and only when the sound would really be heard.`,
    `- Realistic, grounded imagery suitable for photorealistic photographs. Nothing gory, sexual, hateful or illegal.`,
  ].join('\n');
  const user = [
    `Idea: ${brief.idea}`,
    brief.style ? `Style notes: ${brief.style}` : '',
    brief.characters.length ? `Use these characters exactly: ${brief.characters.map((c) => `${c.name} (${[c.kind === 'animal' ? 'animal' : c.gender, c.age && `${c.age} years old`, c.appearance, c.wardrobe].filter(Boolean).join('; ')})`).join(' | ')}` : '',
    own.length ? `The author already wrote what is said. Repeat it word for word, scene by scene, and invent only what we see:\n${own.map((x, i) => `Scene ${i + 1}: ${x.lines.length ? x.lines.map((l) => `${l.speaker} says "${l.line}"`).join(' ') : x.narration}`).join('\n')}` : '',
    cast.length ? `These people speak and must be in 'characters' under exactly these names: ${cast.join(', ')}.` : '',
    `Target length about ${brief.durationSec} seconds in ${n} scenes.`,
  ].filter(Boolean).join('\n');
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

export async function planWithLlm(brief, llm, { onProgress, signal } = {}) {
  const mode = getMode(brief.mode);
  const n = scenesFor(brief, mode);
  const { text } = await llm.chat(llmMessages(brief, mode, n), { schema: schemaFor(n, brief, mode), maxTokens: 450 + n * 230, temperature: 0.75, signal, onProgress });
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('The language model returned an incomplete plan. Try again, or choose a shorter duration.'); }
  return normalizePlan(raw, brief, 'llm');
}

// ------------------------------------------------------------------------------------------------ template planner

const TEMPLATE_VISUALS = ['wide establishing view of the place', 'medium view of the main subject', 'close-up of an important detail', 'tense or revealing moment', 'quiet closing view'];

export function planFromTemplate(brief) {
  const mode = getMode(brief.mode);
  const n = scenesFor(brief, mode);
  const idea = clean(brief.idea, 160).replace(/[.!?]+$/, '');
  const own = brief.script ? scriptScenes(brief, mode) : null; // normalizePlan puts these words into the scenes
  const hook = ['Nobody saw this coming.', 'Here is what really happened.', 'It started with something small.', 'Look closely.', 'Remember this moment.'];
  const characters = [...brief.characters, ...[...new Set((own || []).flatMap(namesIn))].filter((name) => !brief.characters.some((c) => c.name.toLowerCase() === name.toLowerCase())).map((name) => ({ name }))].map((c) => ({ ...c, role: 'protagonist' }));
  const scenes = Array.from({ length: n }, (_, i) => {
    const beat = mode.arc[Math.min(mode.arc.length - 1, Math.floor((i * mode.arc.length) / n))];
    const narration = own ? '' : wholeSentences(i === 0 ? `${hook[(brief.seed >>> 0) % hook.length]} ${idea}.` : `${beat}.`, Math.round(sceneSeconds(brief, mode) * 2.8));
    return {
      beat, narration,
      visual: `${TEMPLATE_VISUALS[Math.min(4, Math.floor((i * 5) / n))]}: ${idea}`, location: 'Main location', characters: characters.length ? [characters[0].name] : [],
      shot: SHOTS[[3, 2, 1, 7, 3][Math.min(4, Math.floor((i * 5) / n))]], camera: mode.cameras[i % mode.cameras.length], lighting: mode.look.split(',')[1]?.trim() || 'natural light', sfx: i === 0 ? mode.sfx.slice(0, 1) : [],
    };
  });
  return normalizePlan({ title: clean(idea, 60), logline: idea, characters, locations: [{ name: 'Main location', description: idea, lighting: 'natural light', timeOfDay: 'afternoon', weather: 'overcast' }], music: mode.music, scenes }, brief, 'template');
}

// ------------------------------------------------------------------------------------------------ normalisation

const named = (text, c) => { const first = c.name.split(' ')[0].replace(/[^\p{L}\p{N}-]/gu, ''); return first.length > 1 && new RegExp(`(^|[^\\p{L}])${first}(?!\\p{L})`, 'u').test(text); };

/** Who says which line. When the small model signs both lines with one name, or with a name nobody has, they take turns. */
function whoSays(lines, pair, byName) {
  const ids = lines.map((l) => byName(pair, l.speaker)?.id);
  const clear = ids.every(Boolean) && new Set(ids).size === pair.length;
  return lines.map((l, i) => ({ characterId: clear ? ids[i] : pair[i % pair.length]?.id, line: l.line }));
}

const byName = (list, name) => { // the small model also writes "Elias" for "Elias Thorne", or "the pier" for "Old pier"
  const plain = (t) => clean(t, 80).toLowerCase().replace(/^(?:the|an?)\s+/, ''); const want = plain(name);
  const near = want ? list.filter((x) => ` ${plain(x.name)} `.includes(` ${want} `) || ` ${want} `.includes(` ${plain(x.name)} `)) : [];
  return list.find((x) => plain(x.name) === want) || (near.length === 1 ? near[0] : undefined);
};

export function normalizePlan(raw, brief, planner) {
  const mode = getMode(brief.mode);
  const script = brief.script ? scriptScenes(brief, mode) : null; // the author's words stay exactly as written, whatever the model did with them
  const sameName = (a, b) => clean(a, 40).toLowerCase() === clean(b, 40).toLowerCase();
  const own = (c) => brief.characters.find((k) => k.name && sameName(k.name, c.name)); // what the author wrote about somebody is final
  const invented = (raw.characters || []).map((c) => (mistaken(c) ? { ...c, kind: 'person' } : c));
  const cast = [...invented.map((c) => { const k = own(c); return k ? { ...c, ...k, role: k.role || c.role, wardrobe: k.wardrobe || c.wardrobe, appearance: k.appearance || c.appearance, age: k.age ?? c.age } : c; }),
    ...brief.characters.filter((k) => k.name && !invented.some((c) => sameName(k.name, c.name)))];
  const speakers = speakersOf(script || []);
  for (const name of speakers) if (!byName(cast, name)) cast.push({ name, gender: cast.at(-1)?.gender === 'female' ? 'male' : 'female' }); // forgotten by the model; two people get different voices
  const heard = new Set(speakers.map((name) => byName(cast, name)));
  cast.sort((x, y) => heard.has(y) - heard.has(x)); // nobody with lines may be left out
  const characters = cast.slice(0, MOST_CHARACTERS).map((x, i) => {
    const c = person(x);
    return { id: `c${i + 1}`, ...c, name: c.name || `Character ${i + 1}`, voice: pickVoice(brief.language, c.gender, i), seed: seedFrom(brief.seed, 'char', i), reference: null };
  });
  const locations = (raw.locations?.length ? raw.locations : [{ name: 'Main location', description: brief.idea, lighting: 'natural light', timeOfDay: 'afternoon', weather: 'overcast' }]).slice(0, 3).map((l, i) => ({
    id: `l${i + 1}`, name: clean(l.name, 60) || `Location ${i + 1}`, description: clean(l.description, 200), lighting: clean(l.lighting, 100),
    timeOfDay: TIMES.includes(l.timeOfDay) ? l.timeOfDay : 'afternoon', weather: WEATHER.includes(l.weather) ? l.weather : 'overcast',
  }));
  // The small model's weak spots, corrected deterministically: time of day must agree with the story text, and the camera must keep moving.
  const storyText = `${raw.title || ''} ${raw.logline || ''} ${(raw.scenes || []).map((x) => `${x.narration} ${x.visual}`).join(' ')}`.toLowerCase();
  for (const l of locations) {
    const here = `${l.name} ${l.description} ${l.lighting}`.toLowerCase();
    if (/\b(night|midnight|moonlit|after dark)\b/.test(here) && !['night', 'dusk'].includes(l.timeOfDay)) l.timeOfDay = 'night';
    else if (/\b(dawn|sunrise)\b/.test(here) && l.timeOfDay !== 'dawn') l.timeOfDay = 'dawn';
    else if (/\b(sunset|golden hour)\b/.test(here) && !['golden hour', 'dusk'].includes(l.timeOfDay)) l.timeOfDay = 'golden hour';
    if (/\b(night|midnight)\b/.test(storyText) && l.timeOfDay === 'midday') l.timeOfDay = 'night';
  }
  const most = Math.round(sceneSeconds(brief, mode) * 3.1);
  const written = script && raw.scenes?.length ? script.map((x, i) => {
    const s = raw.scenes[i] || raw.scenes.at(-1); const names = namesIn(x); const toCamera = !names.length && !!s.line;
    return { ...s, narration: toCamera ? '' : x.narration, line: toCamera ? x.narration : undefined, dialogue: undefined, lines: names.length ? x.lines : undefined, characters: names.length ? names : s.characters };
  }) : raw.scenes || [];
  const scenes = written.map((s, i) => {
    const say = (t) => (script ? clean(t, 600) : wholeSentences(t, most));
    const loc = byName(locations, s.location) || locations[Math.min(i, locations.length - 1)] || locations[0];
    const chars = [...new Set((s.characters || []).map((n) => byName(characters, n)).filter(Boolean))].slice(0, 2);
    if (!chars.length) chars.push(...characters.filter((c) => named(`${s.visual} ${s.action}`, c)).slice(0, 2)); // named in the description, forgotten in the list
    if (s.line && !chars.some((c) => c.kind !== 'animal')) { const c = characters.find((k) => k.kind !== 'animal'); if (c) chars.splice(0, 1, c); }
    if (s.lines?.length > 1) for (const c of characters) if (chars.length < 2 && c.kind !== 'animal' && !chars.includes(c)) chars.push(c); // a conversation needs two
    const said = s.line && chars.length ? [{ characterId: chars[0].id, line: s.line }] : s.lines ? whoSays(s.lines, chars, byName) : (s.dialogue || []).map((d) => ({ characterId: byName(characters, d.character)?.id, line: d.line }));
    return {
      id: `s${i + 1}`, index: i + 1, beat: clean(s.beat, 80), narration: say(s.narration || (said.length ? '' : s.line)),
      dialogue: said.map((d) => ({ characterId: d.characterId, line: say(d.line).slice(0, script ? 600 : 200) })).filter((d) => d.characterId && d.line).slice(0, 4),
      visual: clean(s.visual, 300), action: clean(s.action, 300), videoPrompt: '', visualKind: 'camera-move', seconds: null, upload: null, problem: null, locationId: loc.id, characterIds: chars.map((c) => c.id),
      shot: SHOTS.includes(s.shot) ? s.shot : 'medium shot', camera: CAMERA_MOVES.includes(s.camera) ? s.camera : mode.cameras[i % mode.cameras.length],
      lighting: clean(s.lighting, 100), sfx: [], _sfxPicks: (s.sfx || []).filter((x) => SFX_NAMES.includes(x)), seed: seedFrom(brief.seed, 'scene', i),
      lipSync: false, lipFace: 'largest', image: null, motion: null, audio: null, qc: null,
    };
  });
  for (const s of scenes) {
    s.lipSync = s.dialogue.length > 0;
    if (!s.lipSync) continue;
    s.lipFace = mouthOf(s.characterIds, s.dialogue);
    if (!TALK_SHOTS.includes(s.shot)) s.shot = 'medium shot'; // the mouth has to be visible
    s.visual = faceForward(s.visual); s.action = faceForward(s.action);
  }
  if (!scenes.length) throw new Error('The plan has no scenes.');
  for (const s of scenes) {
    const loc = locations.find((l) => l.id === s.locationId);
    s.sfx = brief.sfx === false ? [] : inferSfx(`${s.narration} ${s.visual} ${loc?.name || ''} ${loc?.description || ''}`, s._sfxPicks, mode);
    delete s._sfxPicks;
  }
  scenes.forEach((s, i) => {
    const prev = scenes[i - 1]?.camera;
    if (s.camera === 'static' || s.camera === prev) {
      const pool = mode.cameras.filter((c) => c !== prev && c !== 'static');
      s.camera = pool[i % pool.length] || 'push_in';
    }
  });
  assignVisuals(scenes, brief.visuals);
  return {
    planner, title: clean(raw.title, 80) || clean(brief.idea, 60), logline: clean(raw.logline, 240), mode: mode.id,
    // the production mode decides the sound of the video (the small model's pick was unreliable); the author can still override it
    music: { style: mode.music, key: null, seed: seedFrom(brief.seed, 'music') },
    grade: mode.grade, characters, locations, scenes,
  };
}

/** Decide which scenes get AI video. A scene with a known character starts from their picture, so the face stays the same. */
export function assignVisuals(scenes, visuals) {
  const n = scenes.length;
  const ai = visuals === 'ai-video' ? () => true : visuals === 'mixed' ? (i) => i === 0 || i === n - 1 || i === Math.round((n - 1) * 0.6) : () => false;
  scenes.forEach((s, i) => { s.visualKind = ai(i) ? (s.characterIds.length ? 'photo-video' : 'ai-video') : 'camera-move'; });
  return scenes;
}

export function newScene(plan, brief, id) {
  const mode = getMode(plan.mode);
  return { id, index: plan.scenes.length + 1, beat: '', narration: '', dialogue: [], visual: '', action: '', videoPrompt: '', visualKind: brief.visuals === 'camera-move' ? 'camera-move' : 'ai-video', seconds: null, upload: null, problem: null,
    locationId: plan.locations[0].id, characterIds: [], shot: 'medium shot', camera: mode.cameras[plan.scenes.length % mode.cameras.length], lighting: '', sfx: [], seed: seedFrom(brief.seed, id), lipSync: false, lipFace: 'largest', image: null, motion: null, audio: null, qc: null };
}

/** An empty project for people who want to build every scene themselves. */
export function blankPlan(brief) {
  const mode = getMode(brief.mode);
  const plan = { planner: 'manual', title: clean(brief.idea, 60), logline: '', mode: mode.id, music: { style: mode.music, key: null, seed: seedFrom(brief.seed, 'music') }, grade: mode.grade, characters: [],
    locations: [{ id: 'l1', name: 'Main location', description: '', lighting: '', timeOfDay: 'afternoon', weather: 'clear' }], scenes: [] };
  plan.scenes.push(newScene(plan, brief, 's1'));
  return plan;
}

/** Rewrite one scene as the author asks, keeping the story around it. */
export async function rewriteScene(brief, plan, scene, instruction, llm, { signal, onProgress } = {}) {
  const mode = getMode(plan.mode);
  const near = plan.scenes.filter((s) => Math.abs(s.index - scene.index) <= 2).map((s) => `${s.index}${s.id === scene.id ? ' (rewrite this one)' : ''}: ${s.narration || s.dialogue.map((d) => d.line).join(' ')} | ${s.visual} ${s.action || ''}`).join('\n');
  const maxWords = Math.round(sceneSeconds(brief, mode) * 2.5);
  const schema = { type: 'object', properties: { narration: { type: 'string' }, visual: { type: 'string' }, action: { type: 'string' } }, required: ['narration', 'visual', 'action'] };
  const { text } = await llm.chat([
    { role: 'system', content: `You rewrite one scene of a short vertical video called "${plan.title}". Output only JSON. narration: spoken voice-over, at most ${maxWords} words, in ${LANGUAGE_NAMES[brief.language]}. visual: one sentence, in English, with who or what is in frame and where. action: one simple movement, in English, that fits in 3 seconds. Keep names, places and the story consistent with the scenes around it.` },
    { role: 'user', content: `Scenes:\n${near}\n\nWhat to change: ${instruction || 'Make it more vivid and surprising.'}` },
  ], { schema, maxTokens: 320, temperature: 0.8, signal, onProgress });
  const r = JSON.parse(text);
  return { narration: scene.dialogue.length ? scene.narration : wholeSentences(r.narration, Math.round(maxWords * 1.25)), visual: clean(r.visual, 300), action: clean(r.action, 300) };
}

/** Expand a short idea into the kind of description the video model follows best. */
export async function suggestPrompt(idea, llm, { fromPicture, signal, onProgress } = {}) {
  const { text } = await llm.chat([
    { role: 'system', content: `You write prompts for a video generator that makes one 3-second vertical shot. Output only JSON {"prompt": "..."}. Write 2 or 3 plain English sentences, 40 to 70 words: ${fromPicture ? 'the picture already exists, so describe only what moves and how (subject, hair, clothes, water, light), and keep everything else as it is' : 'the subject with concrete looks, the place and light, then exactly one simple movement'}. No cuts, no text on screen, no dialogue, no camera brand names, no real or famous people. Keep the author's idea.` },
    { role: 'user', content: idea },
  ], { schema: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] }, maxTokens: 220, temperature: 0.7, signal, onProgress });
  return clean(JSON.parse(text).prompt, 900);
}

// ------------------------------------------------------------------------------------------------ prompts & continuity

const sentence = (x) => { const t = clean(x, 700).replace(/[,;:\s]+$/, ''); return t ? `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}` : ''; };

/** With a shallow depth of field, one of two people would be a blur. */
const allSharp = (text, cast) => (cast.length === 2 ? text.replace(/(?:,\s*)?shallow depth of field/g, '') : text);

/** The description sent to the video model. Built from the same character, place and time records in every scene. */
export function videoPrompt(plan, scene, brief) {
  const camera = CAMERA_PHRASES[scene.camera] || '';
  const cast = scene.characterIds.map((id) => plan.characters.find((c) => c.id === id)).filter(Boolean);
  const style = allSharp(VIDEO_STYLES[brief?.look]?.text || VIDEO_STYLES.cinematic.text, cast);
  if (scene.videoPrompt) return [sentence(scene.videoPrompt), camera, style].filter(Boolean).join(' ').slice(0, 1500);
  const loc = plan.locations.find((l) => l.id === scene.locationId) || plan.locations[0];
  const people = cast.map((c, i) => [describe(c), cast.length === 2 && `on the ${i ? 'right' : 'left'}`, looks(c)].filter(Boolean).join(', '));
  const plain = (t) => withoutNames(t, [...cast, ...plan.characters.filter((c) => !cast.includes(c))]);
  const weather = loc.weather === 'indoors' || loc.weather === 'clear' ? '' : loc.weather;
  const talk = !scene.lipSync ? '' : cast.length === 2 ? 'The two talk to each other; both faces stay turned to the front and clearly visible, the heads move only a little'
    : 'The person talks to the camera; the face stays turned to the front and clearly visible, the head moves only a little';
  const parts = scene.visualKind === 'photo-video'
    ? [plain(scene.action) || 'Natural, lifelike movement', plain(scene.visual)]
    : [`${scene.shot}: ${plain(scene.visual) || loc.description}`, ...people, plain(scene.action), loc.description, [loc.timeOfDay, weather].filter(Boolean).join(', '), scene.lighting || loc.lighting];
  return [...parts.map(sentence).filter(Boolean), sentence(talk), camera, brief?.style ? sentence(brief.style) : '', style].filter(Boolean).join(' ').slice(0, 1500);
}

/** Sound effects are only kept when the scene's own words justify them; ambient beds are inferred from the place. */
const SFX_CUES = {
  rain: /\b(rain|drizzle|downpour|storm)/, wind: /\b(wind|windy|breeze|gusts?)\b/, thunder: /\b(thunder|lightning|storm)/, heartbeat: /\b(heart|pulse|panic|dread|fear|afraid)/,
  footsteps: /\b(walk|step|stroll|run|ran|approach|follow|corridor|hallway|stairs)/, whoosh: /\b(swipe|rush|spin|sweep|fast|dash|fly|flies)/, impact: /\b(slam|crash|bang|drop|smash|explod|hit)/,
  clock: /\b(clock|tick|watch|midnight|hour)/, city: /\b(city|street|traffic|downtown|crowd|market)/, fire: /\b(fire|flame|burn|candle|fireplace|campfire|embers)/,
  knock: /\b(knock|door)/, phone: /\b(phone|call|message|buzz|notification)/, shutter: /\b(photograph|photo|camera|picture|snapshot)/, birds: /\b(bird|dawn|morning|forest|garden|meadow)/,
  waves: /\b(sea|ocean|wave|harbou?r|shore|beach|pier|lake|boat|coast)/, drip: /\b(drip|leak|cave|damp|basement|cellar|tap|sewer)/, room_tone: /\b(room|library|office|kitchen|apartment|indoors)/, riser: /$^/,
};
const AMBIENT_ORDER = ['waves', 'rain', 'city', 'birds', 'wind', 'fire', 'room_tone'];
export function inferSfx(text, llmPicks = [], mode) {
  const t = text.toLowerCase();
  const kept = llmPicks.filter((n) => (SFX_CUES[n] ? SFX_CUES[n].test(t) : false) || (mode?.sfx || []).includes(n) && n !== 'impact' && n !== 'whoosh' && n !== 'drip' && n !== 'heartbeat');
  const ambient = AMBIENT_ORDER.find((n) => SFX_CUES[n].test(t) && !kept.includes(n));
  return [...kept, ...(ambient && kept.length < 2 ? [ambient] : [])].slice(0, 2);
}

const FACE_SHOTS = new Set(['extreme close-up', 'close-up', 'medium shot', 'over-the-shoulder', 'low angle', 'high angle']);
const NARROW = new Set(['extreme close-up', 'close-up', 'over-the-shoulder']);

/** Compose the image prompt for a scene from locked continuity facts (character, place, time, weather, light). */
export function scenePrompt(plan, scene, brief) {
  const mode = getMode(plan.mode);
  const loc = plan.locations.find((l) => l.id === scene.locationId) || plan.locations[0];
  const chars = scene.characterIds.map((id) => plan.characters.find((c) => c.id === id)).filter(Boolean);
  const weather = loc.weather === 'indoors' ? 'indoors' : loc.weather === 'clear' ? '' : loc.weather;
  const shot = chars.length === 2 && NARROW.has(scene.shot) ? 'medium shot' : scene.shot; // two faces do not fit side by side any closer
  const look = scene.lipSync && 'looking at the camera, face clearly visible';
  const place = [chars.length === 2 && 'everyone in sharp focus', loc.description, [loc.timeOfDay, weather].filter(Boolean).join(', '), scene.lighting || loc.lighting, allSharp(mode.look, chars), brief?.style];
  const fine = (list) => `${list.some((c) => c.kind !== 'animal') ? 'natural skin texture, ' : ''}35mm, high detail`;
  const tidy = (list) => list.filter(Boolean).map((t) => t.replace(/[\s.!?;,]+$/, ''));
  return {
    parts: tidy([`RAW photo, ${shot}${chars.length ? ` of ${describeAll(chars)}` : ''}`, withoutNames(scene.visual, [...chars, ...plan.characters.filter((c) => !chars.includes(c))]), look, ...chars.map(looks), ...place, fine(chars)]),
    people: chars.length === 2 ? chars.map((c) => tidy([`RAW photo, ${c.kind !== 'animal' && chars.some((x) => x.kind === 'animal') ? 'full body wide shot' : shot} of ${describe(c)}`, looks(c), c.kind !== 'animal' && look, ...place, fine([c])])) : [], // each is also described alone, for their own half
    against: against(chars),
    refs: chars.map((c) => c.reference?.embedding || null), // in their places; null: no learned face
    ipScale: FACE_SHOTS.has(scene.shot) ? 0.62 : 0.35,
    hasPerson: chars.length > 0,
  };
}

export function characterPrompt(c) {
  return { parts: [`RAW photo, portrait of ${describe(c)}`, looks(c), 'looking at the camera, plain soft background', 'soft natural light, natural skin texture, 85mm, high detail'].filter(Boolean), against: against([c]) };
}

export const listModes = () => MODES.map(({ id, name, blurb, arc, sceneSec, music, grade }) => ({ id, name, blurb, arc, sceneSec, music, grade }));
export { GRADES, getMode };
