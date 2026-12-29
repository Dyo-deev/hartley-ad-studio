/** Multi-track editor: trim, speed, transitions, colour, levels, captions and text. */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useStudio } from '../core';
import { Button, Chip, Empty, Field, Notice, Seg, Switch, fmtTime, title } from '../ui';
import type { AudioClip, Project, Timeline, VideoClip } from '../types';
import { PRODUCING_REASON, isProducing, lipsMatched, listed, withoutPicture, type TabProps } from './common';
import { CaptionEditor, CaptionStyle, TextEditor, captionText, newText } from './caption-parts';
import { PEAKS_PER_SEC, usePeaks } from './timeline-lib';
import { PreviewPlayer, usePreview } from './Preview';
import { useTimelineDraft } from './use-timeline';

type Lane = 'video' | 'voice' | 'sfx' | 'music' | 'captions' | 'text';
type Sel = { kind: Lane; id: string } | null;
const LABEL_W = 76;
const LANES: [Lane, string][] = [['video', 'Video'], ['text', 'Text'], ['captions', 'Captions'], ['voice', 'Voice'], ['sfx', 'Effects'], ['music', 'Music']];

function Wave({ url, widthPx, trimIn, dur, tone }: { url: string; widthPx: number; trimIn: number; dur: number; tone: string }) {
  const peaks = usePeaks(url);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv || !peaks) return;
    const W = cv.width; const H = cv.height; const g = cv.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, W, H);
    g.fillStyle = tone;
    for (let x = 0; x < W; x++) {
      const i = Math.floor((trimIn + (x / W) * dur) * PEAKS_PER_SEC);
      const p = peaks[i] ?? 0;
      const h = Math.max(1, Math.min(1, p) * (H - 4));
      g.fillRect(x, (H - h) / 2, 1, h);
    }
  }, [peaks, trimIn, dur, tone, widthPx]);
  return <canvas ref={ref} width={Math.max(2, Math.min(2400, Math.round(widthPx)))} height={34} className="wave" aria-hidden="true" />;
}

