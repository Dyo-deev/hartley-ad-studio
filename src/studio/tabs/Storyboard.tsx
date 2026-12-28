import { useState } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useGates, useStudio } from '../core';
import { Button, Card, Chip, Field, Notice, Reason, title as titleCase, fmtSecs } from '../ui';
import type { Location, Scene } from '../types';
import { PRODUCING_REASON, isProducing, useSceneJob, type TabProps } from './common';

type Edits = Partial<Pick<Scene, 'narration' | 'visual' | 'shot' | 'camera' | 'lighting' | 'locationId' | 'characterIds' | 'sfx'>>;

function SceneCard({ project, scene, reload }: { project: TabProps['project']; scene: Scene; reload: () => Promise<void> }) {
  const { options } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [edits, setEdits] = useState<Edits>({});
  const plan = project.plan!;
  const producing = isProducing(project);
  const v = <K extends keyof Edits>(k: K) => (edits[k] !== undefined ? edits[k] : scene[k]) as Scene[K];
  const set = (patch: Edits) => setEdits((e) => ({ ...e, ...patch }));
  const dirty = Object.keys(edits).length > 0;
  const jobImg = useSceneJob(project, 'scene-image', scene.index);
  const jobVoice = useSceneJob(project, 'scene-voice', scene.index);
  const jobMotion = useSceneJob(project, 'scene-motion', scene.index);
  const base = `/api/projects/${project.id}/scenes/${scene.id}`;
  const save = () => run('save', async () => { await api.patch(`/api/projects/${project.id}/plan`, { scenes: [{ id: scene.id, ...edits }] }); setEdits({}); await reload(); }, 'Scene saved. Changed pieces are marked stale.');
  const act = (key: string, path: string, ok: string, body: unknown = {}) => run(key, async () => { await api.post(`${base}/${path}`, body); await reload(); }, ok);
  const toggle = <T extends string>(list: T[], x: T, max: number) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x].slice(-max));
  const stale = [scene.image?.stale && 'picture', scene.audio?.stale && 'voice', scene.motion?.stale && 'camera move', scene.audio?.sfxStale && 'sound effects'].filter(Boolean) as string[];
  const words = v('narration').split(/\s+/).filter(Boolean).length;
  const lock = producing ? PRODUCING_REASON : null;

  return (
    <article className="scene" id={scene.id}>
      <div className="scene-thumb">
        {scene.image ? <img src={mediaUrl(project.id, scene.image.path)} alt={`Scene ${scene.index}: ${scene.visual}`} loading="lazy" /> : <span>{jobImg ? 'Generating…' : 'No picture yet'}</span>}
        <span className="scene-n">{scene.index}</span>
      </div>
      <div className="scene-body">
        <header className="row between wrap tight">
          <div><strong>Scene {scene.index}</strong> <span className="muted small">{scene.beat}</span></div>
          <div className="row wrap tight">
            {scene.audio?.sceneSeconds != null && <Chip>{fmtSecs(scene.audio.sceneSeconds)}</Chip>}
            {stale.length > 0 && <Chip tone="warn" title="Edited after it was generated. Press Produce to refresh it.">Stale: {stale.join(', ')}</Chip>}
            {!scene.image && <Chip>no picture</Chip>}
          </div>
        </header>
        <Field label={`Narration (${words} words${words > 17 ? ', long for a 5 s scene' : ''})`}><textarea rows={2} value={v('narration')} onChange={(e) => set({ narration: e.target.value })} maxLength={600} /></Field>
        <Field label="What the camera sees" hint="One concrete sentence. Never describe anyone speaking."><textarea rows={2} value={v('visual')} onChange={(e) => set({ visual: e.target.value })} maxLength={260} /></Field>
        <div className="form-grid tight">
          <Field label="Shot"><select value={v('shot')} onChange={(e) => set({ shot: e.target.value })}>{options?.shots.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Camera move"><select value={v('camera')} onChange={(e) => set({ camera: e.target.value })}>{options?.cameraMoves.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</select></Field>
          <Field label="Location"><select value={v('locationId')} onChange={(e) => set({ locationId: e.target.value })}>{plan.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
          <Field label="Lighting"><input value={v('lighting')} onChange={(e) => set({ lighting: e.target.value })} maxLength={100} /></Field>
        </div>
        <fieldset className="chips-field"><legend>Characters in this scene (max 2)</legend>
          {plan.characters.length ? plan.characters.map((c) => <button key={c.id} type="button" aria-pressed={v('characterIds').includes(c.id)} className={`pill ${v('characterIds').includes(c.id) ? 'on' : ''}`} onClick={() => set({ characterIds: toggle(v('characterIds'), c.id, 2) })}>{c.name}</button>) : <span className="muted small">No characters in this video.</span>}
        </fieldset>
        <fieldset className="chips-field"><legend>Sound effects (max 3)</legend>
          {options?.sfx.map((n) => <button key={n} type="button" aria-pressed={v('sfx').includes(n)} className={`pill ${v('sfx').includes(n) ? 'on' : ''}`} onClick={() => set({ sfx: toggle(v('sfx'), n, 3) })}>{titleCase(n)}</button>)}
        </fieldset>
        <div className="row wrap tight scene-actions">
          <Button small variant="primary" icon="save" disabled={!dirty} busy={busy === 'save'} onClick={() => void save()}>Save changes</Button>
          {dirty && <Button small variant="ghost" onClick={() => setEdits({})}>Discard</Button>}
          <span className="sep" />
          <Button small icon="image" busy={!!jobImg || busy === 'image'} reason={firstReason(lock, gates.image)} onClick={() => void act('image', 'image', 'New picture queued')}>New picture</Button>
          <Button small icon="mic" busy={!!jobVoice || busy === 'voice'} reason={firstReason(lock, gates.tts)} onClick={() => void act('voice', 'voice', 'New voice queued')}>New voice</Button>
          <Button small icon="camera" busy={!!jobMotion || busy === 'motion'} reason={firstReason(lock, gates.motion, !scene.image && 'Generate this scene\'s picture first.')} onClick={() => void act('motion', 'motion', 'Camera move queued')}>New camera move</Button>
          <Button small icon="refresh" busy={busy === 'regen'} reason={firstReason(lock, gates.image, gates.tts, gates.motion)} onClick={() => void act('regen', 'regenerate', 'Regenerating the whole scene')}>Regenerate scene</Button>
        </div>
      </div>
    </article>
  );
}

function LocationEditor({ project, reload }: TabProps) {
  const { options } = useStudio();
  const { busy, run } = useAction();
  const [edits, setEdits] = useState<Record<string, Partial<Location>>>({});
  const plan = project.plan!;
  const save = () => run('loc', async () => { await api.patch(`/api/projects/${project.id}/plan`, { locations: Object.entries(edits).map(([id, e]) => ({ id, ...e })) }); setEdits({}); await reload(); }, 'Locations saved');
  const val = (l: Location, k: keyof Location) => edits[l.id]?.[k] ?? l[k];
  const set = (id: string, patch: Partial<Location>) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...patch } }));
  return (
    <Card title="Locations and continuity" actions={<Button small variant="primary" icon="save" disabled={!Object.keys(edits).length} busy={busy === 'loc'} onClick={() => void save()}>Save</Button>}>
      <p className="muted small">Each scene's picture prompt is built from these records, so place, time of day and weather stay the same wherever a location appears.</p>
      {plan.locations.map((l) => (
        <div key={l.id} className="form-grid tight loc">
          <Field label="Name"><input value={val(l, 'name')} onChange={(e) => set(l.id, { name: e.target.value })} maxLength={60} /></Field>
          <Field label="Time of day"><select value={val(l, 'timeOfDay')} onChange={(e) => set(l.id, { timeOfDay: e.target.value })}>{options?.times.map((t) => <option key={t}>{t}</option>)}</select></Field>
          <Field label="Weather"><select value={val(l, 'weather')} onChange={(e) => set(l.id, { weather: e.target.value })}>{options?.weather.map((t) => <option key={t}>{t}</option>)}</select></Field>
          <Field label="Description" wide><input value={val(l, 'description')} onChange={(e) => set(l.id, { description: e.target.value })} maxLength={200} /></Field>
          <Field label="Lighting" wide><input value={val(l, 'lighting')} onChange={(e) => set(l.id, { lighting: e.target.value })} maxLength={100} /></Field>
        </div>
      ))}
    </Card>
  );
}

