import { lazy, Suspense } from 'react';
import { api } from './api';
import { navigate, useAction, useGates, useProject, useStudio, firstReason } from './core';
import { Button, Card, Chip, Empty, Notice, Progress, Reason, fmtSecs, title as titleCase, useTick } from './ui';
import { PRODUCING_REASON, STAGE_LABEL, isProducing } from './tabs/common';
import type { Project } from './types';

const Storyboard = lazy(() => import('./tabs/Storyboard'));
const Characters = lazy(() => import('./tabs/Characters'));
const Images = lazy(() => import('./tabs/Images'));
const Camera = lazy(() => import('./tabs/Camera'));
const Audio = lazy(() => import('./tabs/Audio'));
const Timeline = lazy(() => import('./tabs/Timeline'));
const Render = lazy(() => import('./tabs/Render'));
const Quality = lazy(() => import('./tabs/Quality'));
const History = lazy(() => import('./tabs/History'));

const TABS = [
  { id: 'storyboard', label: 'Storyboard', C: Storyboard }, { id: 'characters', label: 'Characters', C: Characters }, { id: 'images', label: 'Images', C: Images },
  { id: 'camera', label: 'Camera', C: Camera }, { id: 'audio', label: 'Audio', C: Audio }, { id: 'timeline', label: 'Timeline', C: Timeline },
  { id: 'render', label: 'Render', C: Render }, { id: 'quality', label: 'Quality', C: Quality }, { id: 'history', label: 'History', C: History },
];

function ProductionPanel({ project, reload }: { project: Project; reload: () => Promise<void> }) {
  const { jobs } = useStudio();
  const { busy, run } = useAction();
  const gates = useGates();
  const pr = project.production;
  const running = isProducing(project);
  useTick(running);
  const job = jobs.active.find((j) => j.project === project.id && j.state === 'running');
  const produceReason = firstReason(gates.runtime, gates.image, gates.motion, gates.tts, gates.render, gates.qc);
  const start = () => run('produce', async () => { await api.post(`/api/projects/${project.id}/produce`, { planner: 'auto' }); await reload(); });
  const cancel = () => run('cancel', async () => { await api.post(`/api/projects/${project.id}/cancel`); await reload(); }, 'Cancelling…');
  const stages = pr?.stages || ['plan', 'characters', 'images', 'inspect', 'voices', 'motion', 'sound', 'render', 'check'];

  if (running && pr) {
    const elapsed = Math.round((Date.now() - pr.startedAt) / 1000);
    return (
      <Card className="prod">
        <div className="row between wrap">
          <div><strong>Producing</strong> <span className="muted small">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} elapsed</span></div>
          <Button small variant="danger" busy={busy === 'cancel'} onClick={() => void cancel()}>Cancel production</Button>
        </div>
        <ol className="stepper" aria-label="Production stages">
          {stages.map((s, i) => <li key={s} className={i < pr.stageIndex ? 'done' : i === pr.stageIndex ? 'now' : ''} aria-current={i === pr.stageIndex ? 'step' : undefined}><span className="n">{i < pr.stageIndex ? '✓' : i + 1}</span><span className="t">{STAGE_LABEL[s] || titleCase(s)}</span></li>)}
        </ol>
        <p className="muted small">{job ? `${job.label}: ${job.state === 'queued' ? job.waiting : job.message}` : pr.message}</p>
        {job?.state === 'running' && <Progress pct={job.pct} label={job.label} />}
      </Card>
    );
  }
  if (pr && (pr.state === 'failed' || pr.state === 'interrupted' || pr.state === 'cancelled')) {
    return (
      <Notice tone={pr.state === 'failed' ? 'fail' : 'warn'} title={pr.state === 'failed' ? 'Production stopped with an error' : pr.state === 'interrupted' ? 'Production was interrupted' : 'Production was cancelled'}
        action={<Button small variant="primary" busy={busy === 'produce'} reason={produceReason} onClick={() => void start()}>Resume</Button>}>
        {pr.error || pr.message} Finished pictures, voices and clips are kept; Resume continues from where it stopped.
      </Notice>
    );
  }
  return null;
}

