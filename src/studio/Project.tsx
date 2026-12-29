/** One project: what is left to do, the running production, and its workspaces. */
import { lazy, Suspense } from 'react';
import { api } from './api';
import { firstReason, navigate, useAction, useGates, useProject, useStudio } from './core';
import { Button, Chip, Icon, Notice, Progress, Reason, approx, elapsed, fmtTime, plural, useTick } from './ui';
import { STAGE_LABEL, isProducing } from './tabs/common';
import type { Project } from './types';

const Script = lazy(() => import('./tabs/Script'));
const Scenes = lazy(() => import('./tabs/Scenes'));
const Characters = lazy(() => import('./tabs/Characters'));
const Audio = lazy(() => import('./tabs/Audio'));
const Timeline = lazy(() => import('./tabs/Timeline'));
const Captions = lazy(() => import('./tabs/Captions'));
const Export = lazy(() => import('./tabs/Export'));
const History = lazy(() => import('./tabs/History'));

const TABS = [
  { id: 'script', label: 'Script', C: Script }, { id: 'scenes', label: 'Scenes', C: Scenes }, { id: 'characters', label: 'Characters and look', C: Characters }, { id: 'audio', label: 'Voice and sound', C: Audio },
  { id: 'timeline', label: 'Timeline', C: Timeline }, { id: 'captions', label: 'Captions and text', C: Captions }, { id: 'export', label: 'Export', C: Export }, { id: 'history', label: 'History', C: History },
];

function todoText(p: Project): string {
  const t = p.todo;
  if (!t) return '';
  const parts = [t.voices && plural(t.voices, 'voice recording'), t.characters && plural(t.characters, 'character picture'), t.pictures && plural(t.pictures, 'picture'), t.aiClips && plural(t.aiClips, 'AI clip'), t.moves && plural(t.moves, 'camera move'), t.own && plural(t.own, 'own clip')].filter(Boolean);
  return parts.length ? `Still to make: ${parts.join(', ')}.` : '';
}

