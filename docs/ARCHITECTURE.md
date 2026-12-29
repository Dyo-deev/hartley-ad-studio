# Architecture

```
 interface (React, src/studio)  <-- HTTP + live events -->  engine (Node, studio/server.mjs)
                                                               |
                          stages (studio/lib/stages)  -->  scheduler with a memory budget
                                                               |
        +---------------------------+--------------------------+-------------------+------------------+
        |                           |                          |                   |                  |
  Python worker "py"         Python worker "aux"          llama.cpp server      FFmpeg            Node itself
  video, lip-sync,           voices, speech recognition,  script and prompts    export, checks    plans, timeline
  pictures, finishing        faces, sound, uploads,
  (one at a time)            camera moves
```

Nothing leaves the computer: there are no cloud calls and no keys. The engine listens on `127.0.0.1` and refuses writes that
come from other web sites. Models live in `STUDIO_HOME/models`, projects in `STUDIO_HOME/data/projects/<id>/` (`project.json`
plus `assets/`), the library in `STUDIO_HOME/data/assets/`.

## From idea to file

| Stage | Code | What happens |
|---|---|---|
| Script | `director.mjs`, `llm.mjs` | Qwen3 4B writes title, characters, places and scenes into a fixed JSON form. Without the model a template planner fills in, and the video says so. |
| Voices | `stages/sound.mjs`, `py/speech.py` | Kokoro speaks every scene (each character with their own voice) and gives the time of every word, in all nine languages. Japanese and Chinese are turned into sounds by `py/pronounce.py`. Whisper listens to an English voice and shows words that came out wrong; it also times the words of an own recording. |
| Characters, pictures | `people.mjs`, `stages/pictures.mjs`, `py/image.py` | Who somebody is (person or animal, sex, age, looks) is said first and plainly, because these models do not know names. Realistic Vision with LCM-LoRA draws the picture, IP-Adapter keeps a character's face the same. Used as the first picture of a clip. |
| Clips | `stages/clips.mjs`, `py/video.py` | See "The video model" below. The clip of the model is kept; the version that fits the scene is made from it by `py/enhance.py` (RIFE in-between frames, enlargement, 1080 x 1920, 30 fps). |
| Lip-sync | `stages/lips.mjs`, `py/lipsync.py` | See below. |
| Sound | `stages/sound.mjs`, `py/synth.py` | Music and effects by synthesis (oscillators, plucked strings, filtered noise, reverb), not by a neural model. |
| Timeline | `timeline.mjs` | Tracks for clips, voices, effects, music, captions and titles. Sound and captions are tied to their scene, so they move with it. The timeline notices by itself when a clip, recording or tune has changed, and keeps what was set by hand. |
| Export | `render.mjs` | One FFmpeg graph: transitions, colours, captions (libass), voice compression, music that makes room for the voice, loudness and limiter. |
| Check | `qc.mjs` | Measurements on the finished file. A check that measured nothing says "not used". |

`stages/produce.mjs` runs all of this in order, skips everything that is still valid, continues after a scene that failed, and
can be stopped and continued at any time. A clip that is being drawn is saved after every pass of the model.

## The video model on a processor

`FastWan2.2-TI2V-5B` is a distilled version of Wan 2.2 with 5 billion parameters. It needs three passes instead of a hundred,
which is what makes a processor usable at all. Its normal software needs a large graphics card, so the studio has its own
runner:

- `py/wan_gguf.py` reads the 8-bit weights straight from the GGUF file.
- `py/wan_dit.py` builds one transformer block as an OpenVINO graph in 8-bit arithmetic and streams the 30 blocks through it, so
  about 3.3 GB of memory are enough instead of 20 GB.
- `py/wan_text.py` runs the UMT5-XXL text encoder block by block; results are kept, so a prompt is read only once.
- `py/wan_vae.py` encodes the first picture; the small TAEHV decoder turns the result into frames.
- `py/video.py` joins these parts, saves the state after every pass, and measures how much of the movement a pan, zoom or
  rotation could not explain. This number shows that a clip is real video and not a moving photograph.

