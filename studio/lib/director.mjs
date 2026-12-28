/**
 * AI Director: idea -> concept -> script -> characters/locations -> storyboard -> per-scene image prompts.
 * Two planners: the local language model (real writing) and a labelled template planner (structure only).
 */
import { createHash } from 'node:crypto';
import { CAMERA_MOVES, GRADES, MODES, MUSIC_STYLES, SFX_NAMES, SHOTS, TIMES, WEATHER, describeVoice, getMode, sceneCountFor } from './modes.mjs';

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
const words = (s) => clean(s, 2000).split(' ').filter(Boolean);

export function makeBrief(input = {}) {
  const language = LANGUAGES.includes(input.language) ? input.language : 'en-us';
  const mode = getMode(input.mode || 'cinematic');
  const idea = clean(input.idea, 1200);
  if (idea.length < 3) throw new Error('Write your idea first (at least a few words).');
  const durationSec = Math.max(10, Math.min(60, Number(input.durationSec) || 20));
  const narrator = input.voice && describeVoice(input.voice).lang === language ? input.voice : VOICE_FAMILIES[language].female[0];
  return {
    idea, mode: mode.id, language, durationSec, voice: narrator, speed: Math.max(0.7, Math.min(1.3, Number(input.speed) || 1)),
    script: clean(input.script, 3000), style: clean(input.style, 200), captions: input.captions !== false,
    captionStyle: ['word-pop', 'karaoke', 'classic'].includes(input.captionStyle) ? input.captionStyle : 'word-pop',
    characters: Array.isArray(input.characters) ? input.characters.slice(0, 3).map((c) => ({ name: clean(c.name, 40), appearance: clean(c.appearance, 200), wardrobe: clean(c.wardrobe, 120), gender: c.gender === 'male' ? 'male' : 'female' })) : [],
    music: input.music === false ? false : (MUSIC_STYLES.includes(input.music) ? input.music : null),
    sfx: input.sfx !== false,
    seed: Number.isFinite(Number(input.seed)) ? Number(input.seed) : seedFrom(idea, Date.now()),
  };
}

function pickVoice(language, gender, index) {
  const fam = VOICE_FAMILIES[language][gender === 'male' ? 'male' : 'female'];
  return fam[(index + 1) % fam.length];
}

// ------------------------------------------------------------------------------------------------ LLM planner

function schemaFor(n, brief) {
  const str = { type: 'string' };
  return {
    type: 'object',
    properties: {
      title: str, logline: str,
      characters: { type: 'array', maxItems: 3, items: { type: 'object', properties: { name: str, role: str, gender: { enum: ['female', 'male'] }, appearance: str, wardrobe: str }, required: ['name', 'role', 'gender', 'appearance', 'wardrobe'] } },
      locations: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'object', properties: { name: str, description: str, lighting: str, timeOfDay: { enum: TIMES }, weather: { enum: WEATHER } }, required: ['name', 'description', 'lighting', 'timeOfDay', 'weather'] } },
      music: { enum: MUSIC_STYLES },
      scenes: {
        type: 'array', minItems: n, maxItems: n,
        items: { type: 'object', properties: {
          beat: str, narration: str, visual: str, location: str, characters: { type: 'array', maxItems: 2, items: str },
          shot: { enum: SHOTS }, camera: { enum: CAMERA_MOVES }, lighting: str, sfx: { type: 'array', maxItems: 2, items: { enum: SFX_NAMES } },
        }, required: ['beat', 'narration', 'visual', 'location', 'characters', 'shot', 'camera', 'lighting', 'sfx'] },
      },
    },
    required: ['title', 'logline', 'characters', 'locations', 'music', 'scenes'],
  };
}