function ProductionPanel({ project, reload }: { project: Project; reload: () => Promise<void> }) {
  const { jobs, system } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const pr = project.production;
  const running = isProducing(project);
  useTick(running);
  const job = jobs.active.find((j) => j.project === project.id && j.state === 'running') || jobs.active.find((j) => j.project === project.id);
  const go = (body: object = {}) => run('go', async () => { await api.post(`/api/projects/${project.id}/produce`, body); await reload(); });
  const plan = project.plan;
  if (running && pr) {
    const used = Date.now() - pr.startedAt;
    const left = pr.estimate ? pr.estimate - used / 1000 : null;
    return (
      <section className="prod card" aria-label="Production">
        <div className="row between wrap"><div><strong>{STAGE_LABEL[pr.stage] || 'Starting'}</strong><p className="muted small">{elapsed(used)} so far{left && left > 60 ? `, ${approx(left)} left` : ''}. You can close this page.</p></div>
          <Button icon="stop" busy={busy === 'stop'} onClick={() => void run('stop', async () => { await api.post(`/api/projects/${project.id}/cancel`); await reload(); })}>Stop</Button></div>
        <ol className="stepper">{pr.stages.map((s, i) => <li key={s} className={i < pr.stageIndex ? 'done' : i === pr.stageIndex ? 'now' : ''}><span className="n">{i < pr.stageIndex ? <Icon name="check" size={12} /> : i + 1}</span>{STAGE_LABEL[s] || s}</li>)}</ol>
        {job && <div className="stack"><Progress pct={job.pct} label={job.label} /><p className="muted small">{job.label}: {job.state === 'queued' ? job.waiting || 'waiting' : job.message}</p></div>}
        {!!pr.failed?.length && <Notice tone="warn">{pr.failed.map((f) => `Scene ${f.index}: ${f.message}`).join(' ')} The other scenes go on.</Notice>}
      </section>
    );
  }
  const kinds = new Set(plan?.scenes.map((s) => s.visualKind));
  const reason = firstReason(gates.tts, gates.render, kinds.has('ai-video') && gates.textVideo, kinds.has('photo-video') && gates.pictureVideo, kinds.has('camera-move') && firstReason(gates.image, gates.motion), project.brief.captions && gates.captions);
  const left = todoText(project);
  const state = pr?.state;
  const writing = jobs.active.find((j) => j.project === project.id && j.kind === 'plan');
  const label = !plan ? 'Make the whole video' : state === 'cancelled' || state === 'interrupted' || state === 'partial' || state === 'failed' ? 'Continue' : left ? 'Make the video' : project.renders.length ? 'Export again' : 'Export the video';
  return (
    <section className="prod card" aria-label="Production">
      {writing ? <div className="stack"><strong>Writing the script</strong><Progress pct={writing.pct} label="Writing the script" /><p className="muted small">{writing.state === 'queued' ? writing.waiting : writing.message}</p></div> : (
        <div className="row between wrap">
          <div className="grow">
            <strong>{!plan ? 'No script yet' : left ? (project.renders.length ? 'There are changes to make' : 'Ready to make') : project.renders.length ? 'Your video is ready' : 'Every scene is ready'}</strong>
            <p className="muted small">{!plan ? 'Write the script first, or let the studio make everything.' : left ? `${left} ${project.todo ? `${approx(project.todo.seconds).replace(/^a/, 'A')}${system?.capabilities.video.measured ? '' : ' (first guess)'}.` : ''}` : project.renders.length ? 'You find it under Export.' : 'Export takes about a minute.'}</p>
          </div>
          <div className="row wrap">
            {!plan && <Button icon="text" busy={busy === 'plan'} onClick={() => void run('plan', () => api.post(`/api/projects/${project.id}/plan`, {}))}>Write the script</Button>}
            {project.renders.length > 0 && !left ? <Button variant="primary" icon="play" onClick={() => navigate(`/p/${project.id}/export`)}>Watch it</Button>
              : <Button variant="primary" icon="film" busy={busy === 'go'} reason={reason} onClick={() => void go()}>{label}</Button>}
          </div>
        </div>
      )}
      {!writing && <Reason>{reason}</Reason>}
      {state === 'partial' && <Notice tone="warn" title={pr!.message}>{pr!.failed?.map((f) => <span key={f.sceneId} className="block">Scene {f.index}: {f.message}</span>)}</Notice>}
      {state === 'failed' && <Notice tone="fail" title="It stopped with an error">{pr!.error} Finished work is kept.</Notice>}
      {state === 'interrupted' && <Notice tone="warn">{pr!.message}</Notice>}
      {state === 'cancelled' && left && <Notice>Stopped. Finished work is kept, also the finished passes of a clip.</Notice>}
    </section>
  );
}

export default function ProjectPage({ id, tab }: { id: string; tab: string }) {
  const { options } = useStudio();
  const { project, error, reload } = useProject(id);
  if (error && !project) return <div className="page"><Notice tone="fail" title="This project cannot be opened" action={<a className="btn sm" href="#/projects">All projects</a>}>{error}</Notice></div>;
  if (!project) return <div className="page"><p className="muted">Loading</p></div>;
  const cur = TABS.find((t) => t.id === tab) || TABS[0];
  const plan = project.plan;
  const mode = options?.modes.find((m) => m.id === project.brief.mode)?.name;
  const open = plan || cur.id === 'history' || cur.id === 'script';
  return (
    <div className="page wide">
      <header className="proj-head">
        <a className="back" href="#/projects">All projects</a>
        <h1>{plan?.title || project.brief.idea.slice(0, 80)}</h1>
        <div className="row wrap tight">{mode && <Chip>{mode}</Chip>}{plan && <Chip>{plural(plan.scenes.length, 'scene')}</Chip>}{project.timeline && <Chip>{fmtTime(project.timeline.duration)}</Chip>}{plan?.planner === 'template' && <Chip tone="warn" title="Written by a fixed template, not by the AI writer">Template script</Chip>}</div>
      </header>
      <ProductionPanel project={project} reload={reload} />
      <nav className="tabs" aria-label="Project">{TABS.map((t) => <a key={t.id} href={`#/p/${id}/${t.id}`} className={t.id === cur.id ? 'on' : ''} aria-current={t.id === cur.id ? 'page' : undefined}>{t.label}</a>)}</nav>
      <Suspense fallback={<p className="muted">Loading</p>}>{open ? <cur.C project={project} reload={reload} /> : <p className="muted">This opens as soon as there is a script.</p>}</Suspense>
    </div>
  );
}