`video-specs.mjs` chooses the number of frames for a scene and estimates the time. The estimate is corrected with every real run.

## Pictures and lip-sync

Both use networks of the Stable Diffusion 1 family. `py/graphs.py` builds them as OpenVINO graphs directly from the published
weight files: `py/picturenet.py` for pictures (with the LCM-LoRA merged in and the extra attention of IP-Adapter),
`py/lipnet.py` for MuseTalk 1.5, its tiny picture codec and the sound encoder of Whisper tiny. Most layers run in 8-bit arithmetic. The value ranges
for this were measured with `scripts/calibrate.py` and are stored next to the code (`*-ranges.json`); `STUDIO_FLOAT=1` switches
back to normal precision for comparisons.

**Two people in a picture.** The first one stands on the left. Each learned face counts only on its own side, so nobody gets
a mixture of both faces.

**Lip-sync.** MuseTalk draws a soft face of 256 x 256 points and removes every beard. Blended into a clip of 1080 x 1920 this
looks wrong, so the studio does not use the drawing itself. `py/lipsync.py` follows the face through the clip (MediaPipe face
points), lets MuseTalk draw the lower half for every frame with speech, and reads from both pictures where the points of the
face are. Then it bends the original frame to the drawn shape (radial basis functions), and takes only the inside of the open
mouth from the drawing. So the picture stays sharp and natural, and because only the shape counts, a picture codec of 10 MB is
enough, which makes this several times faster. When two people talk to each other, every line moves the mouth of its own
speaker. Finished drawings are kept while the work goes on, so it continues there after a stop. The clip without lip-sync is
kept too, so it can be switched off at once. The quality check measures the mouth again in the finished clip and compares it
with the movement that was asked for.

## Memory and order of work

`scheduler.mjs` knows how much memory the computer or container really has and how much every kind of job needs (`needs.mjs`,
measured peaks plus a margin). It runs heavy jobs one after another, unloads idle models when the next job needs the space, and
refuses a job that can never fit, with the numbers. `capabilities()` in `pipeline.mjs` decides from this and from the installed models what
the interface offers. Something that cannot run is shown with the reason, never as a button that does nothing.

## Help from other computers

`helpers.mjs` opens a second, separate port (4200) only while this is switched on in the settings. A helper (`helper-client.mjs`,
started with `npm run studio:helper`) signs in with the key, says what it can do, and asks for work. For the scheduler it looks
like another Python worker: the same call, the same progress, the same way to stop. Files that a job needs are sent along with
it, results come back the same way. Jobs that may leave the computer name the skills they need (`away` in `stages/`), and a
helper must run the same version of the code. If it goes silent or says goodbye, the job returns to the queue.

This is the place to connect other free computing power later: write another program that speaks the five requests of
`helper-client.mjs` (`/hello`, `/work`, `/file`, `/progress`, `/done`), and nothing else has to change.

## Add a model

1. Add it to `IMPLEMENTED` in `registry.mjs` (licence, source, files) and its checksums to `checksums.json`.
2. Put the code into a module in `studio/py/` with functions `name(params, progress)`, and the module name into `ALLOWED` in `worker.py`.
3. Add the memory need and the list of models to `needs.mjs`, and call it from a stage with `this._submit({...})` and `this._py(...)`.
4. Run `npm test`, `npm run studio:verify` and `node scripts/gen-model-docs.mjs`.

Models that were looked at but not used are in `CATALOGUED` with the reason. They are never offered.

## Tests

- `npm test`: engine and server, including the whole server on a computer without any model.
- `npm run studio:verify`: every pinned download still exists with the right size.
- `npm run studio:ui-test`: the interface, used like a person would, on a desktop and a phone screen.
- `npm run studio:e2e`: a complete video with the real models; the logs of such runs are in `docs/acceptance`.
