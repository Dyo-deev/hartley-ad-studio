/** Who is in the video, where it happens and how it looks: everything that must stay the same in every scene. */
import { useEffect, useRef, useState } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useGates, useStudio } from '../core';
import { Button, Card, Chip, Empty, Field, Notice, Progress, Seg, Switch, WhoFields, title } from '../ui';
import type { Character, LibraryCharacter, Location, Project } from '../types';
import { PRODUCING_REASON, isProducing, useProjectJobs, type TabProps } from './common';

type Edit = Partial<Pick<Character, 'name' | 'role' | 'kind' | 'age' | 'appearance' | 'wardrobe' | 'voice' | 'gender'>>;

function CharacterCard({ project, c, reload }: { project: Project; c: Character; reload: () => Promise<void> }) {
  const { options, confirm } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [edit, setEdit] = useState<Edit>({});
  const file = useRef<HTMLInputElement>(null);
  const job = useProjectJobs(project, 'character').find((j) => j.label.endsWith(c.name));
  const plan = project.plan!;
  const val = (k: keyof Edit) => String(edit[k] ?? c[k] ?? '');
  const animal = (edit.kind ?? c.kind) === 'animal';
  const dirty = Object.keys(edit).length > 0;
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const base = `/api/projects/${project.id}/characters/${c.id}`;
  const scenes = plan.scenes.filter((s) => s.characterIds.includes(c.id));
  const matches = (project.qc?.scenes || []).filter((s) => scenes.some((x) => x.id === s.sceneId) && s.measured.identity !== null);
  const accents = Object.entries((options?.voices || []).reduce<Record<string, NonNullable<typeof options>['voices']>>((m, v) => { (m[v.accent] ||= []).push(v); return m; }, {}));
  const save = () => run('save', async () => { await api.patch(`/api/projects/${project.id}/plan`, { characters: [{ id: c.id, ...edit }] }); setEdit({}); await reload(); });
  const upload = (f: File | undefined) => { if (f) void run('up', async () => { await api.upload(`${base}/reference`, f); await reload(); }, 'Photo received. Learning the face now.'); };
  const remove = async () => { if (await confirm({ title: `Remove ${c.name}?`, body: 'The character disappears from every scene and its lines are removed.', confirmLabel: 'Remove', danger: true })) await run('del', async () => { await api.del(base); await reload(); }); };
  return (
    <article className="char">
      <div className="char-ref">{c.reference ? <img src={mediaUrl(project.id, c.reference.image)} alt={c.name} /> : <span>{animal ? 'Animals stay the same through their description' : 'No picture yet'}</span>}</div>
      <div className="char-body">
        <header className="row between wrap tight"><h3>{c.name}</h3><div className="row tight wrap">{c.referenceStale && <Chip tone="warn">Description changed after the picture</Chip>}{c.kind === 'animal' ? <Chip>Described in words</Chip> : c.reference?.embedding ? <Chip tone="ok">Face learned</Chip> : <Chip>Face not learned yet</Chip>}</div></header>
        <div className="form-grid tight">
          <Field label="Name"><input value={val('name')} maxLength={40} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Role"><input value={val('role')} maxLength={60} onChange={(e) => setEdit({ ...edit, role: e.target.value })} placeholder={animal ? 'dog' : 'baker'} /></Field>
          <WhoFields value={{ ...c, ...edit }} onChange={(p) => setEdit({ ...edit, ...p })} />
          <Field label="Voice"><select value={val('voice')} onChange={(e) => setEdit({ ...edit, voice: e.target.value })}>{accents.map(([a, vs]) => <optgroup key={a} label={a}>{vs.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.gender})</option>)}</optgroup>)}</select></Field>
          <Field label="Looks, the same in every scene" wide><input value={val('appearance')} maxLength={220} onChange={(e) => setEdit({ ...edit, appearance: e.target.value })} placeholder={animal ? 'golden retriever, short light fur' : 'grey beard, blue eyes, thin'} /></Field>
          <Field label="Clothes, the same in every scene" wide><input value={val('wardrobe')} maxLength={120} onChange={(e) => setEdit({ ...edit, wardrobe: e.target.value })} placeholder={animal ? 'red collar' : 'dark blue wool coat'} /></Field>
        </div>
        {c.referenceProblem && !job && <Notice tone="warn" title="The face could not be learned">{c.referenceProblem} Until then only the description keeps {c.name} the same.</Notice>}
        {job && <div><Progress pct={job.pct} label={job.label} /><p className="muted small">{job.state === 'queued' ? job.waiting : job.message}</p></div>}
        <div className="row wrap tight">
          {dirty && <Button small variant="primary" icon="save" busy={busy === 'save'} onClick={() => void save()}>Save changes</Button>}
          {!animal && <><Button small icon="image" busy={!!job || busy === 'gen'} reason={firstReason(lock, gates.identity)} onClick={() => void run('gen', async () => { if (dirty) await save(); await api.post(`${base}/reference`, {}); })}>{c.reference ? 'New picture' : 'Make a picture'}</Button>
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
          <Button small icon="upload" busy={busy === 'up'} reason={firstReason(lock, gates.identity)} onClick={() => file.current?.click()}>Use a photo</Button>
          <Button small icon="library" busy={busy === 'lib'} reason={!c.reference?.embedding ? 'Make or upload a picture first.' : null} onClick={() => void run('lib', () => api.post(`${base}/save`, {}), `${c.name} is in the library now`)}>Save for other videos</Button></>}
          <Button small variant="ghost" icon="trash" reason={lock} onClick={() => void remove()}>Remove</Button>
        </div>
        <p className="muted small">{scenes.length ? `In ${scenes.length === 1 ? 'scene' : 'scenes'} ${scenes.map((s) => s.index).join(', ')}.` : 'Not in any scene yet. Add them under Scenes, More settings.'}</p>
        {matches.length > 0 && <div className="row wrap tight"><span className="muted small">Face match in the last export:</span>{matches.map((s) => { const v = s.measured.identity as number; return <Chip key={s.sceneId} tone={v >= 0.363 ? 'ok' : v >= 0.25 ? 'warn' : 'fail'} title="0.36 or more counts as the same person">Scene {s.index}: {v.toFixed(2)}</Chip>; })}</div>}
      </div>
    </article>
  );
}