function llmMessages(brief, mode, n) {
  const maxWords = Math.round(mode.sceneSec * 2.6);
  const system = [
    `You are the director and screenwriter of a vertical short video for TikTok. Output only JSON that follows the schema.`,
    `Production mode: ${mode.name}. ${mode.blurb} Voice-over tone: ${mode.tone}.`,
    `Story arc, one beat per scene, in this order: ${mode.arc.map((b, i) => `${i + 1}) ${b}`).join('; ')}. Write exactly ${n} scenes; if ${n} differs from ${mode.arc.length}, merge or split beats sensibly.`,
    `Rules:`,
    `- narration: the voice-over spoken during the scene, at most ${maxWords} words, plain spoken ${brief.language.startsWith('en') ? 'English' : 'language of the video'}, no stage directions. Scene 1 must hook the viewer in its first sentence. The last scene closes the story.`,
    `- visual: one concrete, photographable sentence: who or what is in frame, what they do, where. Describe only what a camera can see. No camera terms, no text on screen.`,
    `- All speech is voice-over. Never describe anyone speaking, mouths moving or lip movement; show actions, reactions, hands, objects and places instead.`,
    `- characters: invent at most 3 recurring people only if the story needs them. Give each a fixed 'appearance' (age, hair, face traits, build; at most 20 words) and 'wardrobe' (at most 12 words) that never change between scenes. They must be fictional, never real or famous people. For scenes with no person leave 'characters' empty.`,
    `- locations: 1 to 3 places. Each scene's 'location' must repeat a location name exactly. Keep time of day and weather consistent for the same place.`,
    `- shot, camera and sfx must come from the allowed values. Vary shots from scene to scene. Use sfx sparingly (0-2 per scene) and only when the sound would really be heard.`,
    `- Realistic, grounded imagery suitable for photorealistic photographs. Nothing gory, sexual, hateful or illegal.`,
  ].join('\n');
  const user = [
    `Idea: ${brief.idea}`,
    brief.style ? `Style notes: ${brief.style}` : '',
    brief.characters.length ? `Use these characters exactly: ${brief.characters.map((c) => `${c.name} (${c.gender}; ${c.appearance}; ${c.wardrobe})`).join(' | ')}` : '',
    brief.script ? `The author wrote this narration. Keep its wording and split it across the scenes in order:\n${brief.script}` : '',
    `Target length about ${brief.durationSec} seconds in ${n} scenes.`,
  ].filter(Boolean).join('\n');
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

export async function planWithLlm(brief, llm, { onProgress, signal } = {}) {
  const mode = getMode(brief.mode);
  const n = sceneCountFor(brief.durationSec, mode);
  const { text } = await llm.chat(llmMessages(brief, mode, n), { schema: schemaFor(n, brief), maxTokens: 400 + n * 190, temperature: 0.75, signal, onProgress });
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('The language model returned an incomplete plan. Try again, or choose a shorter duration.'); }
  return normalizePlan(raw, brief, 'llm');
}

// ------------------------------------------------------------------------------------------------ template planner

const TEMPLATE_VISUALS = ['wide establishing view of the place', 'medium view of the main subject', 'close-up of an important detail', 'tense or revealing moment', 'quiet closing view'];

export function planFromTemplate(brief) {
  const mode = getMode(brief.mode);
  const n = sceneCountFor(brief.durationSec, mode);
  const idea = clean(brief.idea, 160).replace(/[.!?]+$/, '');
  const sentences = brief.script ? (brief.script.match(/[^.!?]+[.!?]*/g) || [brief.script]).map((s) => s.trim()).filter(Boolean) : [];
  const per = sentences.length ? Math.ceil(sentences.length / n) : 0;
  const hook = ['Nobody saw this coming.', 'Here is what really happened.', 'It started with something small.', 'Look closely.', 'Remember this moment.'];
  const characters = brief.characters.map((c) => ({ ...c, role: 'protagonist' }));
  const scenes = Array.from({ length: n }, (_, i) => {
    const beat = mode.arc[Math.min(mode.arc.length - 1, Math.floor((i * mode.arc.length) / n))];
    const narration = per ? sentences.slice(i * per, (i + 1) * per).join(' ') : (i === 0 ? `${hook[(brief.seed >>> 0) % hook.length]} ${idea}.` : `${beat}.`);
    return {
      beat, narration: words(narration).slice(0, Math.round(mode.sceneSec * 2.8)).join(' '),
      visual: `${TEMPLATE_VISUALS[Math.min(4, Math.floor((i * 5) / n))]}: ${idea}`, location: 'Main location', characters: characters.length ? [characters[0].name] : [],
      shot: SHOTS[[3, 2, 1, 7, 3][Math.min(4, Math.floor((i * 5) / n))]], camera: mode.cameras[i % mode.cameras.length], lighting: mode.look.split(',')[1]?.trim() || 'natural light', sfx: i === 0 ? mode.sfx.slice(0, 1) : [],
    };
  });
  return normalizePlan({ title: clean(idea, 60), logline: idea, characters, locations: [{ name: 'Main location', description: idea, lighting: 'natural light', timeOfDay: 'afternoon', weather: 'overcast' }], music: mode.music, scenes }, brief, 'template');
}

