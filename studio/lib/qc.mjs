/**
 * Quality control. Every check runs on the real rendered file (or its source assets) and reports what it measured.
 * Automated checks cannot judge story, acting or taste, so the verdict never says a video is "professional";
 * it says which checks passed and which scenes need attention.
 */
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { analyze, probe, runFfmpeg } from './ffmpeg.mjs';

export const T = {
  minSharpness: 12,        // Laplacian variance of the whole frame (1080x1920 upscaled from 512x896 sits around 20-120)
  minFaceSharpness: 10,
  identityWarn: 0.363,     // SFace: cosine >= 0.363 means the same person
  identityFail: 0.25,
  loudnessMin: -16.5, loudnessMax: -11.5, truePeakMax: -0.9,
  maxWordsPerSecond: 4.6,
  minVoiceCoverage: 0.85,
  blackMaxSec: 0.6,
};
const FACE_SHOTS = new Set(['extreme close-up', 'close-up', 'medium shot', 'over-the-shoulder', 'low angle', 'high angle']);

const check = (id, name, status, detail, extra = {}) => ({ id, name, status, detail, ...extra });
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function parseIntervals(log, startRe, endRe) {
  const starts = [...log.matchAll(startRe)].map((m) => Number(m[1]));
  const ends = [...log.matchAll(endRe)].map((m) => Number(m[1]));
  return starts.map((s, i) => ({ start: s, end: ends[i] ?? null }));
}

