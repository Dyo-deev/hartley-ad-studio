# Architecture

Cloud Ultra Studio is the AI TikTok video studio added to this repository. The original Hartley Ad Studio is untouched and
still available at `#/ad-studio`.

```
 browser UI (React/TS, src/studio)  <--HTTP + SSE-->  engine (Node, studio/server.mjs)
                                                         |  scheduler / resource manager
                                  +----------------------+-----------------------------+
                                  |                      |                             |
                    Python AI worker (studio/py)   llama.cpp server           FFmpeg (render, QC)
        image, identity, depth motion, speech,      local language model       transitions, grade, captions,
        recognition, faces, music/sfx synthesis     (Director)                 mix, loudness, encode
```

No cloud calls, no API keys. Models live in `STUDIO_HOME` (default `~/.cache/cloud-ultra-studio`); projects live in
`STUDIO_HOME/data/projects/<id>/` as `project.json` plus an `assets/` folder.

## The AI Director, step by step

| # | Stage | Where | What really happens |
|---|---|---|---|
| 1-4 | Idea, concept, script, storyboard | `director.mjs` + llama.cpp (Qwen3-4B) | JSON-schema constrained generation of title, characters, locations, per-scene narration/visual/shot/camera/sfx. A labelled template planner is the fallback when the model is not installed. |
| 5-7 | Characters, locations, continuity | `director.mjs` | Appearance, wardrobe, place, time of day and weather are stored once and injected into every scene prompt. |
| 8 | Character reference | `py/image.py` | A portrait is generated (or your own photo uploaded); the face is cropped (YuNet) and encoded (CLIP ViT-H) for the IP-Adapter. |
| 9 | Scene images | `py/image.py` | Realistic Vision V5.1 + LCM-LoRA with the identity adapter; per-scene seeds; versions kept. |
| 10 | Inspect images | `py/faces.py` | Face present when expected, duplicated faces, sharpness, exposure; flagged scenes are regenerated once. |
| 11 | Voices | `py/speech.py` | Kokoro TTS per scene (or per dialogue line/character), then Whisper hears it back to time every word. |
| 12 | Camera motion | `py/motion.py` | Depth Anything V2 depth map re-projected along a camera path (push, pull, pan, tilt, orbit, handheld). **Not generative video.** |
| 13 | Music and SFX | `py/synth.py` | Procedural synthesis (oscillators, Karplus-Strong, filtered noise, reverb). **Not neural audio.** |
| 14 | Assemble | `timeline.mjs` | Multi-track timeline: video, voice, SFX, music, captions; audio and captions are anchored to their scene. |
| 15 | Render | `render.mjs` | One FFmpeg filter graph: xfade transitions, colour grade, burned word-timed captions, voice compression, music ducking (sidechain), loudnorm, limiter; 1080x1920, H.264 High, yuv420p, 30 fps, AAC 48 kHz, faststart. |
| 16 | Quality control | `qc.mjs` | Real measurements on the rendered file (below). |
| 17 | Regenerate | `pipeline.mjs` | Scenes whose checks fail are regenerated once (new seed) and the video is re-rendered and re-checked. |

## Resource manager (`scheduler.mjs`, `hardware.mjs`)

Owners (Python worker, language model, FFmpeg) report their real resident memory from `/proc`. A job declares its owner and
peak memory. It starts only when the projected total fits the budget (machine or cgroup limit minus a reserve). Otherwise
idle owners are unloaded, largest first (model switching); if it still cannot fit and nothing is running, the job fails at
once with the numbers. Heavy CPU jobs run one at a time; the worker also unloads the 5 GB image sampler before loading any
other model. Idle workers are stopped after five minutes.

## Quality control (`qc.mjs`)

ffprobe format checks (resolution, codec, pixel format, fps, audio), blackdetect, freezedetect, EBU R128 loudness and true
peak, silencedetect, per-scene frame inspection (face count, face sharpness, exposure), SFace identity similarity against
the character reference, speech-recognition coverage of the generated voice, and caption reading speed. The report lists
each measurement. Its verdict is `passed`, `passed-with-notes` or `needs-fixes` and always carries the disclaimer that
automated checks cannot judge story or taste; it never says a video is "professional".

## What is limited by hardware

See `docs/FREE-INFRASTRUCTURE.md` and the capability matrix on the System page. In short, on a CPU-only 8 GB machine:
real photographic stills with real depth-based camera motion, real voices, real captions and a real multi-scene MP4;
no generative video, no lip-sync.

## Tests

- `npm test`: prompt checks for the legacy tool plus 13 engine tests (scheduler, timeline, captions, render graph, Director, licence blocking, storage safety).
- `npm run studio:verify`: live HEAD checks of every pinned model URL and size, licences present.
- `npm run studio:e2e`: the full acceptance run against a running engine (real models, real render, ffprobe checks).