export default function ProjectPage({ id, tab }: { id: string; tab: string }) {
  const { project, error, reload } = useProject(id);
  const { options } = useStudio();
  const { busy, run } = useAction();
  const gates = useGates();
  if (error && !project) return <div className="page"><Empty title="Project not found" action={<Button onClick={() => navigate('/projects')}>Back to projects</Button>}>{error}</Empty></div>;
  if (!project) return <div className="page"><p className="muted">Loading project…</p></div>;

  const cur = TABS.find((t) => t.id === tab) || TABS[0];
  const producing = isProducing(project);
  const modeName = options?.modes.find((m) => m.id === project.brief.mode)?.name || titleCase(project.brief.mode);
  const planLabel = project.plan ? (project.plan.planner === 'llm' ? 'Local language model' : 'Template planner (structure only)') : null;
  const produceReason = firstReason(producing && PRODUCING_REASON, gates.runtime, gates.image, gates.motion, gates.tts, gates.render, gates.qc);
  const planOnly = () => run('plan', async () => { await api.post(`/api/projects/${id}/plan`, { planner: 'auto' }); await reload(); });
  const produce = () => run('produce', async () => { await api.post(`/api/projects/${id}/produce`, { planner: 'auto' }); await reload(); });
  const renderCount = project.renders.length;

  return (
    <div className="page wide">
      <div className="proj-head">
        <a className="back" href="#/projects">← Projects</a>
        <h1>{project.plan?.title || project.brief.idea.slice(0, 80)}</h1>
        <div className="row wrap tight">
          <Chip tone={project.status === 'rendered' ? 'ok' : 'info'}>{project.status}</Chip>
          <Chip>{modeName}</Chip>
          {planLabel && <Chip tone={project.plan?.planner === 'llm' ? 'ok' : 'warn'} title={project.plan?.planner === 'template' ? 'Built from templates: structure only, no written script' : 'Script written by the local language model'}>{planLabel}</Chip>}
          {project.plan && <Chip>{project.plan.scenes.length} scenes</Chip>}
          {renderCount > 0 && <Chip tone="ok">{fmtSecs(project.renders[0].duration)} rendered</Chip>}
        </div>
        {project.plan?.logline && <p className="muted logline">{project.plan.logline}</p>}
      </div>

      <ProductionPanel project={project} reload={reload} />

      {!project.plan && !producing && (
        <Card title="No script yet">
          <p className="muted">“{project.brief.idea}”</p>
          <div className="row wrap">
            <Button variant="primary" icon="film" busy={busy === 'produce'} reason={produceReason} onClick={() => void produce()}>Produce full video</Button>
            <Button icon="edit" busy={busy === 'plan'} onClick={() => void planOnly()}>Write script &amp; storyboard only</Button>
          </div>
          <Reason>{produceReason}</Reason>
        </Card>
      )}
      {project.plan && !producing && project.production?.state !== 'failed' && project.production?.state !== 'interrupted' && project.production?.state !== 'cancelled' && (
        <div className="row wrap tight prod-actions">
          <Button variant="primary" icon="film" busy={busy === 'produce'} reason={produceReason} onClick={() => void produce()}>{project.status === 'rendered' ? 'Produce again (reuse finished assets)' : 'Produce / continue'}</Button>
          <span className="muted small">Only missing or changed pieces are generated.</span>
          <Reason>{produceReason}</Reason>
        </div>
      )}

      <div className="tabs" role="tablist" aria-label="Project sections">
        {TABS.map((t) => <a key={t.id} role="tab" aria-selected={t.id === cur.id} href={`#/p/${id}/${t.id}`} className={t.id === cur.id ? 'on' : ''}>{t.label}</a>)}
      </div>
      <div role="tabpanel" aria-label={cur.label}>
        <Suspense fallback={<p className="muted">Loading…</p>}>
          {project.plan || cur.id === 'history' ? <cur.C project={project} reload={reload} /> : <Empty title="Nothing here yet">Write the script and storyboard first.</Empty>}
        </Suspense>
      </div>
    </div>
  );
}