// ------------------------------------------------------------------------------------------------ normalisation

export function normalizePlan(raw, brief, planner) {
  const mode = getMode(brief.mode);
  const characters = (raw.characters || []).slice(0, 3).map((c, i) => ({
    id: `c${i + 1}`, name: clean(c.name, 40) || `Character ${i + 1}`, role: clean(c.role, 60), gender: c.gender === 'male' ? 'male' : 'female',
    appearance: clean(c.appearance, 220), wardrobe: clean(c.wardrobe, 120),
    voice: pickVoice(brief.language, c.gender === 'male' ? 'male' : 'female', i), seed: seedFrom(brief.seed, 'char', i), reference: null,
  }));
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
  const byName = (list, name) => list.find((x) => x.name.toLowerCase() === clean(name, 80).toLowerCase());
  const maxWords = Math.round(mode.sceneSec * 3.1);
  const scenes = (raw.scenes || []).map((s, i) => {
    const loc = byName(locations, s.location) || locations[Math.min(i, locations.length - 1)] || locations[0];
    const chars = (s.characters || []).map((n) => byName(characters, n)).filter(Boolean);
    return {
      id: `s${i + 1}`, index: i + 1, beat: clean(s.beat, 80), narration: words(s.narration).slice(0, maxWords).join(' '),
      dialogue: [], visual: clean(s.visual, 260), locationId: loc.id, characterIds: chars.map((c) => c.id),
      shot: SHOTS.includes(s.shot) ? s.shot : 'medium shot', camera: CAMERA_MOVES.includes(s.camera) ? s.camera : mode.cameras[i % mode.cameras.length],
      lighting: clean(s.lighting, 100), sfx: [], _sfxPicks: (s.sfx || []).filter((x) => SFX_NAMES.includes(x)), seed: seedFrom(brief.seed, 'scene', i),
      image: null, motion: null, audio: null, qc: null,
    };
  });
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
  return {
    planner, title: clean(raw.title, 80) || clean(brief.idea, 60), logline: clean(raw.logline, 240), mode: mode.id,
    // the production mode decides the sound of the video (the small model's pick was unreliable); the author can still override it
    music: { style: mode.music, key: null, seed: seedFrom(brief.seed, 'music') },
    grade: mode.grade, characters, locations, scenes,
  };
}

// ------------------------------------------------------------------------------------------------ prompts & continuity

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

/** Compose the image prompt for a scene from locked continuity facts (character, place, time, weather, light). */
export function scenePrompt(plan, scene, brief) {
  const mode = getMode(plan.mode);
  const loc = plan.locations.find((l) => l.id === scene.locationId) || plan.locations[0];
  const chars = scene.characterIds.map((id) => plan.characters.find((c) => c.id === id)).filter(Boolean);
  const people = chars.map((c) => [c.appearance, c.wardrobe].filter(Boolean).join(', '));
  const weather = loc.weather === 'indoors' ? 'indoors' : loc.weather === 'clear' ? '' : loc.weather;
  const parts = [
    scene.shot,
    ...people,
    scene.visual,
    loc.description,
    [loc.timeOfDay, weather].filter(Boolean).join(', '),
    scene.lighting || loc.lighting,
    mode.look,
    brief?.style,
    'RAW photo, natural skin texture, 35mm, high detail',
  ].filter(Boolean);
  return {
    parts,
    refs: chars.map((c) => c.reference?.embedding).filter(Boolean),
    ipScale: FACE_SHOTS.has(scene.shot) ? 0.62 : 0.35,
    hasPerson: chars.length > 0,
  };
}

export function characterPrompt(c) {
  return { parts: ['portrait photo, looking at the camera, plain soft background', c.appearance, c.wardrobe, 'soft natural light, RAW photo, natural skin texture, 85mm, high detail'].filter(Boolean) };
}

export const listModes = () => MODES.map(({ id, name, blurb, arc, sceneSec, music, grade }) => ({ id, name, blurb, arc, sceneSec, music, grade }));
export { GRADES, getMode };
