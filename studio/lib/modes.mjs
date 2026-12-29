/**
 * The 17 production modes. Each one defines a narrative arc, a visual language, camera habits, sound and grade,
 * so the Director produces genuinely different videos instead of one viral template.
 */

export const CAMERA_MOVES = ['push_in', 'pull_out', 'pan_left', 'pan_right', 'tilt_up', 'tilt_down', 'orbit_left', 'orbit_right', 'handheld', 'static'];
export const SHOTS = ['extreme close-up', 'close-up', 'medium shot', 'wide shot', 'over-the-shoulder', 'low angle', 'high angle', 'detail shot', 'silhouette', 'back view'];
export const MUSIC_STYLES = ['tense', 'dark', 'mystery', 'emotional', 'warm', 'dreamy', 'nature', 'documentary', 'playful', 'uplifting', 'epic', 'action'];
export const SFX_NAMES = ['rain', 'wind', 'thunder', 'heartbeat', 'footsteps', 'whoosh', 'impact', 'riser', 'clock', 'room_tone', 'city', 'fire', 'knock', 'phone', 'shutter', 'birds', 'waves', 'drip'];
export const TIMES = ['dawn', 'morning', 'midday', 'afternoon', 'golden hour', 'dusk', 'night'];
export const WEATHER = ['clear', 'overcast', 'rain', 'fog', 'snow', 'windy', 'stormy', 'indoors'];
export const GRADES = ['natural', 'cinematic', 'cold', 'warm', 'noir', 'vivid', 'faded'];

const mode = (id, name, o) => ({ id, name, ...o });

