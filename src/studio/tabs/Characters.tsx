import { useEffect, useRef, useState } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useGates, useStudio } from '../core';
import { Button, Card, Chip, Empty, Field, Notice } from '../ui';
import type { Character, LibraryCharacter } from '../types';
import { PRODUCING_REASON, isProducing, useProjectJobs, type TabProps } from './common';

type Edit = Partial<Pick<Character, 'name' | 'role' | 'appearance' | 'wardrobe' | 'voice'>>;

function CharacterCard({ project, c, reload }: { project: TabProps['project']; c: Character; reload: () => Promise<void> }) {
  const { options } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [edit, setEdit] = useState<Edit>({});
  const file = useRef<HTMLInputElement>(null);
  const jobs = useProjectJobs(project, 'character');
  const working = jobs.some((j) => j.label.includes(c.name));
  const plan = project.plan!;
  const val = <K extends keyof Edit>(k: K) => (edit[k] ?? c[k]) as string;
  const dirty = Object.keys(edit).length > 0;
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const base = `/api/projects/${project.id}/characters/${c.id}`;
  const identities = (project.qc?.scenes || []).filter((s) => plan.scenes.find((x) => x.id === s.sceneId)?.characterIds.includes(c.id) && s.measured.identity !== null);
  const voicesByAccent = options ? Object.entries(options.voices.reduce<Record<string, typeof options.voices>>((m, v) => { (m[v.accent] ||= []).push(v); return m; }, {})) : [];

  const save = () => run('save', async () => { await api.patch(`/api/projects/${project.id}/plan`, { characters: [{ id: c.id, ...edit }] }); setEdit({}); await reload(); }, 'Character saved');
  const upload = (f: File | undefined) => { if (!f) return; if (!f.type.startsWith('image/')) { void run('up', async () => { throw new Error('Choose an image file (JPEG, PNG or WebP).'); }); return; } void run('up', async () => { await api.upload(`${base}/reference`, f); await reload(); }, 'Reference photo uploaded; learning the face'); };
  const gen = () => run('gen', async () => { await api.post(`${base}/reference`, {}); await reload(); }, 'Generating a reference portrait');
  const lib = () => run('lib', async () => { await api.post(`${base}/save`, {}); }, `${c.name} saved to the library`);

  return (
    <article className="char">
      <div className="char-ref">
        {c.reference ? <img src={mediaUrl(project.id, c.reference.image)} alt={`Reference of ${c.name}`} /> : <span>{working ? 'Generating…' : 'No reference yet'}</span>}
        {c.reference && <Chip tone="info">{c.reference.source}</Chip>}
      </div>
      <div className="char-body">
        <header className="row between wrap tight"><h3>{c.name}</h3><div className="row tight wrap">{c.referenceStale && <Chip tone="warn" title="Appearance was edited after the reference was made">Reference out of date</Chip>}{c.reference?.embedding ? <Chip tone="ok">Face learned</Chip> : <Chip tone="warn">Face not learned</Chip>}</div></header>
        <div className="form-grid tight">
          <Field label="Name"><input value={val('name')} onChange={(e) => setEdit((x) => ({ ...x, name: e.target.value }))} maxLength={40} /></Field>
          <Field label="Role"><input value={val('role')} onChange={(e) => setEdit((x) => ({ ...x, role: e.target.value }))} maxLength={60} /></Field>
          <Field label="Voice"><select value={val('voice')} onChange={(e) => setEdit((x) => ({ ...x, voice: e.target.value }))}>{voicesByAccent.map(([acc, vs]) => <optgroup key={acc} label={acc}>{vs.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.gender})</option>)}</optgroup>)}</select></Field>
          <Field label="Appearance (fixed in every scene)" wide><input value={val('appearance')} onChange={(e) => setEdit((x) => ({ ...x, appearance: e.target.value }))} maxLength={220} /></Field>
          <Field label="Wardrobe (fixed in every scene)" wide><input value={val('wardrobe')} onChange={(e) => setEdit((x) => ({ ...x, wardrobe: e.target.value }))} maxLength={120} /></Field>
        </div>
        <div className="row wrap tight">
          <Button small variant="primary" icon="save" disabled={!dirty} busy={busy === 'save'} onClick={() => void save()}>Save changes</Button>
          <Button small icon="image" busy={working || busy === 'gen'} reason={firstReason(lock, gates.identity)} onClick={() => void gen()}>{c.reference ? 'Regenerate reference' : 'Generate reference'}</Button>
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
          <Button small icon="upload" busy={busy === 'up'} reason={firstReason(lock, gates.identity)} onClick={() => file.current?.click()}>Use my own photo</Button>
          <Button small icon="library" busy={busy === 'lib'} reason={!c.reference?.embedding ? 'Learn a face first (generate or upload a reference).' : null} onClick={() => void lib()}>Save to library</Button>
        </div>
        {identities.length > 0 && (
          <div className="ident"><strong>Face match in the finished video</strong>
            <div className="row wrap tight">{identities.map((s) => { const sim = s.measured.identity as number; return <Chip key={s.sceneId} tone={sim >= 0.363 ? 'ok' : sim >= 0.25 ? 'warn' : 'fail'} title="SFace cosine similarity against the reference; 0.363 or more is the same person">Scene {s.index}: {sim.toFixed(2)}</Chip>; })}</div>
          </div>
        )}
      </div>
    </article>
  );
}

function LibraryImport({ project, reload }: TabProps) {
  const { busy, run } = useAction();
  const [list, setList] = useState<LibraryCharacter[] | null>(null);
  useEffect(() => { void api.get<{ characters: LibraryCharacter[] }>('/api/library/characters').then((r) => setList(r.characters)).catch(() => setList([])); }, []);
  const full = project.plan!.characters.length >= 3;
  return (
    <Card title="Reuse a saved character">
      {list === null ? <p className="muted">Loading…</p> : !list.length ? <p className="muted">The library is empty. Save a character here and it will appear in this list for every video.</p> : (
        <ul className="list">{list.map((l) => (
          <li key={l.id} className="list-row"><div className="grow"><strong>{l.name}</strong> <span className="muted small">{l.role}</span><p className="muted small clamp2">{l.appearance}</p></div>
            <Button small icon="plus" busy={busy === l.id} reason={full ? 'A video can have at most 3 characters.' : null} onClick={() => void run(l.id, async () => { await api.post(`/api/projects/${project.id}/library/${l.id}`); await reload(); }, `${l.name} added. Assign them to scenes in the Storyboard.`)}>Add to this video</Button></li>
        ))}</ul>
      )}
    </Card>
  );
}

export default function Characters(props: TabProps) {
  const { project, reload } = props;
  const chars = project.plan!.characters;
  return (
    <div className="stack gap">
      <Notice tone="info" title="How faces stay consistent">Every scene's picture prompt repeats the same appearance and wardrobe, and the image model is steered by the face learned from the reference portrait (IP-Adapter Plus Face). After rendering, the quality check measures how well each scene's face matches the reference.</Notice>
      {!chars.length ? <Empty title="No recurring characters in this video">The Director did not invent any, so the pictures show places, objects or unnamed people. Add a saved character below, or write a new brief with characters.</Empty> : chars.map((c) => <CharacterCard key={c.id} project={project} c={c} reload={reload} />)}
      <LibraryImport {...props} />
      <p className="muted small">Only upload photos of people who have agreed to appear. The photo stays on this machine.</p>
    </div>
  );
}
