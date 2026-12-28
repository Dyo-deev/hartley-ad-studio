# Acceptance runs

Real runs of `npm run studio:e2e` against the engine on a 4-vCPU Xeon, 7.9 GB RAM, no GPU. Nothing is simulated: every image,
voice, clip and render came from the models listed in `docs/MODELS.md`, and the file was verified with ffprobe.

| Run | Settings | Result |
|---|---|---|
| `2026-12-28-emotional-1080x1920.log` | emotional, 20 s idea, standard quality, TikTok preset, voice `bm_george` | 17/17 checks, 16.0 min, 19.0 s MP4 at 1080x1920, -14.1 LUFS, face similarity 0.61-0.66 across scenes, speech read-back 100% |
| `2026-12-28-mystery-draft-540x960.log` | mystery, 15 s idea, draft quality and draft preset | 17/17 checks, face similarity 0.55-0.58; the quality report correctly warned that 540x960 is not TikTok full resolution |

Known weaknesses seen in these runs (kept here rather than hidden):

- Clothing colour can drift between scenes (the coat was blue, olive and near-black in different scenes). Face identity is held by the identity adapter; clothing is only guided by the prompt.
- A character listed in a scene tends to dominate the frame, so "a crowd on the pier" can become one man on the pier.
- Dark moods produce heavily crushed shadows; the quality check flags frames with more than 40% crushed black.
- The small local language model writes competent but plain stories, and its sound-effect and music choices are overridden by deterministic rules.
