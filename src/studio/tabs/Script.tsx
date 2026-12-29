/** The words: title, story, narration and dialogue of every scene. */
import { useEffect, useState } from 'react';
import { api } from '../api';
import { firstReason, useAction, useGates, useStudio } from '../core';
import { Button, Card, Chip, Empty, Field, Icon, Notice, fmtSecs, plural, title } from '../ui';
import type { Project, Scene } from '../types';
import { PRODUCING_REASON, isProducing, spokenText, useProjectJobs, type TabProps } from './common';

const wordCount = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

function Lines({ project, scene, onSave }: { project: Project; scene: Scene; onSave: (patch: object) => Promise<unknown> }) {
  const plan = project.plan!;
  const gates = useGates();
  const { busy, run } = useAction();
  const [narration, setNarration] = useState(scene.narration);
  const [lines, setLines] = useState(scene.dialogue);
  const [ask, setAsk] = useState('');
  const jobs = useProjectJobs(project, 'rewrite');
  const rewriting = jobs.some((j) => j.label.endsWith(`scene ${scene.index}`));
  useEffect(() => { setNarration(scene.narration); setLines(scene.dialogue); }, [scene.narration, scene.dialogue]);
  const speaks = lines.length > 0;
  const dirty = narration !== scene.narration || JSON.stringify(lines) !== JSON.stringify(scene.dialogue);
  const text = speaks ? lines.map((l) => l.line).join(' ') : narration;
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const say = (i: number, p: Partial<Scene['dialogue'][number]>) => setLines(lines.map((l, k) => (k === i ? { ...l, ...p } : l)));
  const rewrite = () => run('rw', () => api.post(`/api/projects/${project.id}/scenes/${scene.id}/rewrite`, { instruction: ask }));
  return (
    <li className="line">
      <div className="line-n">{scene.index}</div>
      <div className="line-body">
        <div className="row between wrap tight"><span className="muted small">{scene.beat}</span><span className="muted small">{scene.audio?.voicePath && !scene.audio.stale ? `${fmtSecs(scene.audio.voiceSeconds)} recorded` : text ? `about ${Math.max(1, Math.round(wordCount(text) / 2.6))} s spoken` : 'no speech'}</span></div>
        {!speaks ? <textarea rows={2} value={narration} maxLength={600} aria-label={`Narration of scene ${scene.index}`} placeholder="No narration in this scene" onChange={(e) => setNarration(e.target.value)} /> : lines.map((l, i) => (
          <div key={i} className="row tight say">
            <select value={l.characterId} aria-label="Who speaks" onChange={(e) => say(i, { characterId: e.target.value })}>{plan.characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <input value={l.line} maxLength={200} aria-label="Line" onChange={(e) => say(i, { line: e.target.value })} />
            <button type="button" className="icon-btn" aria-label="Remove line" onClick={() => setLines(lines.filter((_, k) => k !== i))}><Icon name="x" size={15} /></button>
          </div>
        ))}
        <div className="row wrap tight">
          {dirty && <Button small variant="primary" icon="save" busy={busy === 'save'} reason={lock} onClick={() => void run('save', () => onSave({ narration, dialogue: lines }))}>Save</Button>}
          {dirty && <Button small variant="ghost" onClick={() => { setNarration(scene.narration); setLines(scene.dialogue); }}>Undo</Button>}
          {plan.characters.length > 0 && lines.length < 4 && <Button small variant="ghost" icon="user" onClick={() => setLines([...lines, { characterId: plan.characters[0].id, line: '' }])}>{speaks ? 'Add a line' : 'Let a character speak'}</Button>}
          <details className="rewrite"><summary>Rewrite with AI</summary>
            <div className="row tight wrap"><input value={ask} maxLength={300} onChange={(e) => setAsk(e.target.value)} placeholder="Shorter and more surprising" aria-label="What should change" />
              <Button small icon="wand" busy={rewriting || busy === 'rw'} reason={firstReason(lock, gates.writer)} onClick={() => void rewrite()}>Rewrite</Button></div></details>
        </div>
      </div>
    </li>
  );
}

export default function Script({ project, reload }: TabProps) {
  const { options, confirm } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const plan = project.plan;
  const [head, setHead] = useState({ title: plan?.title || '', logline: plan?.logline || '' });
  useEffect(() => { setHead({ title: plan?.title || '', logline: plan?.logline || '' }); }, [plan?.title, plan?.logline]);
  const planning = useProjectJobs(project, 'plan')[0];
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const base = `/api/projects/${project.id}`;
  const write = async (planner: string) => {
    if (plan && !(await confirm({ title: 'Write the whole script again?', body: 'The current scenes are replaced. Clips and recordings made for them are no longer used.', confirmLabel: 'Write again', danger: true }))) return;
    await run('write', () => api.post(`${base}/plan`, { planner }));
  };
  if (!plan) {
    return planning ? <p className="muted">The script appears here in a moment.</p> : (
      <Empty title="No script yet" action={<div className="row wrap center"><Button variant="primary" icon="text" busy={busy === 'write'} reason={gates.writer} onClick={() => void write('auto')}>Write it with AI</Button><Button busy={busy === 'write'} onClick={() => void write('template')}>Use a simple template</Button></div>}>
        The idea: {project.brief.idea}
      </Empty>
    );
  }
  const patch = (p: object) => api.patch(`${base}/plan`, p).then(reload);
  const words = plan.scenes.reduce((n, s) => n + wordCount(spokenText(s)), 0);
  const dirty = head.title !== plan.title || head.logline !== plan.logline;
  return (
    <div className="stack gap">
      {plan.planner === 'template' && <Notice tone="warn" title="This is a template, not a written story">{gates.writer || 'The AI writer is installed: choose "Write again with AI" for a real script.'}</Notice>}
      <Card title="Story" actions={<Button small icon="wand" busy={!!planning || busy === 'write'} reason={firstReason(lock, gates.writer)} onClick={() => void write('auto')}>Write again with AI</Button>}>
        <div className="form-grid">
          <Field label="Title"><input value={head.title} maxLength={80} onChange={(e) => setHead({ ...head, title: e.target.value })} /></Field>
          <Field label="In one sentence"><input value={head.logline} maxLength={240} onChange={(e) => setHead({ ...head, logline: e.target.value })} /></Field>
        </div>
        <div className="row wrap tight mt-s">
          {dirty && <Button small variant="primary" icon="save" busy={busy === 'head'} onClick={() => void run('head', () => patch(head))}>Save</Button>}
          <Chip>{plural(words, 'word')}</Chip><Chip>{options?.languages.find((l) => l.id === project.brief.language)?.name}</Chip>
          {plan.characters.map((c) => <Chip key={c.id} title={c.appearance}>{c.name}{c.role ? `, ${c.role}` : ''}</Chip>)}
          {plan.locations.filter((l) => l.description).map((l) => <Chip key={l.id} title={l.description}>{title(l.name)}</Chip>)}
        </div>
        <details className="mt-s"><summary>The idea this was written from</summary><p className="muted">{project.brief.idea}</p></details>
      </Card>
      <Card title="What is said">
        <ol className="lines">{plan.scenes.map((s) => <Lines key={s.id} project={project} scene={s} onSave={(p) => patch({ scenes: [{ id: s.id, ...p }] })} />)}</ol>
      </Card>
    </div>
  );
}
