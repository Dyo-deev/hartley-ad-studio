/**
 * Model and tool registry.
 *
 * Every entry says honestly what it is. Only entries with `integration: 'implemented'` can be installed and used.
 * `catalogued` entries are researched candidates whose integration does NOT exist (or cannot be verified on this
 * hardware); they are listed with their licence and the reason, and are never offered as selectable.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUNYUAN_EXCLUDED } from './config.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SUMS = JSON.parse(readFileSync(join(here, 'checksums.json'), 'utf8'));

const hf = (repo, path) => `https://huggingface.co/${repo}/resolve/main/${path}`;

/** Build a file entry; size and sha256 come from checksums.json (computed from the verified downloads). */
function file(id, path, url) {
  const meta = SUMS[`models/${id}/${path}`];
  if (!meta) throw new Error(`Missing checksum for ${id}/${path}`);
  return { path, url, size: meta.size, sha256: meta.sha256 };
}

const OPENRAIL_M = { id: 'creativeml-openrail-m', name: 'CreativeML OpenRAIL-M', url: 'https://huggingface.co/spaces/CompVis/stable-diffusion-license', commercialUse: 'restricted',
  note: 'Commercial use is allowed, with use-based restrictions (no illegal content, no impersonation or deception without disclosure, etc.). Outputs belong to you.' };
const APACHE = { id: 'apache-2.0', name: 'Apache License 2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0', commercialUse: true, note: '' };
const MIT = { id: 'mit', name: 'MIT', url: 'https://opensource.org/license/mit', commercialUse: true, note: '' };