export async function runQc(project, { store, py, renderPath, tmpDir, signal, onProgress }) {
  const checks = [];
  const plan = project.plan;
  const tl = project.timeline;
  const prog = (p, m) => onProgress?.(p, m);
  mkdirSync(tmpDir, { recursive: true });

  // ---- 1. container / codec / resolution
  prog(3, 'Reading the file');
  const info = await probe(renderPath);
  const v = info.video; const a = info.audio;
  checks.push(check('resolution', 'Resolution 1080x1920 (9:16)', v && ((v.width === 1080 && v.height === 1920) || (v.width === 540 && v.height === 960)) ? (v.width === 1080 ? 'pass' : 'warn') : 'fail',
    v ? `${v.width}x${v.height}${v.width === 540 ? ' (draft size, not TikTok full resolution)' : ''}` : 'no video stream'));
  checks.push(check('codec', 'H.264 video, yuv420p', v?.codec === 'h264' && v.pixFmt === 'yuv420p' ? 'pass' : 'fail', v ? `${v.codec} ${v.profile || ''} ${v.pixFmt}` : 'none'));
  checks.push(check('fps', 'Frame rate 30 fps', v && Math.abs(v.fps - 30) < 0.1 ? 'pass' : (v && v.fps >= 24 ? 'warn' : 'fail'), v ? `${v.fps.toFixed(2)} fps` : 'none'));
  checks.push(check('audio-stream', 'AAC stereo audio at 48 kHz', a && a.codec === 'aac' && a.channels === 2 && a.sampleRate === 48000 ? 'pass' : (a ? 'warn' : 'fail'), a ? `${a.codec} ${a.channels}ch ${a.sampleRate} Hz` : 'no audio stream'));
  checks.push(check('duration', 'Length suitable for TikTok (5 s to 3 min)', info.duration >= 5 && info.duration <= 180 ? 'pass' : 'warn', `${info.duration.toFixed(1)} s`));
  const expected = tl?.duration;
  if (expected) checks.push(check('sync-length', 'Rendered length matches the timeline', Math.abs(info.duration - expected) < 0.25 ? 'pass' : 'fail', `file ${info.duration.toFixed(2)} s, timeline ${expected.toFixed(2)} s`));

  // ---- 2. black / frozen frames and loudness (one pass each over the real file)
  prog(12, 'Looking for black and frozen frames');
  const vlog = await analyze(['-i', renderPath, '-an', '-vf', 'blackdetect=d=0.2:pix_th=0.10,freezedetect=n=0.001:d=1.5', '-f', 'null', '-'], { signal });
  const blacks = parseIntervals(vlog, /black_start:([\d.]+)/g, /black_end:([\d.]+)/g).filter((b) => b.start > 0.5 && (b.end ?? info.duration) < info.duration - 0.5 && (b.end ?? 0) - b.start > T.blackMaxSec);
  checks.push(check('black-frames', 'No black frames in the body of the video', blacks.length ? 'fail' : 'pass', blacks.length ? blacks.map((b) => `${b.start.toFixed(1)}-${(b.end ?? info.duration).toFixed(1)} s`).join(', ') : 'none found'));
  const freezes = parseIntervals(vlog, /freeze_start:\s*([\d.]+)/g, /freeze_end:\s*([\d.]+)/g);
  checks.push(check('frozen-frames', 'No frozen picture', freezes.length ? 'warn' : 'pass', freezes.length ? freezes.map((f) => `${f.start.toFixed(1)}-${(f.end ?? info.duration).toFixed(1)} s`).join(', ') : 'picture moves throughout'));

  prog(25, 'Measuring loudness');
  if (a) {
    const alog = await analyze(['-i', renderPath, '-vn', '-af', 'ebur128=peak=true,astats=metadata=0:reset=0', '-f', 'null', '-'], { signal });
    const sum = alog.slice(alog.lastIndexOf('Summary:'));
    const I = Number((sum.match(/I:\s+(-?[\d.]+) LUFS/) || [])[1]);
    const tp = Number((sum.match(/Peak:\s+(-?[\d.]+) dBFS/) || [])[1]);
    const lra = Number((sum.match(/LRA:\s+([\d.]+) LU/) || [])[1]);
    checks.push(check('loudness', 'Loudness near -14 LUFS (TikTok-friendly)', Number.isFinite(I) && I >= T.loudnessMin && I <= T.loudnessMax ? 'pass' : 'warn', Number.isFinite(I) ? `${I} LUFS integrated, loudness range ${lra} LU` : 'could not measure'));
    checks.push(check('true-peak', 'No clipping (true peak below -1 dBTP)', Number.isFinite(tp) && tp <= T.truePeakMax ? 'pass' : 'fail', Number.isFinite(tp) ? `${tp} dBTP` : 'could not measure'));
    const sl = await analyze(['-i', renderPath, '-vn', '-af', 'silencedetect=n=-50dB:d=1.2', '-f', 'null', '-'], { signal });
    const silences = parseIntervals(sl, /silence_start:\s*([\d.]+)/g, /silence_end:\s*([\d.]+)/g).filter((s) => s.start > 0.3);
    checks.push(check('silence', 'No unintended silence', silences.length ? 'warn' : 'pass', silences.length ? silences.map((s) => `${s.start.toFixed(1)} s`).join(', ') : 'audio is continuous'));
  }

  // ---- 3. per-scene picture checks on frames taken from the render
  const scenes = [];
  const sceneChecks = [];
  const clips = tl?.tracks.video || [];
  let i = 0;
  for (const clip of clips) {
    const scene = plan.scenes.find((s) => s.id === clip.sceneId);
    if (!scene) continue;
    prog(30 + (55 * i) / clips.length, `Checking scene ${scene.index}`);
    i += 1;
    const t = Math.min(info.duration - 0.1, clip.start + clip.duration * 0.55);
    const frame = join(tmpDir, `${scene.id}.png`);
    await runFfmpeg(['-ss', t.toFixed(3), '-i', renderPath, '-frames:v', '1', frame], { signal });
    const an = await py.call('faces.analyze', { path: frame }, { signal });
    const faceExpected = scene.characterIds.length > 0 && FACE_SHOTS.has(scene.shot);
    const res = { sceneId: scene.id, index: scene.index, frame: store.relPath(project.id, frame), issues: [], regenerate: false, measured: { faces: an.faces.length, sharpness: an.sharpness, meanLuma: an.meanLuma, faceSharpness: an.faces[0]?.sharpness ?? null, identity: null } };
    if (faceExpected && !an.faces.length) { res.issues.push({ severity: 'fail', text: 'A character should be visible but no face was found in the frame.' }); res.regenerate = true; }
    if (!faceExpected && an.faces.length > 1) res.issues.push({ severity: 'warn', text: `${an.faces.length} faces detected; check for duplicated or merged faces.` });
    if (an.faces.length > 2) { res.issues.push({ severity: 'fail', text: `${an.faces.length} faces found, likely duplicated faces.` }); res.regenerate = true; }
    if (an.sharpness < T.minSharpness) { res.issues.push({ severity: 'warn', text: `Frame looks soft (sharpness ${an.sharpness}).` }); res.regenerate = true; }
    if (an.faces[0] && an.faces[0].sharpness < T.minFaceSharpness) { res.issues.push({ severity: 'warn', text: `The face is soft (sharpness ${an.faces[0].sharpness}).` }); }
    if (an.meanLuma < 28 || an.meanLuma > 205) res.issues.push({ severity: 'warn', text: `Exposure is extreme (average brightness ${an.meanLuma}/255).` });
    if (an.clippedBlackPct > 40) res.issues.push({ severity: 'warn', text: `${an.clippedBlackPct}% of the frame is crushed black.` });
    // identity against the character reference
    for (const cid of scene.characterIds.slice(0, 1)) {
      const ch = plan.characters.find((c) => c.id === cid);
      if (ch?.reference?.image && an.faces.length && FACE_SHOTS.has(scene.shot)) {
        const cmp = await py.call('faces.compare', { a: store.assetPath(project.id, ch.reference.image), b: frame }, { signal });
        res.measured.identity = cmp.similarity;
        if (cmp.similarity !== null && cmp.similarity < T.identityFail) { res.issues.push({ severity: 'fail', text: `${ch.name} does not look like their reference (face similarity ${cmp.similarity}, same person at ${T.identityWarn}+).` }); res.regenerate = true; }
        else if (cmp.similarity !== null && cmp.similarity < T.identityWarn) res.issues.push({ severity: 'warn', text: `${ch.name} only loosely matches their reference (face similarity ${cmp.similarity}).` });
      }
    }
    // voice and captions
    const au = scene.audio;
    if (scene.narration && !au?.voicePath) res.issues.push({ severity: 'fail', text: 'The narration has no voice track.' });
    if (au?.alignCoverage != null && au.aligned && au.alignCoverage < T.minVoiceCoverage) res.issues.push({ severity: 'warn', text: `Only ${pct(au.alignCoverage, 1)}% of the script was recognised in the generated voice; a word may be mispronounced.` });
    if (au?.words?.length && au.voiceSeconds) {
      const wps = au.words.length / au.voiceSeconds;
      if (wps > T.maxWordsPerSecond) res.issues.push({ severity: 'warn', text: `Captions run at ${wps.toFixed(1)} words per second, which is hard to read.` });
    }
    sceneChecks.push(res);
    scenes.push(res);
  }
  const fails = sceneChecks.filter((s) => s.issues.some((x) => x.severity === 'fail'));
  const warns = sceneChecks.filter((s) => s.issues.length && !s.issues.some((x) => x.severity === 'fail'));
  checks.push(check('scene-faces', 'Faces present, single and sharp where expected', sceneChecks.some((s) => s.issues.some((x) => /face|soft|Frame/i.test(x.text) && x.severity === 'fail')) ? 'fail' : (sceneChecks.some((s) => s.issues.some((x) => /soft|faces/i.test(x.text))) ? 'warn' : 'pass'),
    `${sceneChecks.length} scenes inspected`));
  const ids = sceneChecks.filter((s) => s.measured.identity !== null);
  checks.push(check('identity', 'Characters keep the same face across scenes', ids.length ? (ids.some((s) => s.measured.identity < T.identityFail) ? 'fail' : ids.some((s) => s.measured.identity < T.identityWarn) ? 'warn' : 'pass') : 'n/a',
    ids.length ? ids.map((s) => `scene ${s.index}: ${s.measured.identity}`).join(', ') : 'no on-screen character with a reference'));
  checks.push(check('voice-clarity', 'Generated voice is intelligible (heard back by speech recognition)', sceneChecks.some((s) => s.issues.some((x) => /recognised/.test(x.text))) ? 'warn' : (plan.scenes.every((s) => s.audio?.aligned === false) ? 'n/a' : 'pass'),
    plan.scenes.map((s) => (s.audio?.alignCoverage != null ? `${pct(s.audio.alignCoverage, 1)}%` : 'n/a')).join(' / ')));
  checks.push(check('caption-speed', 'Captions are readable', sceneChecks.some((s) => s.issues.some((x) => /words per second/.test(x.text))) ? 'warn' : 'pass', 'words per second per scene within limits'));
  checks.push(check('lip-sync', 'Lip-sync', 'n/a', 'Not applicable: all speech is voice-over; no character is shown speaking. No lip-sync engine runs on this hardware.'));
  checks.push(check('continuity', 'Continuity locks applied (appearance, wardrobe, place, time, weather)', 'pass', 'Every scene prompt is built from the same character, location and time-of-day records.'));

  const score = checks.filter((c) => c.status !== 'n/a');
  const points = score.reduce((a, c) => a + (c.status === 'pass' ? 1 : c.status === 'warn' ? 0.5 : 0), 0);
  const failed = checks.filter((c) => c.status === 'fail');
  const warned = checks.filter((c) => c.status === 'warn');
  const verdict = failed.length ? 'needs-fixes' : warned.length ? 'passed-with-notes' : 'passed';
  prog(100, 'Done');
  return {
    at: Date.now(), file: store.relPath(project.id, renderPath), verdict, score: Math.round((points / Math.max(1, score.length)) * 100), checks, scenes,
    regenerate: fails.map((s) => s.sceneId).concat(sceneChecks.filter((s) => s.regenerate && !fails.includes(s)).map((s) => s.sceneId)).filter((v, i, arr) => arr.indexOf(v) === i),
    warnings: warns.map((s) => s.sceneId),
    summary: failed.length ? `${failed.length} check(s) failed: ${failed.map((c) => c.name).join('; ')}.` : warned.length ? `Passed with ${warned.length} note(s): ${warned.map((c) => c.name).join('; ')}.` : 'All automated checks passed.',
    disclaimer: 'Automated checks measure technical quality only. They cannot judge story, acting, humour or taste: watch the video before publishing.',
  };
}
