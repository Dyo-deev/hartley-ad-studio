/**
 * What the video generator can be asked for, how long that takes on this computer, and how prompts are phrased.
 * Pure functions: shared by the engine, the API and the tests.
 */
export const VIDEO_FPS = 24; // the model draws 24 frames per second
export const VIDEO_QUALITIES = {
  draft: { label: 'Draft', detail: '320x576, to check an idea quickly', width: 320, height: 576 },
  standard: { label: 'Standard', detail: '384x672, a good balance', width: 384, height: 672 },
  high: { label: 'High', detail: '480x832, sharpest, slowest', width: 480, height: 832 },
};
export const FRAME_STEPS = [33, 49, 65, 81]; // frames per part (4n + 1)
export const MAX_PARTS = 3;

export const VIDEO_KINDS = {
  'ai-video': { label: 'AI video from text', real: true, detail: 'Every frame is drawn by the video model from your description.' },
  'photo-video': { label: 'AI video from a picture', real: true, detail: 'The video model brings a picture to life. Keeps the person or place in the picture.' },
  'camera-move': { label: 'Still with camera move', real: false, detail: 'Not AI video: a camera moves over one still picture, with depth. Fast.' },
  upload: { label: 'My own clip', real: false, detail: 'A clip from your library.' },
};

export const VISUAL_PLANS = {
  'ai-video': { label: 'AI video in every scene', detail: 'Real generated movement throughout. The slowest choice.' },
  mixed: { label: 'Mixed', detail: 'AI video for the opening, the turning point and the ending; stills with a camera move in between.' },
  'camera-move': { label: 'Stills with camera moves', detail: 'Fastest. Pictures with a moving camera, not AI video.' },
};

export const CAMERA_PHRASES = {
  auto: '', static: 'The camera stays completely still on a tripod.', push_in: 'The camera slowly moves closer.', pull_out: 'The camera slowly moves back and reveals more of the place.',
  pan_left: 'The camera pans slowly to the left.', pan_right: 'The camera pans slowly to the right.', tilt_up: 'The camera tilts slowly upwards.', tilt_down: 'The camera tilts slowly downwards.',
  orbit_left: 'The camera circles slowly around the subject to the left.', orbit_right: 'The camera circles slowly around the subject to the right.',
  handheld: 'Handheld camera with small natural movements.', follow: 'The camera follows the subject from behind.', aerial: 'Aerial drone shot flying slowly forward.',
};

export const VIDEO_STYLES = {
  realistic: { label: 'Realistic phone video', text: 'Realistic vertical phone video, natural light, true-to-life colours, natural skin texture, sharp focus.' },
  cinematic: { label: 'Cinematic film', text: 'Cinematic film scene, 35mm lens, shallow depth of field, soft natural light, realistic, fine detail.' },
  documentary: { label: 'Documentary', text: 'Documentary footage, available light, realistic colours, observational camera, true to life.' },
  nature: { label: 'Nature film', text: 'Wildlife documentary footage, telephoto lens, golden light, rich natural detail, realistic.' },
  vintage: { label: 'Vintage film', text: 'Vintage 16mm film look, soft warm faded colours, light grain, realistic.' },
  noir: { label: 'Black and white', text: 'Black and white film, strong directional light, deep shadows, realistic.' },
  animation: { label: '3D animation', text: '3D animated film, soft global illumination, detailed textures, smooth character animation.' },
  anime: { label: 'Anime', text: 'Hand-drawn anime style, clean lines, painted background, expressive animation.' },
};

export const tokensFor = ({ width, height, frames }) => ((frames - 1) / 4 + 1) * (width / 32) * (height / 32);

/**
 * Seconds of work for one clip. The model runs 3 passes of 30 blocks; a block costs a fixed part, a part that grows with
 * the amount of picture and a part that grows with its square (attention). `factor` is learned from real runs.
 */
export function estimateSeconds({ quality = 'standard', frames = 49, parts = 1, fromPicture = false, upscale = false, seconds = null, factor = 1 }) {
  const q = VIDEO_QUALITIES[quality] || VIDEO_QUALITIES.standard;
  const n = tokensFor({ ...q, frames });
  const block = 0.45 + 5.0e-4 * n + 5.6e-8 * n * n;
  const pixels = q.width * q.height;
  const draw = parts * 90 * block;
  const pictures = (fromPicture ? parts : parts - 1) * (3 + pixels * 2.2e-5);
  const decode = parts * frames * pixels * 5e-7;
  const outFrames = (seconds ?? (parts * (frames - 1)) / VIDEO_FPS) * 30;
  const finish = outFrames * (0.12 + pixels * 5e-7 + (upscale ? pixels * 1.7e-5 : 0));
  return Math.round((draw + pictures + decode + finish + 35) * factor);
}

/** First guess of the speed of a computer compared with the one the formula was measured on (4 threads, AVX-512). */
export function guessFactor(cpu) {
  const threads = Math.max(1, cpu?.threads || 4);
  return Math.round((4 / Math.min(threads, 16)) ** 0.8 * (cpu?.avx512 ? 1 : cpu?.avx2 === false ? 6 : 2.2) * 100) / 100;
}

/** How far a clip may be slowed to fill its scene, for the two choices of pace. */
export const SLOWEST = { economy: 0.65, natural: 0.85 };

/**
 * Choose frames and parts so that a scene of `seconds` is filled. The clip may be slowed to `slowest` of its real speed
 * (in-between frames keep it smooth), because drawing fewer frames saves minutes per scene.
 */
export function planClip({ seconds, slowest = SLOWEST.economy, maxParts = MAX_PARTS }) {
  const target = Math.max(1, Number(seconds) || 2);
  const need = target * slowest;
  for (let parts = 1; parts <= maxParts; parts++) {
    const frames = FRAME_STEPS.find((f) => (parts * (f - 1)) / VIDEO_FPS >= need - 1e-6);
    if (frames) {
      const drawn = (parts * (frames - 1)) / VIDEO_FPS;
      return { frames, parts, drawnSeconds: +drawn.toFixed(3), speed: +Math.min(1, drawn / target).toFixed(3), covers: true };
    }
  }
  const drawn = (maxParts * (FRAME_STEPS.at(-1) - 1)) / VIDEO_FPS;
  return { frames: FRAME_STEPS.at(-1), parts: maxParts, drawnSeconds: +drawn.toFixed(3), speed: slowest, covers: false };
}

const sentence = (s) => { const t = String(s || '').replace(/\s+/g, ' ').trim().replace(/[,;:\s]+$/, ''); return t ? (/[.!?]$/.test(t) ? t : `${t}.`) : ''; };

/** A complete prompt for a single clip. */
export function clipPrompt({ prompt, style, camera }) {
  return [sentence(prompt), CAMERA_PHRASES[camera] || '', VIDEO_STYLES[style]?.text || ''].filter(Boolean).join(' ').slice(0, 1500);
}