export const IMPLEMENTED = [
  {
    id: 'realistic-vision-v5.1', name: 'Realistic Vision V5.1', role: 'image', group: 'image',
    summary: 'Photorealistic Stable Diffusion 1.5 checkpoint. Used for every still: characters, locations, scene frames.',
    license: { ...OPENRAIL_M, note: OPENRAIL_M.note + ' Model card: SG161222/Realistic_Vision_V5.1_noVAE.' },
    source: { type: 'huggingface', repo: 'SG161222/Realistic_Vision_V5.1_noVAE', url: 'https://huggingface.co/SG161222/Realistic_Vision_V5.1_noVAE' },
    files: [file('realistic-vision-v5.1', 'Realistic_Vision_V5.1_fp16-no-ema.safetensors', hf('SG161222/Realistic_Vision_V5.1_noVAE', 'Realistic_Vision_V5.1_fp16-no-ema.safetensors'))],
    requires: { ramMB: 5800, gpu: false }, essential: true,
    limits: 'CPU: about 2 minutes per 512x896 image (LCM, 5 steps). A CUDA GPU makes this seconds. Native resolution is 512x896; the render stage upscales to 1080x1920.',
  },
  {
    id: 'sd-vae-ft-mse', name: 'SD VAE ft-MSE', role: 'image-support', group: 'image',
    summary: 'Image decoder that gives cleaner skin and fine detail than the checkpoint\'s built-in one.',
    license: { id: 'mit', name: 'MIT', url: 'https://huggingface.co/stabilityai/sd-vae-ft-mse', commercialUse: true, note: '' },
    source: { type: 'huggingface', repo: 'stabilityai/sd-vae-ft-mse', url: 'https://huggingface.co/stabilityai/sd-vae-ft-mse' },
    files: [file('sd-vae-ft-mse', 'config.json', hf('stabilityai/sd-vae-ft-mse', 'config.json')),
      file('sd-vae-ft-mse', 'diffusion_pytorch_model.safetensors', hf('stabilityai/sd-vae-ft-mse', 'diffusion_pytorch_model.safetensors'))],
    requires: { ramMB: 400, gpu: false }, essential: true,
  },
  {
    id: 'sd15-config', name: 'Stable Diffusion 1.5 configs', role: 'image-support', group: 'image',
    summary: 'Small config and tokenizer files (1.7 MB) so the image model loads fully offline.',
    license: OPENRAIL_M,
    source: { type: 'huggingface', repo: 'stable-diffusion-v1-5/stable-diffusion-v1-5', url: 'https://huggingface.co/stable-diffusion-v1-5/stable-diffusion-v1-5' },
    files: ['feature_extractor/preprocessor_config.json', 'model_index.json', 'scheduler/scheduler_config.json', 'text_encoder/config.json', 'tokenizer/merges.txt',
      'tokenizer/special_tokens_map.json', 'tokenizer/tokenizer_config.json', 'tokenizer/vocab.json', 'unet/config.json', 'vae/config.json']
      .map((p) => file('sd15-config', p, hf('stable-diffusion-v1-5/stable-diffusion-v1-5', p))),
    requires: { ramMB: 0, gpu: false }, essential: true,
  },
  {
    id: 'lcm-lora-sd15', name: 'LCM-LoRA (SD 1.5)', role: 'image-support', group: 'image',
    summary: 'Distillation adapter that lets the image model produce a good picture in 4-6 steps instead of 30.',
    license: { id: 'openrail++', name: 'OpenRAIL++', url: 'https://huggingface.co/latent-consistency/lcm-lora-sdv1-5', commercialUse: 'restricted', note: 'Use-based restrictions apply.' },
    source: { type: 'huggingface', repo: 'latent-consistency/lcm-lora-sdv1-5', url: 'https://huggingface.co/latent-consistency/lcm-lora-sdv1-5' },
    files: [file('lcm-lora-sd15', 'pytorch_lora_weights.safetensors', hf('latent-consistency/lcm-lora-sdv1-5', 'pytorch_lora_weights.safetensors'))],
    requires: { ramMB: 200, gpu: false }, essential: true,
  },
  {
    id: 'ip-adapter-plus-face-sd15', name: 'IP-Adapter Plus Face (SD 1.5)', role: 'identity', group: 'image',
    summary: 'Keeps a character\'s face recognisable across scenes from a reference image.',
    license: APACHE,
    source: { type: 'huggingface', repo: 'h94/IP-Adapter', url: 'https://huggingface.co/h94/IP-Adapter' },
    files: [file('ip-adapter-plus-face-sd15', 'models/ip-adapter-plus-face_sd15.safetensors', hf('h94/IP-Adapter', 'models/ip-adapter-plus-face_sd15.safetensors'))],
    requires: { ramMB: 300, gpu: false }, essential: true,
  },
  {
    id: 'clip-vit-h-image-encoder', name: 'CLIP ViT-H image encoder', role: 'identity', group: 'image',
    summary: 'Turns a reference face into features for the identity adapter (loaded once per reference, then released).',
    license: { id: 'mit', name: 'MIT', url: 'https://huggingface.co/h94/IP-Adapter', commercialUse: true, note: 'OpenCLIP ViT-H/14 weights, distributed in the IP-Adapter repository.' },
    source: { type: 'huggingface', repo: 'h94/IP-Adapter', url: 'https://huggingface.co/h94/IP-Adapter' },
    files: [file('clip-vit-h-image-encoder', 'models/image_encoder/config.json', hf('h94/IP-Adapter', 'models/image_encoder/config.json')),
      file('clip-vit-h-image-encoder', 'models/image_encoder/model.safetensors', hf('h94/IP-Adapter', 'models/image_encoder/model.safetensors'))],
    requires: { ramMB: 3200, gpu: false }, essential: true,
  },
  {
    id: 'depth-anything-v2-small', name: 'Depth Anything V2 Small', role: 'motion', group: 'motion',
    summary: 'Depth estimation for 2.5D camera moves (push-in, pan, orbit, handheld) over a still image.',
    license: APACHE,
    source: { type: 'huggingface', repo: 'depth-anything/Depth-Anything-V2-Small-hf', url: 'https://huggingface.co/depth-anything/Depth-Anything-V2-Small-hf' },
    files: ['config.json', 'model.safetensors', 'preprocessor_config.json'].map((p) => file('depth-anything-v2-small', p, hf('depth-anything/Depth-Anything-V2-Small-hf', p))),
    requires: { ramMB: 900, gpu: false }, essential: true,
    limits: 'This produces camera motion from depth, not generated motion: subjects do not move on their own.',
  },
  {
    id: 'kokoro-v1.0', name: 'Kokoro 82M voices', role: 'tts', group: 'audio',
    summary: 'Neural text-to-speech with 50+ voices (American/British English, Spanish, French, Hindi, Italian, Japanese, Portuguese, Mandarin).',
    license: APACHE,
    source: { type: 'github', repo: 'thewh1teagle/kokoro-onnx', url: 'https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0' },
    files: [file('kokoro-v1.0', 'kokoro-v1.0.onnx', 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx'),
      file('kokoro-v1.0', 'voices-v1.0.bin', 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin')],
    requires: { ramMB: 700, gpu: false }, essential: true,
    limits: 'Faster than real time on CPU. Speaks the script clearly; emotion range is limited compared with the best commercial voices.',
  },
  {
    id: 'faster-whisper-base.en', name: 'Whisper base.en (faster-whisper)', role: 'asr', group: 'audio',
    summary: 'Hears the generated voice to produce exact word timings for captions, and checks captions against the audio in quality control.',
    license: MIT,
    source: { type: 'huggingface', repo: 'Systran/faster-whisper-base.en', url: 'https://huggingface.co/Systran/faster-whisper-base.en' },
    files: ['config.json', 'model.bin', 'tokenizer.json', 'vocabulary.txt'].map((p) => file('faster-whisper-base.en', p, hf('Systran/faster-whisper-base.en', p))),
    requires: { ramMB: 500, gpu: false }, essential: true,
    limits: 'English only (base.en).',
  },
  {
    id: 'opencv-yunet-sface', name: 'YuNet + SFace (face detection and identity)', role: 'vision', group: 'quality',
    summary: 'Finds faces and measures whether two faces are the same person, for continuity and quality checks.',
    license: { id: 'mit+apache-2.0', name: 'MIT (YuNet) / Apache-2.0 (SFace)', url: 'https://github.com/opencv/opencv_zoo', commercialUse: true, note: '' },
    source: { type: 'github', repo: 'opencv/opencv_zoo', url: 'https://github.com/opencv/opencv_zoo' },
    files: [file('opencv-yunet-sface', 'face_detection_yunet_2023mar.onnx', 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx'),
      file('opencv-yunet-sface', 'face_recognition_sface_2021dec.onnx', 'https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx')],
    requires: { ramMB: 300, gpu: false }, essential: true,
  },
  {
    id: 'qwen3-4b-instruct-2507-q4km', name: 'Qwen3 4B Instruct 2507 (Q4_K_M)', role: 'llm', group: 'director',
    summary: 'Local language model that writes the concept, script, characters and shot list for the AI Director.',
    license: APACHE,
    source: { type: 'huggingface', repo: 'unsloth/Qwen3-4B-Instruct-2507-GGUF', url: 'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF' },
    files: [file('qwen3-4b-instruct-2507-q4km', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf', hf('unsloth/Qwen3-4B-Instruct-2507-GGUF', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'))],
    requires: { ramMB: 3600, gpu: false }, essential: true,
    limits: 'About 9 tokens per second on 4 CPU cores: a six-scene plan takes a couple of minutes. A small model: stories are competent, not literary. Without it the Director falls back to a labelled template planner.',
  },
  {
    id: 'font-poppins', name: 'Poppins Bold + ExtraBold (caption font)', role: 'font', group: 'quality',
    summary: 'Open font used to burn captions into the video.',
    license: { id: 'ofl-1.1', name: 'SIL Open Font License 1.1', url: 'https://github.com/google/fonts/tree/main/ofl/poppins', commercialUse: true, note: '' },
    source: { type: 'github', repo: 'google/fonts', url: 'https://github.com/google/fonts/tree/main/ofl/poppins' },
    files: ['Poppins-Bold.ttf', 'Poppins-ExtraBold.ttf'].map((p) => file('font-poppins', p, `https://github.com/google/fonts/raw/main/ofl/poppins/${p}`)),
    requires: { ramMB: 0, gpu: false }, essential: true,
    limits: 'Latin alphabet only. Captions in Japanese, Chinese or Hindi would need a different font.',
  },
  {
    id: 'llama-cpp', name: 'llama.cpp (b13759, CPU build)', role: 'runtime', group: 'director',
    summary: 'Runs the language model locally.',
    license: MIT,
    source: { type: 'github', repo: 'ggml-org/llama.cpp', url: 'https://github.com/ggml-org/llama.cpp/releases/tag/b13759' },
    archive: { url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13759/llama-b13759-bin-ubuntu-x64.tar.gz', size: 24869709,
      sha256: '4971de8851e40a2cc83d5ef77eac2f8757a36dfe4aea43cddb50bfc48c9b08f9', extractTo: 'bin/llama.cpp', strip: 1, check: 'bin/llama.cpp/llama-server', platform: 'linux-x64' },
    files: [], requires: { ramMB: 0, gpu: false }, essential: true,
    limits: 'The prebuilt archive is for Linux x86-64. On other systems build llama.cpp from source and set LLAMA_SERVER.',
  },
];

const GPU = (extra = '') => ({ gpu: true, note: `Needs a CUDA GPU; CPU inference is impractical.${extra}` });

export const CATALOGUED = [
  { id: 'animatediff-lightning-4step', name: 'AnimateDiff-Lightning (4-step)', role: 'video', group: 'video-candidates',
    license: { id: 'creativeml-openrail-m', name: 'CreativeML OpenRAIL-M', url: 'https://huggingface.co/ByteDance/AnimateDiff-Lightning', commercialUse: 'restricted', note: 'Use-based restrictions apply.' },
    source: { type: 'huggingface', repo: 'ByteDance/AnimateDiff-Lightning', url: 'https://huggingface.co/ByteDance/AnimateDiff-Lightning' }, requires: { ramMB: 8000, gpu: false },
    why: 'Real video diffusion for SD 1.5. Tried on this 8 GB CPU machine: the process reached 6 GB resident while still loading, the machine began thrashing and no frame was produced after several minutes, so it was stopped and is not integrated. Machines with 16 GB or a CUDA GPU can try it.' },
  { id: 'wan2.1-t2v-1.3b', name: 'Wan 2.1 T2V 1.3B', role: 'video', group: 'video-candidates', license: { ...APACHE, note: 'Verified from the Hugging Face model card.' },
    source: { type: 'huggingface', repo: 'Wan-AI/Wan2.1-T2V-1.3B', url: 'https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B' }, requires: GPU(),
    why: 'Best open text-to-video candidate with a permissive licence. Not integrated: it cannot be tested on this CPU-only machine, and the engine does not list unverified models as available.' },
  { id: 'wan2.2-ti2v-5b', name: 'Wan 2.2 TI2V 5B', role: 'video', group: 'video-candidates', license: APACHE,
    source: { type: 'huggingface', repo: 'Wan-AI/Wan2.2-TI2V-5B', url: 'https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B' }, requires: GPU(),
    why: 'Text and image to video, permissive licence. Not integrated: needs a GPU to verify.' },
  { id: 'cogvideox-2b', name: 'CogVideoX 2B', role: 'video', group: 'video-candidates', license: APACHE,
    source: { type: 'huggingface', repo: 'THUDM/CogVideoX-2b', url: 'https://huggingface.co/THUDM/CogVideoX-2b' }, requires: GPU(),
    why: 'Small Apache-2.0 video model. Not integrated: needs a GPU to verify.' },
  { id: 'cogvideox-5b', name: 'CogVideoX 5B', role: 'video', group: 'video-candidates', license: { id: 'other', name: 'CogVideoX licence (custom)', url: 'https://huggingface.co/THUDM/CogVideoX-5b', commercialUse: 'restricted', note: 'Custom licence: read it before use.' },
    source: { type: 'huggingface', repo: 'THUDM/CogVideoX-5b', url: 'https://huggingface.co/THUDM/CogVideoX-5b' }, requires: GPU(),
    why: 'Custom licence and GPU required. Not integrated.' },
  { id: 'ltx-video', name: 'LTX-Video', role: 'video', group: 'video-candidates', license: { id: 'ltx-open-weights', name: 'LTX-Video Open Weights License (custom)', url: 'https://huggingface.co/Lightricks/LTX-Video', commercialUse: 'restricted', note: 'Code is Apache-2.0; the weights carry a custom licence with use-based restrictions.' },
    source: { type: 'huggingface', repo: 'Lightricks/LTX-Video', url: 'https://huggingface.co/Lightricks/LTX-Video' }, requires: GPU(),
    why: 'Fast video model, but the weights licence is custom and a GPU is required to verify. Not integrated.' },
  { id: 'hunyuanvideo', name: 'HunyuanVideo', role: 'video', group: 'video-candidates',
    license: { id: 'tencent-hunyuan-community', name: 'Tencent Hunyuan Community License', url: 'https://huggingface.co/tencent/HunyuanVideo/blob/main/LICENSE', commercialUse: 'restricted',
      note: 'The licence states it does not apply in the European Union, the United Kingdom and South Korea, and that use of outputs there is not licensed.' },
    source: { type: 'huggingface', repo: 'tencent/HunyuanVideo', url: 'https://huggingface.co/tencent/HunyuanVideo' }, requires: GPU(),
    restrictions: { excludedCountries: HUNYUAN_EXCLUDED },
    why: 'Blocked where the licence excludes the territory (EU, UK, South Korea). Not integrated in any case: it needs a large GPU.' },
  { id: 'stable-video-diffusion-xt', name: 'Stable Video Diffusion XT', role: 'video', group: 'video-candidates',
    license: { id: 'stable-video-diffusion-community', name: 'Stability AI Community licence', url: 'https://huggingface.co/stabilityai/stable-video-diffusion-img2vid-xt', commercialUse: false, note: 'Non-commercial on the model card; commercial use needs a separate paid licence.' },
    source: { type: 'huggingface', repo: 'stabilityai/stable-video-diffusion-img2vid-xt', url: 'https://huggingface.co/stabilityai/stable-video-diffusion-img2vid-xt' }, requires: GPU(),
    why: 'Non-commercial licence. Not integrated.' },
  { id: 'flux1-schnell', name: 'FLUX.1 [schnell]', role: 'image', group: 'image-candidates', license: { ...APACHE, note: 'Apache-2.0, but the Hugging Face repository is gated: downloading needs a free Hugging Face account.' },
    source: { type: 'huggingface', repo: 'black-forest-labs/FLUX.1-schnell', url: 'https://huggingface.co/black-forest-labs/FLUX.1-schnell' }, requires: GPU(' Also 12B parameters, too large for 8 GB of RAM.'),
    why: 'Gated download (needs an account) and too large for this machine. Not integrated.' },
  { id: 'sdxl-turbo', name: 'SDXL Turbo', role: 'image', group: 'image-candidates', license: { id: 'sai-nc-community', name: 'Stability AI NC community licence', url: 'https://huggingface.co/stabilityai/sdxl-turbo', commercialUse: false, note: 'Non-commercial.' },
    source: { type: 'huggingface', repo: 'stabilityai/sdxl-turbo', url: 'https://huggingface.co/stabilityai/sdxl-turbo' }, requires: { gpu: false },
    why: 'Non-commercial licence. Not integrated.' },
  { id: 'musetalk', name: 'MuseTalk 1.5 (lip-sync)', role: 'lipsync', group: 'lipsync-candidates', license: { ...MIT, note: 'Code and weights MIT.' },
    source: { type: 'github', repo: 'TMElyralab/MuseTalk', url: 'https://github.com/TMElyralab/MuseTalk' }, requires: GPU(' Depends on mmpose/mmcv.'),
    why: 'Best open lip-sync with a permissive licence. Not integrated: it targets GPUs and needs heavy OpenMMLab dependencies. Dialogue is therefore voice-over without mouth sync.' },
  { id: 'wav2lip', name: 'Wav2Lip', role: 'lipsync', group: 'lipsync-candidates', license: { id: 'none', name: 'No licence on code; weights research/non-commercial', url: 'https://github.com/Rudrabha/Wav2Lip', commercialUse: false, note: 'Not usable for monetised content.' },
    source: { type: 'github', repo: 'Rudrabha/Wav2Lip', url: 'https://github.com/Rudrabha/Wav2Lip' }, requires: { gpu: false },
    why: 'Licence unsuitable for TikTok content that may be monetised. Not integrated.' },
  { id: 'latentsync-1.6', name: 'LatentSync 1.6', role: 'lipsync', group: 'lipsync-candidates', license: { id: 'openrail++', name: 'OpenRAIL++', url: 'https://huggingface.co/ByteDance/LatentSync-1.6', commercialUse: 'restricted', note: '' },
    source: { type: 'huggingface', repo: 'ByteDance/LatentSync-1.6', url: 'https://huggingface.co/ByteDance/LatentSync-1.6' }, requires: GPU(),
    why: 'Large GPU model. Not integrated.' },
  { id: 'musicgen-small', name: 'MusicGen small', role: 'music', group: 'audio-candidates', license: { id: 'cc-by-nc-4.0', name: 'CC-BY-NC 4.0', url: 'https://huggingface.co/facebook/musicgen-small', commercialUse: false, note: 'Non-commercial.' },
    source: { type: 'huggingface', repo: 'facebook/musicgen-small', url: 'https://huggingface.co/facebook/musicgen-small' }, requires: { gpu: false },
    why: 'Non-commercial weights. Music is instead synthesised procedurally with FFmpeg (see Audio).' },
  { id: 'ace-step', name: 'ACE-Step music', role: 'music', group: 'audio-candidates', license: APACHE,
    source: { type: 'github', repo: 'ace-step/ACE-Step', url: 'https://github.com/ace-step/ACE-Step' }, requires: GPU(),
    why: 'Apache-2.0 music generator that needs a GPU. Not integrated.' },
  { id: 'piper', name: 'Piper TTS (piper1-gpl)', role: 'tts', group: 'audio-candidates', license: { id: 'gpl-3.0', name: 'GPL-3.0', url: 'https://github.com/OHF-Voice/piper1-gpl', commercialUse: true, note: 'Copyleft: bundling it would impose GPL obligations on this project.' },
    source: { type: 'github', repo: 'OHF-Voice/piper1-gpl', url: 'https://github.com/OHF-Voice/piper1-gpl' }, requires: { gpu: false },
    why: 'GPL-3.0. Kokoro already covers 9 languages under Apache-2.0, so Piper is not integrated.' },
  { id: 'comfyui', name: 'ComfyUI', role: 'runtime', group: 'runtime-candidates', license: { id: 'gpl-3.0', name: 'GPL-3.0', url: 'https://github.com/comfyanonymous/ComfyUI', commercialUse: true, note: 'Run as a separate process; do not bundle.' },
    source: { type: 'github', repo: 'comfyanonymous/ComfyUI', url: 'https://github.com/comfyanonymous/ComfyUI' }, requires: { gpu: false },
    why: 'Possible future optional backend for GPU users. Not integrated.' },
];

/** The territory the licence rules out, if any. */
export function territoryBlock(entry, country) {
  const ex = entry.restrictions?.excludedCountries;
  if (!ex || !country) return null;
  return ex.includes(country) ? `The licence excludes ${country}: use of this model and its outputs there is not licensed.` : null;
}

export function byId(id) {
  return IMPLEMENTED.find((m) => m.id === id) || CATALOGUED.find((m) => m.id === id);
}
