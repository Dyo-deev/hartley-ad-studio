/**
 * The descriptions that are sent to the picture model and to the video model, and the sounds a scene gets.
 * Built from the same character, place and time records in every scene, so that the scenes of a video fit together.
 */
import { getMode } from './modes.mjs';
import { against, describe, describeAll, looks, noun, withoutNames } from './people.mjs';
import { CAMERA_PHRASES, VIDEO_STYLES } from './video-specs.mjs';

export const clean = (s, max = 400) => String(s ?? '').replace(/\s+/g, ' ').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
const sentence = (x) => { const t = clean(x, 700).replace(/[,;:\s]+$/, ''); return t ? `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}` : ''; };

/** With a shallow depth of field, one of two people would be a blur. */
const allSharp = (text, cast) => (cast.length === 2 ? text.replace(/(?:,\s*)?shallow depth of field/g, '') : text);

/**
 * The movement of a scene whose mouths are matched to the voice afterwards. Measured on test clips of two people: told that
 * they "talk to each other", or given something to do, they turn to each other and a hand or steam passes in front of a face;
 * told to look into the camera, both faces stay frontal in every frame. So such a scene gets no action of its own.
 * The mouths stay closed: the lip-sync opens them, and nobody may seem to talk while the other one speaks.
 */
function facing(cast) {
  const people = cast.filter((c) => c.kind !== 'animal').map((c) => `${/^[aeiou]/.test(noun(c)) ? 'an' : 'a'} ${noun(c)}`);
  if (!people.length) return '';
  return people.length > 1
    ? `${people.join(' and ')} look straight into the camera from beginning to end. Both faces stay frontal and clearly visible, their heads stay still. They only blink and breathe, with a calm, friendly look`
    : `${people[0]} looks straight into the camera from beginning to end. The face stays frontal and clearly visible, the head stays still. Only blinking and breathing, with a calm, friendly look`;
}

/**
 * The description sent to the video model. Built from the same character, place and time records in every scene.
 * `lips`: can a mouth be matched to the voice on this computer? Without that, people who speak are shown doing something.
 */
export function videoPrompt(plan, scene, brief, { lips = true } = {}) {
  const camera = CAMERA_PHRASES[scene.camera] || '';
  const cast = scene.characterIds.map((id) => plan.characters.find((c) => c.id === id)).filter(Boolean);
  const style = allSharp(VIDEO_STYLES[brief?.look]?.text || VIDEO_STYLES.cinematic.text, cast);
  if (scene.videoPrompt) return [sentence(scene.videoPrompt), camera, style].filter(Boolean).join(' ').slice(0, 1500);
  const loc = plan.locations.find((l) => l.id === scene.locationId) || plan.locations[0];
  const people = cast.map((c, i) => [describe(c), cast.length === 2 && `on the ${i ? 'right' : 'left'}`, looks(c)].filter(Boolean).join(', '));
  const plain = (t) => withoutNames(t, [...cast, ...plan.characters.filter((c) => !cast.includes(c))]);
  const weather = loc.weather === 'indoors' || loc.weather === 'clear' ? '' : loc.weather;
  const face = scene.lipSync && lips ? facing(cast) : '';
  // A camera that moves closes in on one face: in a test clip a slow push-in pushed the second speaker half out of the
  // picture before his line. While somebody speaks towards the camera, the camera stays still.
  const still = face ? CAMERA_PHRASES.static : camera;
  const moves = face || plain(scene.action);
  const parts = scene.visualKind === 'photo-video'
    ? [moves || 'Natural, lifelike movement', plain(scene.visual)]
    : [`${scene.shot}: ${plain(scene.visual) || loc.description}`, ...people, moves, loc.description, [loc.timeOfDay, weather].filter(Boolean).join(', '), scene.lighting || loc.lighting];
  return [...parts.map(sentence).filter(Boolean), still, brief?.style ? sentence(brief.style) : '', style].filter(Boolean).join(' ').slice(0, 1500);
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
