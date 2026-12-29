/** Scene editor: what each scene shows, how it moves, and every version made so far. */
import { useEffect, useState } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useGates, useStudio } from '../core';
import { AssetPicker, VISUAL_LABEL } from '../media';
import { Button, Chip, Field, Icon, Notice, Progress, Reason, Switch, approx, elapsed, fmtSecs, title } from '../ui';
import type { Asset, AssetKind, LipFace, Project, Scene, VisualKind } from '../types';
import { PRODUCING_REASON, isProducing, spokenText, useSceneJob, type TabProps } from './common';

const KINDS: { id: VisualKind; label: string }[] = [{ id: 'ai-video', label: 'AI video' }, { id: 'photo-video', label: 'Picture to video' }, { id: 'camera-move', label: 'Still' }, { id: 'upload', label: 'My clip' }];
const JOBS = ['scene-video', 'scene-motion', 'finish-clip', 'scene-image', 'scene-lips', 'rewrite'];
const FACES: { id: LipFace; label: string }[] = [{ id: 'largest', label: 'The largest face speaks' }, { id: 'left', label: 'The person on the left speaks' }, { id: 'right', label: 'The person on the right speaks' }, { id: 'both', label: 'Both speak, one after the other' }];
type Edit = Partial<Pick<Scene, 'visual' | 'action' | 'shot' | 'camera' | 'locationId' | 'characterIds' | 'lighting' | 'videoPrompt' | 'seconds' | 'sfx'>>;

function Media({ project, s }: { project: Project; s: Scene }) {
  const m = s.motion?.path && s.motion.kind === s.visualKind ? s.motion : null;
  const still = s.image?.path && (s.visualKind === 'camera-move' || s.visualKind === 'photo-video') ? s.image.path : null;
  const own = s.visualKind === 'upload' && s.upload ? s.upload : null;
  return (
    <div className="scene-media">
      {m ? <video key={m.path} src={mediaUrl(project.id, m.path)} poster={m.poster ? mediaUrl(project.id, m.poster) : undefined} controls loop muted playsInline preload="none" />
        : own ? <video src={mediaUrl(project.id, own.path)} poster={own.poster ? mediaUrl(project.id, own.poster) : undefined} controls muted playsInline preload="none" />
          : still ? <img src={mediaUrl(project.id, still)} alt={`Picture of scene ${s.index}`} loading="lazy" /> : <span className="scene-none">Nothing made yet</span>}
      <span className="scene-n">{s.index}</span>
    </div>
  );
}

function Versions({ project, s, run, lock }: { project: Project; s: Scene; run: (path: string, body: object) => void; lock: string | null }) {
  const takes = s.motion?.versions || []; const pics = s.image?.versions || [];
  if (takes.length < 2 && pics.length < 2) return null;
  return (
    <div className="stack">
      {takes.length > 1 && <div><span className="field-label">Takes</span><div className="thumbs">{takes.map((v, i) => <div key={v.raw} className={`thumb ${s.motion?.raw === v.raw ? 'current' : ''}`}><button type="button" disabled={!!lock} title={`Use take ${i + 1}`} aria-label={`Use take ${i + 1}`} onClick={() => run('use-take', { index: i })}>{v.poster ? <img src={mediaUrl(project.id, v.poster)} alt="" loading="lazy" /> : i + 1}</button></div>)}</div></div>}
      {pics.length > 1 && s.visualKind !== 'ai-video' && <div><span className="field-label">Pictures</span><div className="thumbs">{pics.map((v, i) => <div key={v.path + i} className={`thumb ${s.image?.path === v.path ? 'current' : ''}`}><button type="button" disabled={!!lock} title={`Use picture ${i + 1}`} aria-label={`Use picture ${i + 1}`} onClick={() => run('use-version', { index: i })}><img src={mediaUrl(project.id, v.path)} alt="" loading="lazy" /></button></div>)}</div>{!!s.image?.check?.issues?.length && <p className="muted small">The check of the picture in use found: {s.image.check.issues.join('; ')}.</p>}</div>}
    </div>
  );
}

