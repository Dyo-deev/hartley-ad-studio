# Hartley Ad Studio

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