function Places({ project, reload }: TabProps) {
  const { options } = useStudio();
  const { busy, run } = useAction();
  const [list, setList] = useState(project.plan!.locations);
  useEffect(() => { setList(project.plan!.locations); }, [project.plan?.locations]);
  const dirty = JSON.stringify(list) !== JSON.stringify(project.plan!.locations);
  const set = (id: string, p: Partial<Location>) => setList(list.map((l) => (l.id === id ? { ...l, ...p } : l)));
  return (
    <Card title="Places" actions={dirty && <Button small variant="primary" icon="save" busy={busy === 'pl'} onClick={() => void run('pl', async () => { await api.patch(`/api/projects/${project.id}/plan`, { locations: list.filter((l) => JSON.stringify(l) !== JSON.stringify(project.plan!.locations.find((x) => x.id === l.id))) }); await reload(); })}>Save changes</Button>}>
      <p className="muted small">Every scene in the same place uses the same description, time and weather, so the light does not jump.</p>
      {list.map((l) => (
        <div key={l.id} className="char-row">
          <Field label="Name"><input value={l.name} maxLength={60} onChange={(e) => set(l.id, { name: e.target.value })} /></Field>
          <Field label="Description"><input value={l.description} maxLength={200} onChange={(e) => set(l.id, { description: e.target.value })} /></Field>
          <Field label="Light"><input value={l.lighting} maxLength={100} onChange={(e) => set(l.id, { lighting: e.target.value })} /></Field>
          <Field label="Time of day"><select value={l.timeOfDay} onChange={(e) => set(l.id, { timeOfDay: e.target.value })}>{options?.times.map((x) => <option key={x} value={x}>{title(x)}</option>)}</select></Field>
          <Field label="Weather"><select value={l.weather} onChange={(e) => set(l.id, { weather: e.target.value })}>{options?.weather.map((x) => <option key={x} value={x}>{title(x)}</option>)}</select></Field>
        </div>
      ))}
    </Card>
  );
}