/** Lip-sync for one scene: on or off, whose mouth, and what came out of it. */
function Lips({ project, s, lock, job, patch, reload }: { project: Project; s: Scene; lock: string | null; job: boolean; patch: (p: object) => Promise<unknown>; reload: () => Promise<void> }) {
  const gates = useGates();
  const { busy, run } = useAction();
  const cp = project.clipPlans?.[s.id];
  if (!spokenText(s) && !s.audio?.voicePath) return null;
  const change = (p: object) => void run('set', async () => { await patch(p); await reload(); });
  const make = () => void run('lips', async () => { await api.post(`/api/projects/${project.id}/scenes/${s.id}/lips`); });
  const l = s.lipSync ? s.motion?.lips : null;
  const talk = s.characterIds.length === 2 && s.characterIds.every((id) => s.dialogue.some((d) => d.characterId === id)); // both have lines
  const done = !!l?.path && s.motion?.path === l.path;
  const clip = !!s.motion?.path && !cp?.pending;
  const reason = firstReason(lock, gates.lips, !s.audio?.voicePath && 'Record the voice first.', !clip && 'Make the clip first.');
  return (
    <div className="lips stack">
      <div className="row wrap tight">
        <Switch checked={s.lipSync} disabled={!!lock || busy === 'set'} onChange={(v) => change({ lipSync: v })} label="Lips follow the voice" />
        {s.lipSync && <select className="small" aria-label="Who speaks" value={s.lipFace} disabled={!!lock} onChange={(x) => change({ lipFace: x.target.value })}>{FACES.filter((f) => f.id !== 'both' || talk || s.lipFace === 'both').map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>}
        {done && <Chip tone="ok">Lips matched</Chip>}
        {s.lipSync && !job && (done || clip) && <Button small variant={done ? 'ghost' : 'secondary'} icon="mic" busy={busy === 'lips'} reason={reason} onClick={make}>{done ? 'Match again' : 'Match the lips now'}</Button>}
        {s.lipSync && !done && clip && !job && cp?.lipSeconds ? <span className="muted small">{approx(cp.lipSeconds).replace(/^./, (c) => c.toUpperCase())}</span> : null}
      </div>
      {s.lipSync && gates.lips && <p className="muted small">{gates.lips}</p>}
      {l?.error && <Notice tone="warn" title="Lip-sync did not work here">{l.error} The clip is used as it is.</Notice>}
    </div>
  );
}

function SceneCard({ project, s, reload }: { project: Project; s: Scene; reload: () => Promise<void> }) {
  const { options, confirm } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [e, setE] = useState<Edit>({});
  const [picking, setPicking] = useState<AssetKind[] | null>(null);
  const plan = project.plan!;
  const base = `/api/projects/${project.id}/scenes/${s.id}`;
  const cp = project.clipPlans?.[s.id];
  const job = useSceneJob(project, JOBS, s.index);
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const val = <K extends keyof Edit>(k: K): NonNullable<Edit[K]> | Scene[K] => (e[k] !== undefined ? e[k]! : s[k]) as Scene[K];
  const dirty = Object.keys(e).length > 0;
  const set = (p: Edit) => setE((x) => ({ ...x, ...p }));
  useEffect(() => { setE({}); }, [s.visual, s.action, s.videoPrompt]);

  const patch = (p: object) => api.patch(`/api/projects/${project.id}/plan`, { scenes: [{ id: s.id, ...p }] });
  const save = async () => { if (dirty) { await patch(e); setE({}); } };
  const post = (path: string, body: object, ok?: string) => void run(path, async () => { await save(); await api.post(`${base}/${path}`, body); await reload(); }, ok);
  const setKind = (k: VisualKind) => { if (k === 'upload' && !s.upload) { setPicking(['video']); return; } void run('kind', async () => { await save(); await patch({ visualKind: k }); await reload(); }); };
  const pick = (a: Asset) => { setPicking(null); void run('use-asset', async () => { await save(); await api.post(`${base}/use-asset`, { asset: a.id, animate: s.visualKind !== 'camera-move' }); await reload(); }); };
  const remove = async () => { if (await confirm({ title: `Delete scene ${s.index}?`, body: 'Its clips and voice recording are removed from this video.', confirmLabel: 'Delete scene', danger: true })) await run('del', async () => { await api.del(base); await reload(); }); };

  const kind = s.visualKind; const m = s.motion;
  const usesPicture = kind === 'photo-video' || kind === 'camera-move';
  const pending = cp?.pending ?? true;
  const onlyFit = !!m?.raw && !m.stale && m.kind === kind && kind !== 'upload';
  const state = s.problem ? null : job ? { tone: 'info' as const, label: 'Working' } : !m?.path || m.kind !== kind ? { tone: 'neutral' as const, label: 'Not made yet' } : m.stale ? { tone: 'warn' as const, label: 'Changed, make it again' } : pending ? { tone: 'warn' as const, label: 'Needs a new length' } : { tone: 'ok' as const, label: 'Ready' };
  const gate = kind === 'ai-video' ? gates.textVideo : kind === 'photo-video' ? gates.pictureVideo : kind === 'camera-move' ? gates.motion : gates.runtime;
  const need = firstReason(lock, gate, usesPicture && !s.image?.path && 'Make or choose a picture first.', kind === 'ai-video' && !s.visual && !s.videoPrompt && !e.visual && !e.videoPrompt && 'Describe what we see first.');
  const makeLabel = kind === 'camera-move' ? (pending ? 'Make the camera move' : 'Make it again') : kind === 'upload' ? 'Fit my clip' : pending ? (onlyFit ? 'Fit to the new length' : 'Make this clip') : 'New take';
  const time = kind === 'ai-video' || kind === 'photo-video' ? (onlyFit && pending ? 'under a minute' : cp ? approx(cp.estimate) : '') : 'under a minute';

  return (
    <article className="scene2" id={s.id}>
      <Media project={project} s={s} />
      <div className="scene-body">
        <header className="row between wrap tight">
          <div className="row wrap tight"><strong>{s.beat || `Scene ${s.index}`}</strong>{state && <Chip tone={state.tone}>{state.label}</Chip>}{cp && <span className="muted small">{fmtSecs(cp.seconds)}</span>}</div>
          <div className="row tight">
            <Button small variant="ghost" icon="up" aria-label="Move earlier" title="Move earlier" reason={lock} disabled={s.index === 1} onClick={() => post('move', { to: s.index - 2 })} />
            <Button small variant="ghost" icon="down" aria-label="Move later" title="Move later" reason={lock} disabled={s.index === plan.scenes.length} onClick={() => post('move', { to: s.index })} />
            <Button small variant="ghost" icon="copy" aria-label="Copy scene" title="Copy scene" reason={lock} onClick={() => post('duplicate', {})} />
            <Button small variant="ghost" icon="trash" aria-label="Delete scene" title="Delete scene" reason={lock} disabled={plan.scenes.length < 2} onClick={() => void remove()} />
          </div>
        </header>
        <div className="seg full" role="radiogroup" aria-label="How this scene is made">{KINDS.map((k) => <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} className={kind === k.id ? 'on' : ''} disabled={!!lock || busy === 'kind'} onClick={() => setKind(k.id)}>{k.label}</button>)}</div>
        <p className="muted small">{options?.videoKinds.find((k) => k.id === kind)?.detail}{kind === 'upload' && s.upload ? ` Now: ${s.upload.name}.` : ''}</p>

        {s.problem && <Notice tone="fail" title="This scene did not work">{s.problem.message}</Notice>}
        {kind !== 'upload' && (
          <div className="form-grid tight">
            <Field label="What we see" wide><textarea rows={2} maxLength={400} value={val('visual') as string} onChange={(x) => set({ visual: x.target.value })} placeholder="An old fisherman stands on a wooden pier at dawn" /></Field>
            {kind !== 'camera-move' && <Field label="What moves" wide><textarea rows={2} maxLength={400} value={val('action') as string} onChange={(x) => set({ action: x.target.value })} placeholder="He pulls in the net, water drips from his hands" /></Field>}
            <Field label="Camera"><select value={val('camera') as string} onChange={(x) => set({ camera: x.target.value })}>{options?.cameraMoves.map((c) => <option key={c} value={c}>{title(c)}</option>)}</select></Field>
            <Field label="Shot"><select value={val('shot') as string} onChange={(x) => set({ shot: x.target.value })}>{options?.shots.map((c) => <option key={c} value={c}>{title(c)}</option>)}</select></Field>
          </div>
        )}
        <Lips project={project} s={s} lock={lock} job={job?.kind === 'scene-lips'} patch={patch} reload={reload} />
        <details><summary>More settings</summary>
          <div className="stack">
            <div className="form-grid tight">
              {kind !== 'upload' && <Field label="Place"><select value={val('locationId') as string} onChange={(x) => set({ locationId: x.target.value })}>{plan.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>}
              {kind !== 'upload' && <Field label="Light"><input maxLength={100} value={val('lighting') as string} onChange={(x) => set({ lighting: x.target.value })} placeholder="From the place" /></Field>}
              <Field label="Shortest length" hint="Empty: as long as the voice needs."><input inputMode="decimal" value={e.seconds !== undefined ? (e.seconds ?? '') : (s.seconds ?? '')} placeholder="Automatic" onChange={(x) => { const v = x.target.value.replace(',', '.'); if (/^\d{0,2}(\.\d?)?$/.test(v)) set({ seconds: (v === '' ? 0 : v) as unknown as number }); }} /></Field>
            </div>
            {kind !== 'upload' && plan.characters.length > 0 && <fieldset className="chips-field"><legend>Who is in this scene (at most 2)</legend>{plan.characters.map((c) => { const ids = val('characterIds') as string[]; const on = ids.includes(c.id); return <button key={c.id} type="button" className={`pill ${on ? 'on' : ''}`} aria-pressed={on} disabled={!on && ids.length >= 2} onClick={() => set({ characterIds: on ? ids.filter((x) => x !== c.id) : [...ids, c.id] })}>{c.name}{on && ids.length === 2 ? (ids[0] === c.id ? ', left' : ', right') : ''}</button>; })}</fieldset>}
            <fieldset className="chips-field"><legend>Sound effects (at most 3)</legend>{options?.sfx.map((n) => { const list = val('sfx') as string[]; const on = list.includes(n); return <button key={n} type="button" className={`pill ${on ? 'on' : ''}`} aria-pressed={on} disabled={!on && list.length >= 3} onClick={() => set({ sfx: on ? list.filter((x) => x !== n) : [...list, n] })}>{title(n)}</button>; })}</fieldset>
            {(kind === 'ai-video' || kind === 'photo-video') && <Field label="Exact text for the video model" hint="Optional. Replaces the text that is put together from the fields above."><textarea rows={3} maxLength={1200} value={val('videoPrompt') as string} onChange={(x) => set({ videoPrompt: x.target.value })} /></Field>}
            {m?.path && m.kind === kind && (
              <dl className="facts compact">
                <dt>Kind</dt><dd>{VISUAL_LABEL[m.kind]}</dd><dt>Made with</dt><dd>{m.method}</dd>
                {m.speed && m.speed < 0.99 ? <><dt>Shown at</dt><dd>{Math.round(m.speed * 100)}% of real speed{m.smoothed ? ', with in-between frames' : ''}</dd></> : null}
                {m.elapsed ? <><dt>Time taken</dt><dd>{elapsed(m.elapsed * 1000)}</dd></> : null}
                {m.prompt && <><dt>Text used</dt><dd>{m.prompt}</dd></>}
              </dl>
            )}
          </div>
        </details>
        {dirty && <div className="row wrap tight"><Button small variant="primary" icon="save" busy={busy === 'save'} reason={lock} onClick={() => void run('save', async () => { await save(); await reload(); })}>Save changes</Button><Button small variant="ghost" onClick={() => setE({})}>Undo</Button></div>}
        {cp && !cp.covers && kind !== 'camera-move' && kind !== 'upload' && <Notice tone="warn">This scene lasts {fmtSecs(cp.seconds)}, longer than one clip can be. The last frame is held at the end. Shorten the text or split the scene.</Notice>}

        {job && <div className="stack"><Progress pct={job.pct} label={job.label} /><div className="row between tight"><span className="muted small">{job.state === 'queued' ? job.waiting || 'Waiting for its turn' : job.message}</span>{!lock && <Button small variant="ghost" icon="stop" onClick={() => void api.post(`/api/jobs/${job.id}/cancel`)}>Stop</Button>}</div></div>}
        <div className="scene-actions row wrap tight">
          {usesPicture && <Button small variant={!s.image?.path ? 'primary' : 'secondary'} icon="image" busy={busy === 'image' || job?.kind === 'scene-image'} reason={firstReason(lock, gates.image)} onClick={() => post('image', {})}>{s.image?.path ? 'New picture' : 'Make the picture'}</Button>}
          {kind !== 'ai-video' && <Button small icon="library" busy={busy === 'use-asset'} reason={lock} onClick={() => setPicking(kind === 'upload' ? ['video'] : ['image'])}>{kind === 'upload' ? 'Choose a clip' : 'Choose a picture'}</Button>}
          <Button small variant={pending && !(usesPicture && !s.image?.path) ? 'primary' : 'secondary'} icon="clip" busy={busy === 'clip' || (!!job && job.kind !== 'scene-image' && job.kind !== 'rewrite' && job.kind !== 'scene-lips')} reason={need} onClick={() => post('clip', { again: !pending })}>{makeLabel}</Button>
          <span className="muted small">{time.replace(/^./, (c) => c.toUpperCase())}</span>
          {m?.path && kind !== 'upload' && <Button small variant="ghost" icon="library" busy={busy === 'save-clip'} onClick={() => post('save-clip', {}, 'Saved to the library')}>Keep in library</Button>}
        </div>
        {!lock && !!need && <Reason>{need}</Reason>}
        <Versions project={project} s={s} lock={lock} run={(p, b) => post(p, b)} />
      </div>
      {picking && <AssetPicker kinds={picking} title={picking[0] === 'video' ? 'Choose a clip' : 'Choose a picture'} onClose={() => setPicking(null)} onPick={pick} />}
    </article>
  );
}

export default function Scenes({ project, reload }: TabProps) {
  const { busy, run } = useAction();
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const scenes = project.plan!.scenes;
  const add = (after?: string) => run('add', async () => { await api.post(`/api/projects/${project.id}/scenes`, { after }); await reload(); });
  return (
    <div className="stack gap">
      {scenes.map((s) => <SceneCard key={s.id} project={project} s={s} reload={reload} />)}
      <div><Button icon="plus" busy={busy === 'add'} reason={firstReason(lock, scenes.length >= 24 && 'A video can have at most 24 scenes.')} onClick={() => void add()}>Add a scene</Button></div>
      <p className="muted small"><Icon name="info" size={14} /> The words of each scene are in the Script tab, the voices in Voice and sound.</p>
    </div>
  );
}