export default function Storyboard(props: TabProps) {
  const { project, reload } = props;
  const plan = project.plan!;
  const { run, busy } = useAction();
  const [name, setName] = useState<string | null>(null);
  const saveTitle = () => run('title', async () => { await api.patch(`/api/projects/${project.id}/plan`, { title: name }); setName(null); await reload(); }, 'Title saved');
  return (
    <div className="stack gap">
      <Notice tone="info" title="Speech is voice-over">No lip-sync engine runs on this hardware, so characters are never shown speaking. Dialogue lines are heard over reaction shots, hands, objects and places.</Notice>
      <Card title="Title">
        <div className="row end wrap">
          <Field label="Video title"><input value={name ?? plan.title} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
          <Button icon="save" disabled={name === null} busy={busy === 'title'} onClick={() => void saveTitle()}>Save title</Button>
        </div>
        <p className="muted small">Written by: {plan.planner === 'llm' ? 'the local language model' : 'the template planner (structure only, no written script)'}. Edit anything below; changed pieces are marked stale and regenerate when you press Produce.</p>
      </Card>
      <LocationEditor {...props} />
      <div className="scenes">{plan.scenes.map((s) => <SceneCard key={s.id} project={project} scene={s} reload={reload} />)}</div>
      <Reason>{null}</Reason>
    </div>
  );
}
