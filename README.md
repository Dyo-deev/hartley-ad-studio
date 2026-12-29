# Cloud Ultra Studio

An AI video studio for TikTok, Reels and Shorts that runs on your own computer. Write an idea or upload a picture; the
studio writes the script, **generates real moving video**, adds voices, lip-sync, music, sound effects and captions, and
exports a 1080 x 1920 MP4.

**Free: no API keys, no accounts, no credits, no subscription, no paid GPU.** Every model is open, downloaded once and
checked against a pinned checksum. Nothing you make leaves your computer.

## What it does

| Part | How it works | Good to know |
|---|---|---|
| Text to video | FastWan 2.2 TI2V 5B, a video diffusion model, on the processor | Every frame is drawn by the model. No sample clips, no zooming photos |
| Picture to video | The same model starts from your picture | The person or place in the picture is kept |
| Script and scenes | Qwen3 4B writes story, scenes, movement and conversations; 17 kinds of video | Or paste your own words. "Rosa: Is it ready?" lets Rosa say that line |
| Voices | Kokoro, 54 voices in 9 languages; several speakers in one video | Or upload your own recordings |
| Lip-sync | MuseTalk 1.5 works out how the mouth has to move; the mouth in the clip is then bent to that shape, so skin and beard stay natural. Two people can talk to each other | Needs faces that look towards the camera |
| Music and effects | 12 music styles and 18 effects, synthesised by the studio | Or upload your own music |
| Editing | Timeline with trims, speed, transitions, colours, levels, captions and titles | One scene can be made again without touching the rest |
| Export | 1080 x 1920, 30 fps, H.264, AAC, loudness for TikTok, Reels or Shorts; subtitles as SRT | |
| Quality check | Measures the finished file: format, black or frozen frames, loudness, real movement, faces, lip-sync, speech | It cannot judge story or taste |

Scenes can also be a still picture with a camera move (depth based). That is quick, and the studio always labels it
**not AI video**.

## How long it takes

Measured on 4 processor threads (Xeon E-2386G, AVX-512), 16 GB of memory and no graphics card:

<!-- times -->

The studio measures your computer while it works and corrects its own estimates. Without AVX-512 the video model is about
two times slower.

## Honest limits

- Clips are short (about 2 to 10 seconds per scene) and drawn at up to 480 x 832, then enlarged to 1080 x 1920.
  They look good on a phone, but they are not the quality of the large paid services.
- Hands, small text and crowds often go wrong. A fast turn of the head can distort a face for a moment.
- From text alone, a person looks different in every scene. For the same person in several scenes, use a character: the
  studio then starts each scene from that character's picture.
- Lip-sync works on clear faces that look towards the camera. Side views and covered mouths look worse.
- Music and effects are synthesised, not made by a neural model. Captions and texts can show Latin, Hindi, Japanese and Chinese letters; other alphabets and emoji cannot be burned in.
- Video needs about 12 GB of memory in the computer. On smaller ones the studio says so and offers stills with camera moves.
- There is no faster path for NVIDIA cards yet: the studio detects them, but no such code was tested, so none is offered.

[docs/MODELS.md](docs/MODELS.md) lists every model with its licence, and every model that was left out with the reason.
[docs/FREE-INFRASTRUCTURE.md](docs/FREE-INFRASTRUCTURE.md) records what free cloud services really offer.

## Start

You need Linux (or Windows with WSL2), Node 22 or newer, Python 3.10 or newer with `venv`, FFmpeg with libx264 and libass,
about 25 GB of free disk space and 16 GB of memory.

```bash
git clone -b cloud-ultra-studio https://github.com/Dyo-deev/hartley-ad-studio.git cloud-ultra-studio
cd cloud-ultra-studio
npm install
npm run studio:setup     # Python packages and all models; can be stopped and continued
npm run build            # the interface
npm run studio           # then open http://127.0.0.1:4100
```

`npm run studio:setup -- --list` shows every download with its size first, `--basic` leaves out the video and lip-sync
models. You can also install or remove models later on the **Models** page.

To use the studio from a phone in the same network, start it with `STUDIO_HOST=0.0.0.0 npm run studio` and open
`http://<address of the computer>:4100`. There is no password, so do this only in a network you trust.

| Setting | Meaning |
|---|---|
| `STUDIO_HOME` | Where models and projects are kept (default `~/.cache/cloud-ultra-studio`) |
| `STUDIO_PORT`, `STUDIO_HOST` | Address of the studio (default `127.0.0.1:4100`) |
| `STUDIO_THREADS` | Processor threads to use (default: all) |
| `STUDIO_COUNTRY` | Two-letter country, because some licences exclude regions (default: from the time zone) |
| `FFMPEG_PATH`, `STUDIO_PYTHON` | Other programs than the ones found by themselves |

## Use a second computer

A second computer with the same code and models can help: in **Settings**, switch on "Let other computers in my network help"
and run the command shown there on the other computer (`npm run studio:helper -- --studio ... --key ...`). It takes over
video, lip-sync, smoothing and sharpening jobs, so two scenes are made at the same time. If it is switched off, the studio
simply goes on alone. Use this only in a network you trust.

## Work on the code

```bash
npm run dev              # interface on port 3000 with live reload (start the studio next to it)
npm test                 # engine, server, timeline, captions, licences; needs no models
npm run typecheck
npm run studio:verify    # checks that every pinned download still exists upstream
npm run studio:e2e       # makes a real video with a running studio and checks the file
npm run studio:ui-test   # uses the interface like a person, on a desktop and a phone screen
```

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the parts and how to add another model.
[docs/acceptance](docs/acceptance) holds the logs of real runs.

## Your responsibility

You decide what you publish. Do not make videos of real people without their consent, and use TikTok's AI-generated
content label where its rules ask for it. The licences of the models allow commercial use unless
[docs/MODELS.md](docs/MODELS.md) says otherwise.