function Inspector({ tl, sel, project, patch, move, clear }: { tl: Timeline; sel: NonNullable<Sel>; project: Project; patch: (fn: (t: Timeline) => void) => void; move: (id: string, d: -1 | 1) => void; clear: () => void }) {
  const { options } = useStudio();
  const sceneNo = (sid?: string | null) => project.plan?.scenes.find((s) => s.id === sid)?.index ?? '';
  if (sel.kind === 'video') {
    const c = tl.tracks.video.find((x) => x.id === sel.id);
    if (!c) return null;
    const scene = project.plan?.scenes.find((s) => s.id === c.sceneId);
    const idx = tl.tracks.video.findIndex((x) => x.id === c.id);
    const upd = (p: Partial<VideoClip>) => patch((t) => { Object.assign(t.tracks.video.find((x) => x.id === sel.id)!, p, { userEdited: true }); });
    const srcLen = scene?.motion?.seconds;
    const over = srcLen != null && c.trimIn + c.duration * c.speed > srcLen + 0.05;
    return (
      <div className="insp">
        <h4>Scene {sceneNo(c.sceneId)}</h4>
        <div className="form-grid tight">
          <Field label={`Length: ${c.duration.toFixed(1)} s`}><input type="range" min={0.5} max={15} step={0.1} value={c.duration} onChange={(e) => upd({ duration: Number(e.target.value) })} /></Field>
          <Field label={`Skip at the start: ${c.trimIn.toFixed(1)} s`}><input type="range" min={0} max={Math.max(0, (srcLen ?? 10) - 0.5)} step={0.1} value={c.trimIn} onChange={(e) => upd({ trimIn: Number(e.target.value) })} /></Field>
          <Field label={`Speed: ${c.speed.toFixed(2)}`}><input type="range" min={0.25} max={2} step={0.05} value={c.speed} onChange={(e) => upd({ speed: Number(e.target.value) })} /></Field>
          <Field label="Colours"><select value={c.grade ?? ''} onChange={(e) => upd({ grade: e.target.value || null })}><option value="">As the whole video ({tl.settings.grade})</option>{[...(options?.grades || []), 'none'].map((g) => <option key={g} value={g}>{title(g)}</option>)}</select></Field>
          <Field label="Transition from the scene before"><select disabled={idx === 0} value={c.transitionIn?.type ?? 'none'} onChange={(e) => upd({ transitionIn: e.target.value === 'none' ? null : { type: e.target.value, duration: c.transitionIn?.duration ?? 0.3 } })}>{options?.transitions.map((t) => <option key={t} value={t}>{t === 'none' ? 'Hard cut' : title(t)}</option>)}</select></Field>
          <Field label={`Transition length: ${(c.transitionIn?.duration ?? 0).toFixed(2)} s`}><input type="range" min={0.1} max={1.5} step={0.05} disabled={idx === 0 || !c.transitionIn} value={c.transitionIn?.duration ?? 0.3} onChange={(e) => upd({ transitionIn: { type: c.transitionIn?.type ?? 'fade', duration: Number(e.target.value) } })} /></Field>
        </div>
        {lipsMatched(scene) && (c.speed !== 1 || c.trimIn > 0.1) && <p className="issue warn">The lips in this scene follow the voice. With another speed or a skipped start they no longer fit.</p>}
        {over && <p className="issue warn">Longer than the clip ({srcLen?.toFixed(1)} s): its last frame is held.</p>}
        <div className="row wrap tight"><Button small icon="chevron" className="flip" onClick={() => move(c.id, -1)} disabled={idx === 0}>Earlier</Button><Button small icon="chevron" onClick={() => move(c.id, 1)} disabled={idx === tl.tracks.video.length - 1}>Later</Button></div>
        <p className="muted small">Voice, effects and captions move along with their scene.</p>
      </div>
    );
  }
  if (sel.kind === 'captions') {
    const c = tl.tracks.captions.find((x) => x.id === sel.id);
    return c ? <CaptionEditor clip={c} label={`Captions of scene ${sceneNo(c.sceneId)}`} onChange={(p) => patch((t) => { Object.assign(t.tracks.captions.find((x) => x.id === sel.id)!, p); })} /> : null;
  }
  if (sel.kind === 'text') {
    const c = tl.tracks.text.find((x) => x.id === sel.id);
    return c ? <TextEditor clip={c} project={project} tl={tl} onChange={(p) => patch((t) => { Object.assign(t.tracks.text.find((x) => x.id === sel.id)!, p); })} onRemove={() => { clear(); patch((t) => { t.tracks.text = t.tracks.text.filter((x) => x.id !== sel.id); }); }} /> : null;
  }
  const kind = sel.kind;
  const c = tl.tracks[kind].find((x) => x.id === sel.id);
  if (!c) return null;
  const upd = (p: Partial<AudioClip>) => patch((t) => { Object.assign(t.tracks[kind].find((x) => x.id === sel.id)!, p); });
  const voiceScene = project.plan?.scenes.find((x) => x.id === c.sceneId);
  return (
    <div className="insp"><h4>{kind === 'voice' ? `Voice of scene ${sceneNo(c.sceneId)}` : kind === 'sfx' ? `${title(c.name || 'Effect')}, scene ${sceneNo(c.sceneId)}` : 'Music'}</h4>
      <div className="form-grid tight">
        <Field label={`Level: ${Math.round((c.volume ?? 1) * 100)}%`}><input type="range" min={0} max={2} step={0.05} value={c.volume ?? 1} onChange={(e) => upd({ volume: Number(e.target.value) })} /></Field>
        {kind !== 'music' && <Field label={`Starts ${(c.offset ?? 0).toFixed(2)} s into the scene`}><input type="range" min={0} max={12} step={0.05} value={c.offset ?? 0} onChange={(e) => upd({ offset: Number(e.target.value) })} /></Field>}
        <Field label="Sound"><Switch checked={!c.muted} onChange={(v) => upd({ muted: !v })} label="On" /></Field>
      </div>
      {kind === 'voice' && lipsMatched(voiceScene) && Math.abs((c.offset ?? 0) - (voiceScene?.audio?.lead ?? 0)) > 0.1 && <p className="issue warn">The lips in this scene follow the voice, which should start at {(voiceScene?.audio?.lead ?? 0).toFixed(2)} s.</p>}
    </div>
  );
}

