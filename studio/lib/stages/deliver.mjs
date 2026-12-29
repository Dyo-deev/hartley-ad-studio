/** Editing and delivery: timeline, subtitles, render and the automatic quality check. */
import { rmSync } from 'node:fs';
import { CAPTION_FONTS, buildSrt, fontsNeeded } from '../captions.mjs';
import { runFfmpeg } from '../ffmpeg.mjs';
import { MODEL_SETS, NEED } from '../needs.mjs';
import { PRESETS, renderTimeline } from '../render.mjs';
import { runQc } from '../qc.mjs';
import { buildTimeline, captionLines, sanitizeTimeline } from '../timeline.mjs';

const fail = (message, status = 409) => Object.assign(new Error(message), { status });

export const deliverStage = {
  assemble(pid) {
    const p = this.store.get(pid);
    if (!p.plan) throw fail('Write the script first.');
    const missing = p.plan.scenes.filter((s) => !s.motion?.path && !(s.visualKind === 'camera-move' && s.image?.path)).map((s) => s.index);
    if (missing.length) throw fail(`${missing.length === 1 ? 'Scene' : 'Scenes'} ${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} no picture or clip yet.`);
    const tl = buildTimeline(p);
    this._update(pid, (x) => { x.timeline = tl; x.status = x.status === 'rendered' ? 'rendered' : 'assembled'; }, { event: 'assembled', detail: `${tl.duration.toFixed(1)} s` });
    return tl;
  },

  setTimeline(pid, input) {
    const p = this.store.get(pid);
    if (!p.timeline) throw fail('Build the timeline first.');
    const tl = sanitizeTimeline(input, p.timeline, p);
    this._update(pid, (x) => { x.timeline = tl; }, 'timeline-edited');
    return tl;
  },

  subtitles(pid) {
    const p = this.store.get(pid);
    if (!p.timeline) throw fail('Build the timeline first.');
    return buildSrt(captionLines(p.timeline));
  },

  async render(pid, { preset = 'tiktok', ctl } = {}) {
    if (!PRESETS[preset]) throw fail('Unknown export format.', 400);
    if (!this.runtime.ffmpeg) throw fail('FFmpeg is not available.');
    const p = this.store.get(pid);
    if (!p.timeline || p.timeline.outdated) this.assemble(pid);
    const tl = this.store.get(pid).timeline;
    this.requireModels([...new Set(fontsNeeded(tl.settings.captions ? captionLines(tl) : [], tl.tracks.text || [], p.brief.language).map((k) => CAPTION_FONTS[k].model))]);
    return this._submit(pid, {
      kind: 'render', label: `Export: ${PRESETS[preset].label}`, owner: 'ffmpeg', needMB: NEED.render, heavy: true,
      run: async (ctx) => {
        const cur = this.store.get(pid);
        const id = `r${Math.max(0, ...(cur.renders || []).map((r) => Number(r.id.slice(1)) || 0)) + 1}`;
        const rel = `assets/renders/${id}-${preset}.mp4`;
        const tmp = this.store.assetPath(pid, `assets/tmp/${id}`);
        const res = await renderTimeline(cur, { store: this.store, presetName: preset, outPath: this.store.assetPath(pid, rel), signal: ctx.signal, onProgress: ctx.progress, tmpDir: tmp });
        rmSync(tmp, { recursive: true, force: true });
        const poster = rel.replace(/\.mp4$/, '.jpg');
        await runFfmpeg(['-ss', Math.min(1.2, res.duration / 3).toFixed(2), '-i', this.store.assetPath(pid, rel), '-frames:v', '1', '-update', '1', '-vf', 'scale=540:-2', '-q:v', '3', this.store.assetPath(pid, poster)], { signal: ctx.signal });
        const kinds = cur.plan.scenes.map((s) => s.motion?.kind || 'camera-move');
        const entry = { id, path: rel, poster, preset, duration: res.duration, info: res.info, createdAt: Date.now(), qc: null, made: { aiVideo: kinds.filter((k) => k === 'ai-video' || k === 'photo-video').length, stills: kinds.filter((k) => k === 'camera-move').length, own: kinds.filter((k) => k === 'upload').length } };
        this._update(pid, (x) => { x.renders.unshift(entry); x.status = 'rendered'; }, { event: 'rendered', detail: `${id}, ${res.duration.toFixed(1)}s` });
        return entry;
      },
    }, ctl);
  },

  deleteRender(pid, id) {
    const r = this.store.get(pid).renders.find((x) => x.id === id);
    if (!r) throw fail('That export does not exist.', 404);
    for (const f of [r.path, r.poster]) if (f) rmSync(this.store.assetPath(pid, f), { force: true });
    this._update(pid, (x) => { x.renders = x.renders.filter((k) => k.id !== id); if (!x.renders.length) x.status = 'assembled'; }, { event: 'render-deleted', detail: id });
    return this.store.get(pid);
  },

  async qc(pid, renderId, { ctl } = {}) {
    this.requireModels([MODEL_SETS.face[1]]);
    const p = this.store.get(pid);
    const r = renderId ? p.renders.find((x) => x.id === renderId) : p.renders[0];
    if (!r) throw fail('Export the video first.');
    return this._submit(pid, {
      kind: 'qc', label: `Quality check of ${r.id}`, owner: 'aux', needMB: NEED.faces, heavy: true,
      run: async (ctx) => {
        const report = await runQc(this.store.get(pid), { store: this.store, py: this.aux, renderPath: this.store.assetPath(pid, r.path), tmpDir: this.store.assetPath(pid, `assets/tmp/qc-${r.id}`), signal: ctx.signal, onProgress: ctx.progress });
        report.renderId = r.id;
        this._update(pid, (x) => { x.qc = report; const rr = x.renders.find((k) => k.id === r.id); if (rr) rr.qc = { verdict: report.verdict, score: report.score }; }, { event: 'qc', detail: `${report.verdict} ${report.score}%` });
        return report;
      },
    }, ctl);
  },
};
