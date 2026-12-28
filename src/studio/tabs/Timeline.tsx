import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useStudio } from '../core';
import { Button, Card, Chip, Empty, Field, Notice, Seg, Switch, fmtTime, title } from '../ui';
import type { AudioClip, CaptionClip, Project, Timeline, VideoClip } from '../types';
import { isProducing, type TabProps } from './common';
import { PEAKS_PER_SEC, cloneTl, relayout, usePeaks } from './timeline-lib';
import { PreviewPlayer, usePreview } from './Preview';

type Sel = { kind: 'video' | 'voice' | 'sfx' | 'music' | 'captions'; id: string } | null;
const LABEL_W = 76;
const LANES = [['video', 'Video'], ['voice', 'Voice'], ['sfx', 'Effects'], ['music', 'Music'], ['captions', 'Captions']] as const;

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

function Inspector({ tl, sel, project, patch, move }: { tl: Timeline; sel: NonNullable<Sel>; project: Project; patch: (fn: (t: Timeline) => void) => void; move: (id: string, d: -1 | 1) => void }) {
  const { options } = useStudio();
  const sceneNo = (sid?: string) => project.plan?.scenes.find((s) => s.id === sid)?.index ?? '';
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
        <h4>Scene {sceneNo(c.sceneId)} clip</h4>
        <div className="form-grid tight">
          <Field label={`Length: ${c.duration.toFixed(1)} s`}><input type="range" min={0.5} max={15} step={0.1} value={c.duration} onChange={(e) => upd({ duration: Number(e.target.value) })} /></Field>
          <Field label={`Trim start: ${c.trimIn.toFixed(1)} s`}><input type="range" min={0} max={Math.max(0, (srcLen ?? 10) - 0.5)} step={0.1} value={c.trimIn} onChange={(e) => upd({ trimIn: Number(e.target.value) })} /></Field>
          <Field label={`Speed: ${c.speed.toFixed(2)}×`} hint={c.speed < 1 ? 'Slow motion' : c.speed > 1 ? 'Faster' : undefined}><input type="range" min={0.25} max={2} step={0.05} value={c.speed} onChange={(e) => upd({ speed: Number(e.target.value) })} /></Field>
          <Field label="Colour grade"><select value={c.grade ?? ''} onChange={(e) => upd({ grade: e.target.value || null })}><option value="">Project grade ({tl.settings.grade})</option>{[...(options?.grades || []), 'none'].map((g) => <option key={g} value={g}>{title(g)}</option>)}</select></Field>
          <Field label="Transition into this clip" hint={idx === 0 ? 'The first clip has no transition.' : undefined}>
            <select disabled={idx === 0} value={c.transitionIn?.type ?? 'none'} onChange={(e) => upd({ transitionIn: e.target.value === 'none' ? null : { type: e.target.value, duration: c.transitionIn?.duration ?? 0.3 } })}>{options?.transitions.map((t) => <option key={t} value={t}>{title(t)}</option>)}</select>
          </Field>
          <Field label={`Transition length: ${(c.transitionIn?.duration ?? 0).toFixed(2)} s`}><input type="range" min={0.1} max={1.5} step={0.05} disabled={idx === 0 || !c.transitionIn} value={c.transitionIn?.duration ?? 0.3} onChange={(e) => upd({ transitionIn: { type: c.transitionIn?.type ?? 'fade', duration: Number(e.target.value) } })} /></Field>
        </div>
        {over && <p className="issue warn">This is longer than the camera clip ({srcLen?.toFixed(1)} s): the last frame is held.</p>}
        <div className="row wrap tight"><Button small icon="chevron" onClick={() => move(c.id, -1)} disabled={idx === 0} className="flip">Move earlier</Button><Button small icon="chevron" onClick={() => move(c.id, 1)} disabled={idx === tl.tracks.video.length - 1}>Move later</Button></div>
        <p className="muted small">Voice, effects and captions stay locked to their scene when you trim, speed up or reorder.</p>
      </div>
    );
  }
  if (sel.kind === 'captions') {
    const c = tl.tracks.captions.find((x) => x.id === sel.id);
    if (!c) return null;
    const upd = (fn: (cc: CaptionClip) => void) => patch((t) => fn(t.tracks.captions.find((x) => x.id === sel.id)!));
    return (
      <div className="insp"><h4>Scene {sceneNo(c.sceneId)} captions</h4>
        <Switch checked={c.enabled} onChange={(v) => upd((cc) => { cc.enabled = v; })} label="Show these captions" />
        <p className="muted small">Edit the spelling of a word. Timing comes from the voice and cannot be changed here.</p>
        <div className="words">{c.words.map((w, i) => <input key={i} value={w.w} aria-label={`Caption word ${i + 1}`} style={{ width: `${Math.max(3, w.w.length + 1)}ch` }} onChange={(e) => upd((cc) => { cc.words[i].w = e.target.value; })} />)}</div>
      </div>
    );
  }
  const list = (tl.tracks[sel.kind] as AudioClip[]);
  const c = list.find((x) => x.id === sel.id);
  if (!c) return null;
  const upd = (p: Partial<AudioClip>) => patch((t) => { Object.assign((t.tracks[sel.kind] as AudioClip[]).find((x) => x.id === sel.id)!, p); });
  return (
    <div className="insp"><h4>{sel.kind === 'voice' ? `Scene ${sceneNo(c.sceneId)} voice` : sel.kind === 'sfx' ? `${title(c.name || 'Effect')} (scene ${sceneNo(c.sceneId)})` : 'Music bed'}</h4>
      <div className="form-grid tight">
        <Field label={`Level: ${Math.round((c.volume ?? 1) * 100)}%`}><input type="range" min={0} max={2} step={0.05} value={c.volume ?? 1} onChange={(e) => upd({ volume: Number(e.target.value) })} /></Field>
        {sel.kind !== 'music' && <Field label={`Starts ${(c.offset ?? 0).toFixed(2)} s into the scene`}><input type="range" min={0} max={12} step={0.05} value={c.offset ?? 0} onChange={(e) => upd({ offset: Number(e.target.value) })} /></Field>}
        <Field label="Mute"><Switch checked={!!c.muted} onChange={(v) => upd({ muted: v })} label="Muted" /></Field>
      </div>
    </div>
  );
}

