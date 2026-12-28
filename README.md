# Cloud Ultra Studio

A zero-cost AI TikTok video studio. Type an idea; a local AI Director writes the script and storyboard, creates a
consistent character, generates photorealistic scenes, adds camera motion, voice, music and sound effects, edits it on a
multi-track timeline, renders a **1080 x 1920 H.264 MP4**, and inspects the result.

**Everything runs on your own machine. No API keys, no accounts, no credits, no subscriptions, no paid GPU.**
It was built on top of this repository: the original Hartley Ad Studio is untouched and still available at `#/ad-studio`.

## What genuinely works (tested on a 4-core CPU, 8 GB RAM, no GPU)

| Capability | How | Measured here |
|---|---|---|
| Script, characters, locations, storyboard | Qwen3-4B (Apache-2.0) through llama.cpp, JSON-schema constrained; 17 production modes | about 9 tokens/s; a 4-scene plan in about 2 minutes |
| Photorealistic images | Realistic Vision V5.1 + LCM-LoRA | about 2 minutes per 512x896 image |
| Same character in every scene | IP-Adapter Plus Face; reference from your photo or generated; reusable character library | face similarity 0.55-0.58 between scenes (SFace: 0.363+ is the same person) |
| Camera motion | Depth Anything V2 depth-parallax: push, pull, pan, tilt, orbit, handheld | a 1080x1920 clip in seconds |
| Voices | Kokoro 82M, 54 voices in 9 languages; Whisper times every word | faster than real time; 100% of the script recognised |
| Music and sound effects | **Procedural synthesis**, not neural: 12 music styles, 18 effects | seconds per bed |
| Editor | Multi-track timeline (video, voice, SFX, music, captions): trim, speed, slow-mo, transitions, colour grade, grain, caption styles, mix, ducking | real FFmpeg render |
| Render | 1080x1920, 30 fps, H.264, AAC 48 kHz, -14 LUFS, faststart | verified with ffprobe |
| **Whole pipeline** | idea to finished MP4, 4 scenes, 19 s, 1080x1920 | **16 minutes** on 4 CPU cores with no GPU; QC passed all 17 checks ([log](docs/acceptance)) |
| Quality control | ffprobe, black/frozen frames, loudness and true peak, face and identity checks, speech-recognition read-back; failed scenes are regenerated once | a measured report per render |

## What is NOT available here, and why

- **Generative video (real subject motion).** Wan, CogVideoX, LTX-Video, HunyuanVideo and AnimateDiff need a CUDA GPU or far more than 8 GB of RAM. AnimateDiff was tried on this machine: it reached 6 GB while loading, the machine began thrashing and no frame appeared, so it was stopped. They are listed in *Models* as not integrated and are never offered as selectable. Scenes are real photographs with depth-based camera motion.
- **HunyuanVideo is blocked in the UK, EU and South Korea**, because its licence excludes them. The studio checks your country.
- **Lip-sync.** No engine runs on this hardware (MuseTalk needs a GPU; Wav2Lip's licence does not allow monetised content). All speech is voice-over and characters are never shown speaking.
- **Neural music.** Music is synthesised; it is clean and loop-free but not studio-grade composition.
- **Captions** use the Poppins font (Latin alphabet); word timing is verified only for English.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/MODELS.md](docs/MODELS.md) (every model, licence and the reason for every exclusion),
[docs/FREE-INFRASTRUCTURE.md](docs/FREE-INFRASTRUCTURE.md) (what free GPU services really offer, from their own documentation).

## Quick start

```bash
npm install
npm run studio:setup     # Python venv + CPU PyTorch + about 8.7 GB of models (checksum-verified, resumable)
npm run studio           # engine on http://127.0.0.1:4100 (serves the built UI)
npm run build            # builds the UI once (or use `npm run dev` on port 3000 for development)
```

Open the studio, write an idea, press **Produce full video**. Requirements: Python 3.10+ with venv, Node 22+, FFmpeg with libx264/libass
(set `FFMPEG_PATH` if it is not on the PATH), about 10 GB of disk and 8 GB of RAM. An NVIDIA GPU is detected and shown, but GPU-only models are not shipped.

Configuration (all optional): `STUDIO_HOME` (models and projects), `STUDIO_PORT`, `STUDIO_HOST`, `STUDIO_COUNTRY` (licence territory), `STUDIO_THREADS`, `FFMPEG_PATH`, `STUDIO_PYTHON`.
The engine listens on 127.0.0.1 only and refuses cross-origin writes.

## Commands

```bash
npm test                # engine tests (scheduler, timeline, captions, render graph, Director, licence blocking, storage)
npm run typecheck       # strict TypeScript
npm run studio:verify   # live check of every pinned model URL, size and licence record (HEAD requests only)
npm run studio:e2e      # full acceptance run against a running engine: real models, real render, ffprobe verification
```

CI (`.github/workflows/ci.yml`) runs typecheck, tests, Python syntax, docs sync and the build on GitHub's free CPU runners.
It cannot generate video: GitHub has no free GPU.

---

## Hartley Ad Studio (original tool, still included at `#/ad-studio`)

A mobile-first, private-by-design web app that turns real product photos and facts into a ready-to-post 9:16 TikTok Shop ad presented by your recurring AI character, Hartley.

Everything runs in the browser. There are no API keys, logins, paid services or credits.

## What it does

1. **Product** — add 1–5 real product photos, product name, category, price, offer, 3–5 factual features and claims to avoid.
2. **Presenter** — upload Hartley's reference image once. It is saved in IndexedDB on this device, and her locked description is inserted into every prompt: `adult British woman, mid-20s, long dark wavy hair, brown eyes, small gold hoops, brown ribbed top zipped up, warm and relaxed.`
3. **Script** — smart templates build four 8-second scenes (18 spoken words maximum each) in Show & tell, 3 reasons, Unboxing or Offer style. Facts only. Claims to avoid are checked and block prompts and export until fixed.
4. **Flow prompts** — one detailed Veo 3.1 prompt per scene with a copy button, vertical 9:16 handheld front-camera framing, the same lived-in British bedroom in every scene, natural delivery and a soft Northern English accent. Each prompt reminds you to attach Hartley's reference image and your real product photo.
5. **Edit & export** — upload Flow clips, reorder, trim, link captions, mark real footage, change caption style, edit the call-to-action, add optional music and preview live. Beauty, Personal Care and Health scenes marked as showing product use or effects block the AI prompt and require real footage.
6. **Final check** — preflight checks, compliance validation, four required checks before download and TikTok AI-generated content and commercial disclosure reminders. Export is a 1080 × 1920 H.264/AAC MP4 with an `AI-generated` label burned into every frame.

## Tech

- Vite, React, TypeScript and plain CSS
- Self-hosted variable fonts (Manrope and Fraunces)
- IndexedDB for projects, media and the saved presenter reference
- Single-thread `@ffmpeg/ffmpeg` + `@ffmpeg/core` (loaded same-origin from `public/ffmpeg`, copied on `postinstall`)

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000. The first launch offers a fully working sample ad with generated demo clips.

```bash
npm run build     # type-check and build to dist/
npm run preview   # serve the production build
```

## Deploy

Pushing to `main` runs `.github/workflows/deploy.yml`, which installs dependencies, builds `dist/` and deploys it to GitHub Pages. Vite uses `base: './'` so the build works at a project URL such as `https://<user>.github.io/hartley-ad-studio/`.

## Privacy and storage

Projects, media and the presenter reference stay in this browser's IndexedDB. Nothing is uploaded. Export runs on-device with ffmpeg.wasm, so the 31 MB video engine loads once per export session.