function Editor({ project, reload }: TabProps) {
  const { options } = useStudio();
  const { draft, dirty, edit, save, revert, rebuild, busy } = useTimelineDraft(project, reload);
  const [sel, setSel] = useState<Sel>(null);
  const [pps, setPps] = useState(56);
  const [mode, setMode] = useState<'timeline' | 'render'>('timeline');
  const playheadRef = useRef<HTMLDivElement>(null);
  const lock = isProducing(project) ? PRODUCING_REASON : null;

  const onFrame = (t: number) => { if (playheadRef.current) playheadRef.current.style.transform = `translateX(${t * pps}px)`; };
  const { videoRef, stillRef, api: pv } = usePreview(project.id, draft, onFrame);
  useEffect(() => { onFrame(pv.time); }, [pps]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (id: string, dir: -1 | 1) => edit((t) => { const v = t.tracks.video; const i = v.findIndex((c) => c.id === id); const j = i + dir; if (j < 0 || j >= v.length) return; [v[i], v[j]] = [v[j], v[i]]; v.forEach((c) => { c.userEdited = true; }); });
  const addText = () => { const t = newText(Math.round(pv.time * 10) / 10); edit((d) => { d.tracks.text.push(t); }); setSel({ kind: 'text', id: t.id }); };
  const total = Math.max(1, draft.duration);
  const width = total * pps;
  const scene = (sid?: string | null) => project.plan?.scenes.find((x) => x.id === sid);
  const picture = (sid: string) => { const s = scene(sid); const p = s?.motion?.poster || s?.image?.path; return p ? mediaUrl(project.id, p) : ''; };
  const no = (sid?: string | null) => scene(sid)?.index ?? '';
  const ticks = useMemo(() => { const step = pps < 30 ? 5 : pps < 70 ? 2 : 1; return Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step); }, [total, pps]);

  const seekFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const go = (x: number) => pv.seek(Math.max(0, Math.min(total, (x - r.left) / pps)));
    go(e.clientX);
    const mv = (ev: PointerEvent) => go(ev.clientX);
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  const latest = project.renders[0];
  const S = draft.settings;
  const setS = (p: Partial<typeof S>) => edit((t) => { Object.assign(t.settings, p); });
  /** Shared behaviour of every block on the timeline. */
  const block = (kind: Lane, id: string, label: string, start: number, dur: number, off = false) => ({
    role: 'button', tabIndex: 0, 'aria-label': label, className: `clip-blk k-${kind === 'captions' ? 'caption' : kind} ${off ? 'muted' : ''} ${sel?.id === id ? 'sel' : ''}`,
    style: { left: start * pps, width: Math.max(4, dur * pps) } as CSSProperties,
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); setSel({ kind, id }); },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel({ kind, id }); } },
  });

  return (
    <div className="tl">
      {project.timeline?.outdated && <Notice tone="warn" title="The scenes changed" action={<Button small icon="refresh" busy={busy === 'build'} reason={lock} onClick={() => void rebuild()}>Update</Button>}>Update the timeline to include the changes. Your edits of the other scenes are kept.</Notice>}
      <div className="tl-top">
        <div className="tl-preview">
          <Seg label="Preview" value={mode} onChange={(m) => { if (m === 'render') pv.pause(); setMode(m); }} options={[{ id: 'timeline', label: 'Live preview' }, { id: 'render', label: 'Last export', disabled: !latest, reason: latest ? undefined : 'Nothing exported yet.' }]} />
          <div style={mode === 'timeline' ? undefined : { display: 'none' }}><PreviewPlayer videoRef={videoRef} stillRef={stillRef} api={pv} tl={draft} language={project.brief.language} /></div>
          {mode === 'render' && latest && <video className="render-video" src={mediaUrl(project.id, latest.path)} controls playsInline />}
          {mode === 'timeline' && <p className="muted small">Transitions, colours and the final sound mix are only in the export.</p>}
        </div>
        <div className="tl-side">
          <div className="row wrap tight">
            <Button variant="primary" small icon="save" disabled={!dirty} busy={busy === 'save'} reason={lock} onClick={() => void save()}>Save</Button>
            <Button small disabled={!dirty} onClick={revert}>Undo all</Button>
            <Button small icon="text" onClick={addText}>Add text</Button>
            {dirty && <Chip tone="warn">Not saved yet</Chip>}
          </div>
          <div className="card inner">{sel ? <Inspector tl={draft} sel={sel} project={project} patch={edit} move={move} clear={() => setSel(null)} /> : <p className="muted">Choose a block on the timeline to change it.</p>}</div>
          <details className="card inner"><summary>Whole video</summary>
            <div className="form-grid tight">
              <Field label="Colours"><select value={S.grade} onChange={(e) => setS({ grade: e.target.value })}>{[...(options?.grades || []), 'none'].map((g) => <option key={g} value={g}>{title(g)}</option>)}</select></Field>
              <Field label={`Film grain: ${S.grain}`}><input type="range" min={0} max={30} step={1} value={S.grain} onChange={(e) => setS({ grain: Number(e.target.value) })} /></Field>
            </div>
            <CaptionStyle s={S} set={setS} />
          </details>
        </div>
      </div>

      <div className="row between wrap tight tl-tools"><strong>{fmtTime(total)}</strong><label className="row tight zoom"><span className="muted small">Zoom</span><input type="range" min={16} max={160} value={pps} onChange={(e) => setPps(Number(e.target.value))} /></label></div>
      <div className="tl-scroll" onClick={() => setSel(null)}>
        <div className="tl-inner" style={{ width: LABEL_W + width + 24 }}>
          <div className="tl-ruler" style={{ paddingLeft: LABEL_W }}>
            <div className="tl-ruler-track" style={{ width }} onPointerDown={seekFromPointer} role="slider" aria-label="Position" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(pv.time)} tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'ArrowRight') pv.seek(pv.time + 0.5); if (e.key === 'ArrowLeft') pv.seek(pv.time - 0.5); }}>
              {ticks.map((t) => <span key={t} className="tick" style={{ left: t * pps }}>{t}s</span>)}
            </div>
          </div>
          {LANES.map(([kind, label]) => (
            <div key={kind} className={`tl-lane k-${kind}`}>
              <div className="tl-label">{label}</div>
              <div className="tl-track" style={{ width }}>
                {kind === 'video' && draft.tracks.video.map((c) => {
                  const b = block('video', c.id, `Scene ${no(c.sceneId)}`, c.start, c.duration);
                  return <div key={c.id} {...b} style={{ ...b.style, backgroundImage: picture(c.sceneId) ? `url(${picture(c.sceneId)})` : undefined }}><span className="lbl">{no(c.sceneId)}{c.speed !== 1 ? ` at ${c.speed}x` : ''}</span>{c.effectiveTransition ? <span className="trans" style={{ width: c.effectiveTransition * pps }} title={title(c.transitionIn?.type || '')} /> : null}</div>;
                })}
                {(kind === 'voice' || kind === 'sfx') && draft.tracks[kind].map((c) => (
                  <div key={c.id} {...block(kind, c.id, kind === 'voice' ? `Voice of scene ${no(c.sceneId)}` : title(c.name || 'Effect'), c.start, c.duration, c.muted || (kind === 'sfx' && !S.sfx))}>
                    <Wave url={mediaUrl(project.id, c.src)} widthPx={c.duration * pps} trimIn={c.trimIn} dur={c.duration} tone={kind === 'voice' ? '#7fd1c4' : '#d6b36a'} /><span className="lbl">{kind === 'voice' ? `Voice ${no(c.sceneId)}` : title(c.name || '')}</span></div>
                ))}
                {kind === 'music' && draft.tracks.music.map((c) => (
                  <div key={c.id} {...block('music', c.id, 'Music', 0, total, c.muted || !S.music)}><Wave url={mediaUrl(project.id, c.src)} widthPx={total * pps} trimIn={c.trimIn} dur={total} tone="#8aa4d6" /><span className="lbl">Music</span></div>
                ))}
                {kind === 'captions' && draft.tracks.captions.map((c) => {
                  const a = c.words[0]?.start ?? 0; const z = c.words[c.words.length - 1]?.end ?? 0;
                  return <div key={c.id} {...block('captions', c.id, `Captions of scene ${no(c.sceneId)}`, c.start + a + (c.shift || 0), z - a, !c.enabled || !S.captions)}><span className="lbl">{captionText(c)}</span></div>;
                })}
                {kind === 'text' && draft.tracks.text.map((c) => <div key={c.id} {...block('text', c.id, `Text: ${c.text}`, c.start, Math.min(c.duration, total - c.start))}><span className="lbl">{c.text}</span></div>)}
                {!draft.tracks[kind].length && <span className="lane-empty">{kind === 'text' ? 'No text' : kind === 'captions' ? 'No captions' : 'Nothing here'}</span>}
              </div>
            </div>
          ))}
          <div className="tl-playhead-wrap" style={{ left: LABEL_W, width }}><div className="tl-playhead" ref={playheadRef} /></div>
        </div>
      </div>
    </div>
  );
}

/** Shown while there is no timeline: it can be built as soon as every scene has something to show. */
export function NoTimeline({ project, reload }: TabProps) {
  const { busy, run } = useAction();
  const missing = withoutPicture(project);
  return (
    <Empty title="The timeline is not built yet" action={<Button variant="primary" icon="film" busy={busy === 'asm'} reason={firstReason(isProducing(project) && PRODUCING_REASON, missing.length > 0 && `${listed(missing)} no clip yet.`)} onClick={() => void run('asm', async () => { await api.post(`/api/projects/${project.id}/assemble`, {}); await reload(); })}>Build the timeline</Button>}>
      {missing.length ? `${listed(missing)} no clip yet. When every scene has one, they are put in order here and you can trim, reorder and add transitions, text and captions.` : 'Every scene has a clip. Put them in order to edit them.'}
    </Empty>
  );
}

export default function TimelineTab(props: TabProps) {
  return props.project.timeline ? <Editor key={props.project.id} {...props} /> : <NoTimeline {...props} />;
}