export const MODES = [
  mode('cinematic', 'Cinematic', { blurb: 'Film-style visuals, deliberate pacing, a clear emotional turn.', arc: ['Striking opening image', 'Establish the world', 'Rising tension', 'Turning point', 'Resolution image'],
    look: 'cinematic film still, anamorphic lens, shallow depth of field, soft contrast, film grain', grade: 'cinematic', music: 'epic', sfx: ['wind'], cameras: ['push_in', 'orbit_right', 'pull_out', 'pan_left'], sceneSec: 5, tone: 'measured, evocative voice-over', speed: 0.95 }),
  mode('short-film', 'Short film', { blurb: 'A tiny complete story: character, want, obstacle, change.', arc: ['Character in their ordinary world', 'Something disrupts it', 'The attempt', 'The cost', 'A changed ending'],
    look: 'cinematic film still, natural light, 35mm, shallow depth of field, subtle grain', grade: 'cinematic', music: 'emotional', sfx: ['room_tone'], cameras: ['push_in', 'handheld', 'orbit_left', 'pull_out'], sceneSec: 5, tone: 'intimate, understated narration', speed: 0.95 }),
  mode('horror', 'Horror', { blurb: 'Dread through suggestion: shadows, silence, a wrong detail.', arc: ['Normal but off', 'The first wrong detail', 'Isolation', 'The thing seen', 'A final unsettling sting'],
    look: 'horror film still, dim practical light, deep shadows, desaturated, fog, unsettling atmosphere, film grain', grade: 'cold', music: 'dark', sfx: ['heartbeat', 'wind', 'drip'], cameras: ['push_in', 'handheld', 'tilt_down', 'static'], sceneSec: 5, tone: 'hushed, slow, unsettling whisper', speed: 0.9 }),
  mode('mystery', 'Mystery', { blurb: 'A question the viewer must see answered.', arc: ['A strange discovery', 'Clues', 'A false lead', 'The reveal', 'A lingering question'],
    look: 'moody cinematic still, low-key lighting, rain-slick surfaces, muted colours, film grain', grade: 'noir', music: 'mystery', sfx: ['rain', 'clock'], cameras: ['push_in', 'pan_right', 'handheld', 'orbit_left'], sceneSec: 5, tone: 'low, curious, deliberate narration', speed: 0.95 }),
  mode('emotional', 'Emotional', { blurb: 'Quiet, human, built on small moments.', arc: ['A small true moment', 'What it means', 'The memory', 'The release', 'Warm closing image'],
    look: 'intimate documentary portrait, soft window light, warm tones, shallow depth of field, natural skin texture', grade: 'warm', music: 'emotional', sfx: ['room_tone'], cameras: ['push_in', 'static', 'orbit_right', 'pull_out'], sceneSec: 5.5, tone: 'soft, sincere, unhurried narration', speed: 0.92 }),
  mode('comedy', 'Comedy', { blurb: 'Setup, escalation, punchline, with a deadpan voice.', arc: ['Normal situation', 'Small problem', 'It escalates absurdly', 'The punchline', 'Tag'],
    look: 'bright natural light, candid photo, vivid colours, wide-angle lens, everyday setting', grade: 'vivid', music: 'playful', sfx: ['whoosh', 'impact'], cameras: ['push_in', 'handheld', 'pan_left', 'static'], sceneSec: 4, tone: 'deadpan, dry, quick', speed: 1.05 }),
  mode('documentary', 'Documentary', { blurb: 'Observed, factual and calm, with a clear through-line.', arc: ['What we are looking at', 'Where it comes from', 'How it works', 'Why it matters', 'What happens next'],
    look: 'documentary photography, natural available light, realistic colours, 35mm', grade: 'natural', music: 'documentary', sfx: ['room_tone'], cameras: ['pan_right', 'push_in', 'static', 'tilt_up'], sceneSec: 5.5, tone: 'clear, warm, authoritative narration', speed: 1.0 }),
  mode('historical', 'Historical', { blurb: 'A period moment brought to life.', arc: ['The setting and the date', 'The people', 'The turning event', 'The consequence', 'How it echoes today'],
    look: 'historical period photograph, sepia-leaning palette, natural window light, authentic period costume, film grain', grade: 'faded', music: 'documentary', sfx: ['wind', 'footsteps'], cameras: ['pan_right', 'push_in', 'static', 'orbit_left'], sceneSec: 5.5, tone: 'steady, storytelling narration', speed: 0.97 }),
  mode('educational', 'Educational', { blurb: 'One idea explained simply and visually.', arc: ['The question', 'The simple answer', 'An example', 'A common mistake', 'The takeaway'],
    look: 'clean bright photo, soft studio light, neutral background, sharp detail', grade: 'natural', music: 'uplifting', sfx: ['whoosh'], cameras: ['push_in', 'pan_left', 'static', 'tilt_up'], sceneSec: 5, tone: 'friendly, clear, energetic narration', speed: 1.05 }),
  mode('fantasy', 'Fantasy', { blurb: 'A world with its own rules and wonder.', arc: ['A glimpse of the world', 'The call', 'The crossing', 'The test', 'The price or prize'],
    look: 'fantasy film still, volumetric light, misty landscape, rich colours, cinematic wide lens, realistic textures', grade: 'cinematic', music: 'epic', sfx: ['wind', 'whoosh'], cameras: ['push_in', 'orbit_right', 'tilt_up', 'pull_out'], sceneSec: 5, tone: 'grand, storyteller narration', speed: 0.95 }),
  mode('sci-fi', 'Sci-fi', { blurb: 'A near-future idea shown with grounded detail.', arc: ['The world as it is', 'The anomaly', 'The discovery', 'The consequence', 'The question for us'],
    look: 'science fiction film still, cool neon accents, clean futuristic architecture, practical lighting, anamorphic flare, grain', grade: 'cold', music: 'tense', sfx: ['room_tone', 'riser'], cameras: ['push_in', 'orbit_left', 'pan_right', 'pull_out'], sceneSec: 5, tone: 'calm, precise narration', speed: 0.97 }),
  mode('everyday-realism', 'Everyday realism', { blurb: 'Ordinary life, shot like a phone video of something true.', arc: ['A normal moment', 'A detail you recognise', 'The small tension', 'The honest reaction', 'It is okay'],
    look: 'candid smartphone photo, ordinary room, available light, natural imperfect framing, realistic skin', grade: 'natural', music: 'warm', sfx: ['room_tone'], cameras: ['handheld', 'push_in', 'static', 'pan_right'], sceneSec: 4.5, tone: 'relaxed, conversational voice-over', speed: 1.0 }),
  mode('pov', 'POV', { blurb: 'Seen through the narrator\'s own eyes.', arc: ['You arrive', 'You notice something', 'You move closer', 'It changes everything', 'You react'],
    look: 'first-person point of view, handheld camera, wide lens, natural light, hands visible at frame edge, candid', grade: 'natural', music: 'tense', sfx: ['footsteps', 'room_tone'], cameras: ['handheld', 'push_in', 'pan_left', 'tilt_up'], sceneSec: 4, tone: 'second-person, immediate narration', speed: 1.0 }),
  mode('dramatic', 'Dramatic', { blurb: 'High stakes and a decision that matters.', arc: ['The weight of the moment', 'What is at stake', 'The confrontation', 'The decision', 'The aftermath'],
    look: 'dramatic cinematic still, strong directional light, deep shadows, rich contrast, expressive faces, film grain', grade: 'noir', music: 'epic', sfx: ['heartbeat', 'impact'], cameras: ['push_in', 'orbit_right', 'handheld', 'pull_out'], sceneSec: 5, tone: 'intense, controlled narration', speed: 0.93 }),
  mode('nature', 'Nature', { blurb: 'Landscape and wildlife, patient and beautiful.', arc: ['First light', 'The landscape', 'A living detail', 'A moment of action', 'Stillness'],
    look: 'nature photography, golden light, rich natural colours, telephoto compression, sharp detail, realistic', grade: 'natural', music: 'nature', sfx: ['birds', 'wind', 'waves'], cameras: ['pan_right', 'push_in', 'tilt_up', 'pull_out'], sceneSec: 5.5, tone: 'calm, wondering narration', speed: 0.93 }),
  mode('action', 'Action', { blurb: 'Momentum, clear geography and impact.', arc: ['The target', 'The move', 'The obstacle', 'The peak', 'The landing'],
    look: 'action film still, motion energy, dust and sparks, hard directional light, wide lens, gritty colours, film grain', grade: 'vivid', music: 'action', sfx: ['whoosh', 'impact', 'footsteps'], cameras: ['handheld', 'push_in', 'orbit_left', 'pan_right'], sceneSec: 3.5, tone: 'clipped, urgent narration', speed: 1.08 }),
  mode('short-form', 'Short-form hook', { blurb: 'A fast hook, one payoff, loopable ending.', arc: ['Hook in one line', 'Promise', 'Payoff', 'Twist', 'Loop back to the hook'],
    look: 'vivid crisp photo, strong subject, clean background, high contrast, social-media framing', grade: 'vivid', music: 'uplifting', sfx: ['whoosh'], cameras: ['push_in', 'handheld', 'pan_left', 'orbit_right'], sceneSec: 3.5, tone: 'energetic, direct narration', speed: 1.1 }),
];

