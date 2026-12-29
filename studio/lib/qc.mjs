/**
 * Quality control. Every check runs on the real rendered file (or its source assets) and reports what it measured.
 * A check that cannot measure something says "not used"; nothing passes by default.
 * Automated checks cannot judge story, acting or taste, so the verdict never says a video is "professional";
 * it says which checks passed and which scenes need attention.
 */
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { analyze, probe, runFfmpeg } from './ffmpeg.mjs';
import { PRESETS } from './render.mjs';
import { mouths } from './stages/lips.mjs';
import { VIDEO_KINDS } from './video-specs.mjs';
import { wide } from './words.mjs';

export const T = {
  minSharpness: 12,        // Laplacian variance of the whole frame (1080x1920 upscaled from 512x896 sits around 20-120)
  minFaceSharpness: 10,
  identityWarn: 0.363,     // SFace: cosine >= 0.363 means the same person
  identityFail: 0.25,
  loudnessMin: -16.5, loudnessMax: -11.5, truePeakMax: -0.9,
  maxWordsPerSecond: 4.6,
  minVoiceCoverage: 0.85,
  blackMaxSec: 0.6,
  minMovement: 2.5,        // average change per pixel (0-255) left after removing what a pan, zoom or rotation explains
  minLipMatch: 0.5,        // how well the mouth in the clip follows the movement the lip-sync model asked for (-1 to 1); a full beard hides part of it
  maxLipShift: 0.14,       // seconds between the mouth and the voice that people start to notice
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
  const wantFps = PRESETS[project.renders?.find((r) => store.assetPath(project.id, r.path) === renderPath)?.preset]?.fps || 30;
  checks.push(check('fps', `Frame rate ${wantFps} fps`, v && Math.abs(v.fps - wantFps) < 0.1 ? 'pass' : (v && v.fps >= 23.9 ? 'warn' : 'fail'), v ? `${v.fps.toFixed(2)} fps` : 'none'));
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
  const clips = tl?.tracks.video || [];
  const real = (k) => !!VIDEO_KINDS[k]?.real;
  let i = 0;
  for (const clip of clips) {
    const scene = plan.scenes.find((s) => s.id === clip.sceneId);
    if (!scene) continue;
    prog(30 + (55 * i) / clips.length, `Checking scene ${scene.index}`);
    i += 1;
    const kind = scene.motion?.kind || 'camera-move';
    const issues = [];
    const res = { sceneId: scene.id, index: scene.index, kind, frame: null, issues, regenerate: false, measured: { faces: 0, sharpness: null, meanLuma: null, faceSharpness: null, identity: null, movement: null } };
    // A generated clip changes over time, so it is looked at in three places; a still only once.
    const looks = [];
    for (const [k, part] of (real(kind) ? [0.55, 0.2, 0.9] : [0.55]).entries()) {
      const frame = join(tmpDir, `${scene.id}${k ? `-${k}` : ''}.png`);
      await runFfmpeg(['-ss', Math.min(info.duration - 0.1, clip.start + clip.duration * part).toFixed(3), '-i', renderPath, '-frames:v', '1', frame], { signal });
      looks.push({ frame, ...(await py.call('faces.analyze', { path: frame }, { signal })) });
    }
    const an = looks[0];
    const most = Math.max(...looks.map((l) => l.faces.length));
    res.frame = store.relPath(project.id, an.frame);
    Object.assign(res.measured, { faces: most, sharpness: an.sharpness, meanLuma: an.meanLuma, faceSharpness: an.faces[0]?.sharpness ?? null });
    const people = scene.characterIds.length;
    const faceExpected = people > 0 && kind !== 'upload' && FACE_SHOTS.has(scene.shot);
    if (faceExpected && !most) { issues.push({ severity: real(kind) ? 'warn' : 'fail', text: 'A character should be visible but no face was found.' }); res.regenerate = true; }
    if (kind === 'camera-move' && most > Math.max(2, people)) { issues.push({ severity: 'fail', text: `${most} faces found, likely duplicated faces.` }); res.regenerate = true; }
    else if (kind === 'camera-move' && !faceExpected && most > 1) issues.push({ severity: 'warn', text: `${most} faces found; check for duplicated or merged faces.` });
    if (an.sharpness < T.minSharpness) { issues.push({ severity: 'warn', text: `Frame looks soft (sharpness ${an.sharpness}).` }); res.regenerate = kind !== 'upload'; }
    if (an.faces[0] && an.faces[0].sharpness < T.minFaceSharpness) issues.push({ severity: 'warn', text: `The face is soft (sharpness ${an.faces[0].sharpness}).` });
    if (an.meanLuma < 28 || an.meanLuma > 205) issues.push({ severity: 'warn', text: `Exposure is extreme (average brightness ${an.meanLuma}/255).` });
    if (an.clippedBlackPct > 40) issues.push({ severity: 'warn', text: `${an.clippedBlackPct}% of the frame is pure black.` });
    // does a clip that is called AI video really move by itself?
    if (real(kind) && scene.motion?.path && existsSync(store.assetPath(project.id, scene.motion.path))) {
      const mv = await py.call('video.measure', { path: store.assetPath(project.id, scene.motion.path) }, { signal });
      res.measured.movement = mv.motionBeyondCamera;
      if (mv.motionBeyondCamera < T.minMovement) { issues.push({ severity: 'warn', text: `Hardly anything moves in this clip (${mv.motionBeyondCamera}). Describe an action and make it again.` }); res.regenerate = true; }
    }
    // Do the lips follow the voice? Measured on the finished clip and checked against how it was cut in the timeline.
    if (scene.lipSync) {
      const l = scene.motion?.lips;
      const lead = scene.audio?.lead || 0;
      const early = (tl.tracks.voice.find((x) => x.sceneId === scene.id)?.offset ?? lead) - lead + (clip.trimIn || 0) / (clip.speed || 1);
      if (!l?.path || scene.motion.path !== l.path) issues.push({ severity: 'warn', text: `The lips do not follow the voice${l?.error ? `: ${l.error}` : ' yet.'}` });
      else {
        const m = l.opening ? await py.call('lipsync.measure', { path: store.assetPath(project.id, l.path), opening: l.opening, at: lead, ...mouths(scene) }, { signal }) : { match: null };
        res.measured.lips = m.match === null ? null : { match: m.match, shift: m.shift };
        if ((clip.speed || 1) !== 1) issues.push({ severity: 'warn', text: 'The lips no longer fit the voice, because the speed of the clip was changed in the timeline.' });
        else if (Math.abs(early) > T.maxLipShift) issues.push({ severity: 'warn', text: `The lips no longer fit the voice: the clip or the voice was moved by ${Math.abs(early).toFixed(2)} s in the timeline.` });
        else if (m.match !== null && (m.match < T.minLipMatch || Math.abs(m.shift) > T.maxLipShift)) issues.push({ severity: 'warn', text: `The mouth does not move the way the voice asks for (match ${m.match} of 1, ${m.shift} s apart).` });
      }
    }
    // Face against the character's reference picture. AI video from text alone has no reference, so it is not compared.
    const ch = plan.characters.find((c) => c.id === scene.characterIds[0]);
    if (ch?.reference?.image && (kind === 'photo-video' || kind === 'camera-move') && FACE_SHOTS.has(scene.shot)) {
      const found = [];
      for (const l of looks) if (l.faces.length) { const c = await py.call('faces.compare', { a: store.assetPath(project.id, ch.reference.image), b: l.frame }, { signal }); if (c.similarity !== null) found.push(c.similarity); }
      if (found.length) {
        const low = Math.min(...found);
        res.measured.identity = low;
        if (low < T.identityFail) { issues.push({ severity: 'fail', text: `${found.length > 1 ? `In a part of the clip ${ch.name}` : ch.name} does not look like their picture (face match ${low}, the same person scores ${T.identityWarn} or more).` }); res.regenerate = true; }
        else if (low < T.identityWarn) issues.push({ severity: 'warn', text: `${ch.name} only loosely matches their picture (face match ${low}).` });
      }
    }
    // voice and captions
    const au = scene.audio;
    if (scene.narration && !au?.voicePath) issues.push({ severity: 'fail', text: 'The narration has no voice track.' });
    if (au?.alignCoverage != null && au.aligned && au.alignCoverage < T.minVoiceCoverage) issues.push({ severity: 'warn', text: `Only ${pct(au.alignCoverage, 1)}% of the script was recognised in the generated voice; a word may be mispronounced.` });
    if (au?.words?.length && au.voiceSeconds) {
      const wps = au.words.reduce((n, w) => n + (wide(w.w) ? 0.5 : 1), 0) / au.voiceSeconds; // short Japanese and Chinese words count half
      res.measured.wordsPerSecond = +wps.toFixed(2);
      if (wps > T.maxWordsPerSecond) issues.push({ severity: 'warn', text: `Captions run at ${wps.toFixed(1)} words per second, which is hard to read.` });
    }
    scenes.push(res);
  }
  const fails = scenes.filter((s) => s.issues.some((x) => x.severity === 'fail'));
  const warns = scenes.filter((s) => s.issues.length && !s.issues.some((x) => x.severity === 'fail'));
  const some = (re, severity) => scenes.some((s) => s.issues.some((x) => re.test(x.text) && (!severity || x.severity === severity)));
  checks.push(check('scene-faces', 'Faces present and sharp where expected', some(/face|soft|visible/i, 'fail') ? 'fail' : some(/soft|faces|visible/i) ? 'warn' : 'pass', `${scenes.length} scenes inspected`));
  const moving = scenes.filter((s) => s.measured.movement !== null);
  checks.push(check('movement', 'AI video really moves (beyond a pan or zoom)', moving.length ? (moving.some((s) => s.measured.movement < T.minMovement) ? 'warn' : 'pass') : 'n/a', moving.length ? moving.map((s) => `scene ${s.index}: ${s.measured.movement}`).join(', ') : 'no AI video scene'));
  const talking = plan.scenes.filter((s) => s.lipSync && clips.some((c) => c.sceneId === s.id));
  const synced = scenes.filter((s) => s.measured.lips);
  checks.push(check('lip-sync', 'Lips follow the voice', !talking.length ? 'n/a' : some(/^The lips/) ? 'warn' : synced.length ? 'pass' : 'n/a',
    !talking.length ? 'no scene with lip-sync' : synced.length ? synced.map((s) => `scene ${s.index}: match ${s.measured.lips.match}, ${s.measured.lips.shift} s apart`).join(', ') : 'could not be measured'));
  const ids = scenes.filter((s) => s.measured.identity !== null);
  checks.push(check('identity', 'Characters keep the same face across scenes', ids.length ? (ids.some((s) => s.measured.identity < T.identityFail) ? 'fail' : ids.some((s) => s.measured.identity < T.identityWarn) ? 'warn' : 'pass') : 'n/a',
    ids.length ? ids.map((s) => `scene ${s.index}: ${s.measured.identity}`).join(', ') : 'no character with a reference picture on screen'));
  const heard = plan.scenes.filter((s) => s.audio?.aligned && s.audio.alignCoverage != null);
  checks.push(check('voice-clarity', 'Generated voice is intelligible (heard back by speech recognition)', !heard.length ? 'n/a' : some(/recognised/) ? 'warn' : 'pass', heard.length ? heard.map((s) => `scene ${s.index}: ${pct(s.audio.alignCoverage, 1)}%`).join(', ') : 'no speech that can be checked'));
  const timed = scenes.filter((s) => s.measured.wordsPerSecond != null);
  checks.push(check('caption-speed', 'Captions are readable', !timed.length || !tl?.settings.captions ? 'n/a' : some(/words per second/) ? 'warn' : 'pass', timed.length ? `at most ${Math.max(...timed.map((s) => s.measured.wordsPerSecond)).toFixed(1)} words per second` : 'no captions'));

  const score = checks.filter((c) => c.status !== 'n/a');
  const points = score.reduce((a, c) => a + (c.status === 'pass' ? 1 : c.status === 'warn' ? 0.5 : 0), 0);
  const failed = checks.filter((c) => c.status === 'fail');
  const warned = checks.filter((c) => c.status === 'warn');
  const verdict = failed.length ? 'needs-fixes' : warned.length ? 'passed-with-notes' : 'passed';
  prog(100, 'Done');
  return {
    at: Date.now(), file: store.relPath(project.id, renderPath), verdict, score: Math.round((points / Math.max(1, score.length)) * 100), checks, scenes,
    regenerate: fails.map((s) => s.sceneId).concat(scenes.filter((s) => s.regenerate && !fails.includes(s)).map((s) => s.sceneId)).filter((v, i, arr) => arr.indexOf(v) === i),
    warnings: warns.map((s) => s.sceneId),
    summary: failed.length ? `${failed.length} check(s) failed: ${failed.map((c) => c.name).join('; ')}.` : warned.length ? `Passed with ${warned.length} note(s): ${warned.map((c) => c.name).join('; ')}.` : 'All automated checks passed.',
    disclaimer: 'Automated checks measure technical quality only. They cannot judge story, acting, humour or taste: watch the video before publishing.',
  };
}