function Editor({ project, reload }: TabProps & { project: Project }) {
  const { options } = useStudio();
  const { busy, run } = useAction();
  const server = project.timeline!;
  const [draft, setDraft] = useState<Timeline>(() => relayout(cloneTl(server)));
  const [dirty, setDirty] = useState(false);
  const [base, setBase] = useState(server);
  const [sel, setSel] = useState<Sel>(null);
  const [pps, setPps] = useState(56);
  const [mode, setMode] = useState<'timeline' | 'render'>('timeline');
  const playheadRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lock = isProducing(project) ? 'The Director is producing this video right now.' : null;

  useEffect(() => { if (server !== base) { setBase(server); if (!dirty) setDraft(relayout(cloneTl(server))); } }, [server, base, dirty]);

  const onFrame = (t: number) => { if (playheadRef.current) playheadRef.current.style.transform = `translateX(${t * pps}px)`; };
  const { videoRef, stillRef, api: pv } = usePreview(project.id, draft, onFrame);
  useEffect(() => { onFrame(pv.time); }, [pps]); // eslint-disable-line react-hooks/exhaustive-deps

  const patchTl = (fn: (t: Timeline) => void) => { setDraft((d) => { const n = cloneTl(d); fn(n); return relayout(n); }); setDirty(true); };
  const move = (id: string, dir: -1 | 1) => patchTl((t) => { const v = t.tracks.video; const i = v.findIndex((c) => c.id === id); const j = i + dir; if (j < 0 || j >= v.length) return; [v[i], v[j]] = [v[j], v[i]]; v.forEach((c) => { c.userEdited = true; }); });
  const save = () => run('save', async () => { const r = await api.put<Timeline>(`/api/projects/${project.id}/timeline`, draft); setDraft(relayout(cloneTl(r))); setBase(r); setDirty(false); await reload(); }, 'Timeline saved. Render to see it.');
  const revert = () => { setDraft(relayout(cloneTl(server))); setDirty(false); };
  const reassemble = () => run('asm', async () => { await api.post(`/api/projects/${project.id}/assemble`, {}); setDirty(false); await reload(); }, 'Reassembled from the scenes');

  const total = Math.max(1, draft.duration);
  const width = total * pps;
  const sceneImg = (sid: string) => { const s = project.plan?.scenes.find((x) => x.id === sid); return s?.image ? mediaUrl(project.id, s.image.path) : ''; };
  const sceneNo = (sid: string) => project.plan?.scenes.find((x) => x.id === sid)?.index ?? '';
  const ticks = useMemo(() => { const step = pps < 30 ? 5 : pps < 70 ? 2 : 1; return Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step); }, [total, pps]);

  const seekFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget; const r = el.getBoundingClientRect();
    const go = (x: number) => pv.seek(Math.max(0, Math.min(total, (x - r.left) / pps)));
    go(e.clientX);
    const mv = (ev: PointerEvent) => go(ev.clientX);
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  const latest = project.renders[0];
  const S = draft.settings;
  const setS = (p: Partial<typeof S>) => patchTl((t) => { Object.assign(t.settings, p); });
  const pick = (kind: NonNullable<Sel>['kind'], id: string) => (e: React.MouseEvent | React.KeyboardEvent) => { e.stopPropagation(); setSel({ kind, id }); };
  const keyPick = (kind: NonNullable<Sel>['kind'], id: string) => (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel({ kind, id }); } };
  const clipStyle = (start: number, dur: number): CSSProperties => ({ left: start * pps, width: Math.max(4, dur * pps) });

  return (
    <div className="tl">
      <div className="tl-top">
        <div className="tl-preview">
          <Seg label="Preview source" value={mode} onChange={(m) => { if (m === 'render') pv.pause(); setMode(m); }} options={[{ id: 'timeline', label: 'Timeline (approximate)' }, { id: 'render', label: 'Latest render', disabled: !latest, reason: latest ? undefined : 'Render the video first.' }]} />
          <div style={mode === 'timeline' ? undefined : { display: 'none' }}><PreviewPlayer videoRef={videoRef} stillRef={stillRef} api={pv} duration={total} /></div>
          {mode === 'render' && latest && <video className="render-video" src={mediaUrl(project.id, latest.path)} controls playsInline />}
          <p className="muted small">{mode === 'timeline' ? 'Approximate preview: no transitions, colour grade, captions or music ducking. Render for the exact result.' : `Render ${latest?.id}: the exact encoded file.`}</p>
        </div>
        <div className="tl-side">
          <div className="row wrap tight">
            <Button variant="primary" small icon="save" disabled={!dirty} busy={busy === 'save'} reason={lock} onClick={() => void save()}>Save timeline</Button>
            <Button small disabled={!dirty} onClick={revert}>Revert edits</Button>
            <Button small icon="refresh" busy={busy === 'asm'} reason={lock} onClick={() => void reassemble()}>Reassemble from scenes</Button>
            {dirty && <Chip tone="warn">Unsaved edits</Chip>}
          </div>
          <div className="card inner">
            {sel ? <Inspector tl={draft} sel={sel} project={project} patch={patchTl} move={move} /> : <p className="muted">Select a clip in the timeline to edit it: trim, speed, transitions, grade, levels or caption words.</p>}
          </div>
          <details className="card inner" open>
            <summary>Project-wide look</summary>
            <div className="form-grid tight">
              <Field label="Colour grade"><select value={S.grade} onChange={(e) => setS({ grade: e.target.value })}>{[...(options?.grades || []), 'none'].map((g) => <option key={g} value={g}>{title(g)}</option>)}</select></Field>
              <Field label={`Film grain: ${S.grain}`}><input type="range" min={0} max={30} step={1} value={S.grain} onChange={(e) => setS({ grain: Number(e.target.value) })} /></Field>
              <Field label="Captions"><Switch checked={S.captions} onChange={(v) => setS({ captions: v })} label="Burn in captions" /></Field>
              {S.captions && <Field label="Caption style"><select value={S.captionStyle} onChange={(e) => setS({ captionStyle: e.target.value })}>{Object.keys(options?.captionStyles || {}).map((k) => <option key={k}>{k}</option>)}</select></Field>}
              {S.captions && <Field label="Accent colour"><input type="color" value={S.captionAccent} onChange={(e) => setS({ captionAccent: e.target.value })} aria-label="Caption accent colour" /></Field>}
            </div>
            <p className="muted small">Levels and loudness are in the Audio tab.</p>
          </details>
        </div>
      </div>

      <div className="row between wrap tight tl-tools">
        <strong>Timeline · {fmtTime(total)}</strong>
        <Field label={`Zoom`}><input type="range" min={20} max={160} value={pps} onChange={(e) => setPps(Number(e.target.value))} aria-label="Timeline zoom" /></Field>
      </div>
      <div className="tl-scroll" ref={scrollRef} onClick={() => setSel(null)}>
        <div className="tl-inner" style={{ width: LABEL_W + width + 24 }}>
          <div className="tl-ruler" style={{ paddingLeft: LABEL_W }}>
            <div className="tl-ruler-track" style={{ width }} onPointerDown={seekFromPointer} role="slider" aria-label="Playhead position" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(pv.time)} tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'ArrowRight') pv.seek(pv.time + 0.5); if (e.key === 'ArrowLeft') pv.seek(pv.time - 0.5); }}>
              {ticks.map((t) => <span key={t} className="tick" style={{ left: t * pps }}>{t}s</span>)}
            </div>
          </div>
          {LANES.map(([kind, label]) => (
            <div key={kind} className={`tl-lane k-${kind}`}>
              <div className="tl-label">{label}</div>
              <div className="tl-track" style={{ width }}>
                {kind === 'video' && draft.tracks.video.map((c) => (
                  <div key={c.id} role="button" tabIndex={0} aria-label={`Scene ${sceneNo(c.sceneId)} video clip`} className={`clip-blk k-video ${sel?.id === c.id ? 'sel' : ''}`} style={{ ...clipStyle(c.start, c.duration), backgroundImage: sceneImg(c.sceneId) ? `url(${sceneImg(c.sceneId)})` : undefined }} onClick={pick('video', c.id)} onKeyDown={keyPick('video', c.id)}>
                    <span className="lbl">S{sceneNo(c.sceneId)}{c.speed !== 1 ? ` · ${c.speed}×` : ''}</span>
                    {c.effectiveTransition ? <span className="trans" style={{ width: c.effectiveTransition * pps }} title={`${c.transitionIn?.type} ${c.effectiveTransition.toFixed(2)} s`} /> : null}
                  </div>
                ))}
                {kind === 'voice' && draft.tracks.voice.map((c) => (
                  <div key={c.id} role="button" tabIndex={0} aria-label={`Scene ${sceneNo(c.sceneId || '')} voice`} className={`clip-blk k-voice ${c.muted ? 'muted' : ''} ${sel?.id === c.id ? 'sel' : ''}`} style={clipStyle(c.start, c.duration)} onClick={pick('voice', c.id)} onKeyDown={keyPick('voice', c.id)}>
                    <Wave url={mediaUrl(project.id, c.src)} widthPx={c.duration * pps} trimIn={c.trimIn} dur={c.duration} tone="#7fd1c4" /><span className="lbl">Voice {sceneNo(c.sceneId || '')}</span>
                  </div>
                ))}
                {kind === 'sfx' && draft.tracks.sfx.map((c) => (
                  <div key={c.id} role="button" tabIndex={0} aria-label={`${c.name} effect`} className={`clip-blk k-sfx ${c.muted ? 'muted' : ''} ${sel?.id === c.id ? 'sel' : ''}`} style={clipStyle(c.start, c.duration)} onClick={pick('sfx', c.id)} onKeyDown={keyPick('sfx', c.id)}>
                    <Wave url={mediaUrl(project.id, c.src)} widthPx={c.duration * pps} trimIn={c.trimIn} dur={c.duration} tone="#d6b36a" /><span className="lbl">{title(c.name || 'fx')}</span>
                  </div>
                ))}
                {kind === 'music' && draft.tracks.music.map((c) => (
                  <div key={c.id} role="button" tabIndex={0} aria-label="Music bed" className={`clip-blk k-music ${c.muted || !S.music ? 'muted' : ''} ${sel?.id === c.id ? 'sel' : ''}`} style={clipStyle(0, total)} onClick={pick('music', c.id)} onKeyDown={keyPick('music', c.id)}>
                    <Wave url={mediaUrl(project.id, c.src)} widthPx={total * pps} trimIn={c.trimIn} dur={total} tone="#8aa4d6" /><span className="lbl">Music</span>
                  </div>
                ))}
                {kind === 'captions' && draft.tracks.captions.map((c) => {
                  const a = c.words[0]?.start ?? 0; const b = c.words[c.words.length - 1]?.end ?? 0;
                  return (
                    <div key={c.id} role="button" tabIndex={0} aria-label={`Scene ${sceneNo(c.sceneId)} captions`} className={`clip-blk k-caption ${!c.enabled || !S.captions ? 'muted' : ''} ${sel?.id === c.id ? 'sel' : ''}`} style={clipStyle(c.start + a, b - a)} onClick={pick('captions', c.id)} onKeyDown={keyPick('captions', c.id)}>
                      <span className="lbl">{c.words.map((w) => w.w).join(' ')}</span>
                    </div>
                  );
                })}
                {!draft.tracks[kind].length && <span className="lane-empty">{kind === 'video' ? 'No clips' : 'Nothing on this track'}</span>}
              </div>
            </div>
          ))}
          <div className="tl-playhead-wrap" style={{ left: LABEL_W, width }}><div className="tl-playhead" ref={playheadRef} /></div>
        </div>
      </div>
    </div>
  );
}

export default function TimelineTab(props: TabProps) {
  const { project, reload } = props;
  const { busy, run } = useAction();
  const missing = project.plan!.scenes.filter((s) => !s.image && !s.motion).map((s) => s.index);
  if (!project.timeline) {
    return (
      <Empty title="The timeline has not been assembled yet" action={<Button variant="primary" icon="film" busy={busy === 'asm'} reason={firstReason(missing.length ? `Scenes ${missing.join(', ')} have no picture yet.` : null)} onClick={() => void run('asm', async () => { await api.post(`/api/projects/${project.id}/assemble`, {}); await reload(); }, 'Timeline assembled')}>Assemble from scenes</Button>}>
        The timeline is built from the scenes once they have pictures. Then you can trim, reorder, change speed and transitions, grade, adjust levels and edit captions.
      </Empty>
    );
  }
  return (
    <div className="stack gap">
      <Notice tone="info">Real multi-track timeline: edits are saved to the project and used by the renderer. Click a clip to edit it; drag the ruler to move the playhead.</Notice>
      <Editor {...props} project={project} />
    </div>
  );
}