function Look({ project, reload }: TabProps) {
  const { options, system } = useStudio();
  const { busy, run } = useAction();
  const b = project.brief;
  const [style, setStyle] = useState(b.style);
  useEffect(() => { setStyle(b.style); }, [b.style]);
  const lock = isProducing(project);
  const set = (p: object) => run('look', async () => { await api.patch(`/api/projects/${project.id}`, { brief: p }); await reload(); });
  const v = system?.capabilities.video;
  if (!options) return null;
  return (
    <Card title="Look of the whole video">
      <p className="muted small">Changing the look or the style notes means the clips have to be made again. The other settings count for clips you make from now on.</p>
      <fieldset className="plain" disabled={lock || !!busy}>
        <div className="form-grid">
          <Field label="Look"><select value={b.look} onChange={(e) => void set({ look: e.target.value })}>{options.videoStyles.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>
          <Field label="Style notes"><input value={style} maxLength={200} onChange={(e) => setStyle(e.target.value)} onBlur={() => { if (style !== b.style) void set({ style }); }} placeholder="rainy evening, warm window light" /></Field>
          <div className="field"><span className="field-label">Video quality</span><Seg label="Video quality" value={b.videoQuality} onChange={(x) => void set({ videoQuality: x })} options={options.videoQualities.map((x) => ({ id: x.id, label: x.label }))} /><span className="field-hint">{options.videoQualities.find((x) => x.id === b.videoQuality)?.detail}</span></div>
          <Field label="Speed of movement"><select value={b.pace} onChange={(e) => void set({ pace: e.target.value })}><option value="economy">Slightly slowed down (faster to make)</option><option value="natural">Close to real time (slower to make)</option></select></Field>
        </div>
        <div className="switches">
          <Switch checked={b.smooth} onChange={(x) => void set({ smooth: x })} disabled={lock || !v?.smooth} label="Smooth motion (in-between frames, 30 fps)" />
          <Switch checked={b.upscale} onChange={(x) => void set({ upscale: x })} disabled={lock || !v?.upscale} label="Sharpen clips with Real-ESRGAN (much slower, small gain)" />
        </div>
      </fieldset>
    </Card>
  );
}

function FromLibrary({ project, reload }: TabProps) {
  const { busy, run } = useAction();
  const [list, setList] = useState<LibraryCharacter[]>([]);
  useEffect(() => { void api.get<{ characters: LibraryCharacter[] }>('/api/library/characters').then((r) => setList(r.characters)).catch(() => {}); }, []);
  if (!list.length) return null;
  const { options } = useStudio(); const most = options?.maxCharacters || 3;
  const full = project.plan!.characters.length >= most;
  return (
    <Card title="Saved characters"><ul className="list">{list.map((l) => (
      <li key={l.id} className="list-row"><img className="lib-thumb" src={`/libmedia/${l.id}/ref.png`} alt="" /><div className="grow"><strong>{l.name}</strong><p className="muted small clamp2">{l.appearance}</p></div>
        <Button small icon="plus" busy={busy === l.id} reason={full ? `A video can have at most ${most} characters.` : null} onClick={() => void run(l.id, async () => { await api.post(`/api/projects/${project.id}/library/${l.id}`); await reload(); }, `${l.name} added`)}>Add</Button></li>
    ))}</ul></Card>
  );
}

export default function Characters(props: TabProps) {
  const { project, reload } = props;
  const { busy, run } = useAction();
  const { options } = useStudio(); const most = options?.maxCharacters || 3;
  const chars = project.plan!.characters;
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const textOnly = project.plan!.scenes.some((s) => s.visualKind === 'ai-video' && s.characterIds.length);
  const add = () => run('add', async () => { await api.post(`/api/projects/${project.id}/characters`, { name: 'New character' }); await reload(); });
  return (
    <div className="stack gap">
      <Look {...props} />
      <div className="row between wrap"><h2>Characters</h2><Button small icon="plus" busy={busy === 'add'} reason={firstReason(lock, chars.length >= most && `A video can have at most ${most} characters.`)} onClick={() => void add()}>Add a character</Button></div>
      {textOnly && <Notice tone="warn" title="A face can differ between scenes">Scenes made as "AI video" from text only follow the description. Choose "Picture to video" for scenes where the face must stay the same: they start from a picture with the learned face.</Notice>}
      {!chars.length ? <Empty title="No recurring characters">The scenes show places, animals, things or people who appear once. Add a character to keep someone the same in several scenes.</Empty> : chars.map((c) => <CharacterCard key={c.id} project={project} c={c} reload={reload} />)}
      <p className="muted small">Only use photos of people who agreed to it. Photos stay on this computer.</p>
      <FromLibrary {...props} />
      <Places {...props} />
    </div>
  );
}