export function getMode(id) {
  const m = MODES.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown production mode "${id}". Choose one of: ${MODES.map((x) => x.id).join(', ')}`);
  return m;
}

/** Scene count for a target duration (each scene is one shot with its voice-over). */
export function sceneCountFor(durationSec, m) {
  return Math.max(durationSec < 8 ? 2 : 3, Math.min(18, Math.round(durationSec / m.sceneSec)));
}

/** Voice library metadata derived from Kokoro voice ids. */
const LANGS = { a: ['American English', 'en-us'], b: ['British English', 'en-gb'], e: ['Spanish', 'es'], f: ['French', 'fr-fr'], h: ['Hindi', 'hi'], i: ['Italian', 'it'], j: ['Japanese', 'ja'], p: ['Brazilian Portuguese', 'pt-br'], z: ['Mandarin Chinese', 'cmn'] };
export function describeVoice(id) {
  const [prefix, ...rest] = id.split('_');
  const [accent, lang] = LANGS[prefix[0]] || ['Unknown', 'en-us'];
  const gender = prefix[1] === 'f' ? 'female' : prefix[1] === 'm' ? 'male' : 'unknown';
  const name = rest.join(' ').replace(/^./, (c) => c.toUpperCase());
  return { id, name, gender, accent, lang, english: prefix[0] === 'a' || prefix[0] === 'b' };
}

/** All Kokoro v1.0 voice ids (read from the installed voices file). */
export const KOKORO_VOICES = ['af_alloy', 'af_aoede', 'af_bella', 'af_heart', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova', 'af_river', 'af_sarah', 'af_sky', 'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_onyx', 'am_puck', 'am_santa',
  'bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily', 'bm_daniel', 'bm_fable', 'bm_george', 'bm_lewis', 'ef_dora', 'em_alex', 'em_santa', 'ff_siwis', 'hf_alpha', 'hf_beta', 'hm_omega', 'hm_psi', 'if_sara', 'im_nicola',
  'jf_alpha', 'jf_gongitsune', 'jf_nezumi', 'jf_tebukuro', 'jm_kumo', 'pf_dora', 'pm_alex', 'pm_santa', 'zf_xiaobei', 'zf_xiaoni', 'zf_xiaoxiao', 'zf_xiaoyi', 'zm_yunjian', 'zm_yunxi', 'zm_yunxia', 'zm_yunyang'];
