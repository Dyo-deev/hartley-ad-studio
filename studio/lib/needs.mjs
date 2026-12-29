/** Private memory each kind of job may need, in MB (measured peaks plus a margin), and the models each feature uses. */
export const NEED = { image: 4600, embed: 3300, video: 3600, finish: 1800, lipsync: 2800, depth: 1100, speech: 900, faces: 600, synth: 700, media: 500, llm: 3800, render: 1200 };
export const MODEL_SETS = {
  picture: ['realistic-vision-v5.1', 'sd-vae-ft-mse', 'sd15-config', 'lcm-lora-sd15', 'ip-adapter-plus-face-sd15'],
  face: ['clip-vit-h-image-encoder', 'opencv-yunet-sface'],
  textVideo: ['fastwan2.2-ti2v-5b', 'umt5-xxl-encoder', 'wan2.2-text-tokenizer', 'taew2.2'],
  pictureVideo: ['fastwan2.2-ti2v-5b', 'umt5-xxl-encoder', 'wan2.2-text-tokenizer', 'taew2.2', 'wan2.2-vae'],
  smooth: ['rife-4.25-lite'],
  upscale: ['realesrgan-general-x4v3'],
  depth: ['depth-anything-v2-small'],
  voice: ['kokoro-v1.0'],
  lipSync: ['musetalk-1.5', 'mediapipe-face-landmarker', 'opencv-yunet-sface', 'taesd'],
  writer: ['qwen3-4b-instruct-2507-q4km', 'llama-cpp'],
};
/** What a second computer can take over (see helpers.mjs). */
export const HELPER_SKILLS = {
  textVideo: { models: MODEL_SETS.textVideo, need: 'video' }, pictureVideo: { models: MODEL_SETS.pictureVideo, need: 'video' }, lipSync: { models: MODEL_SETS.lipSync, need: 'lipsync' },
  smooth: { models: MODEL_SETS.smooth, need: 'finish' }, upscale: { models: MODEL_SETS.upscale, need: 'finish' },
};
