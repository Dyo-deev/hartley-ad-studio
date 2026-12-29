import { useCallback, useEffect, useState } from 'react';
import { api, mediaUrl } from './api';
import { useAction, useBus, useStudio } from './core';
import { Button, Chip, Empty, Icon, PageHead, ago, fmtTime, plural, type Tone } from './ui';
import type { ProjectSummary } from './types';

export function projectState(p: ProjectSummary): { tone: Tone; label: string } {
  if (p.production === 'running') return { tone: 'info', label: 'Being made' };
  if (p.production === 'interrupted' || p.production === 'cancelled') return { tone: 'warn', label: 'Paused' };
  if (p.production === 'failed' || p.production === 'partial') return { tone: 'fail', label: 'Needs attention' };
  if (p.render) return { tone: 'ok', label: 'Video ready' };
  return p.scenes ? { tone: 'neutral', label: 'Script ready' } : { tone: 'neutral', label: 'Started' };
}

/** The list of projects, kept fresh while something is being made. */
export function useProjects() {
  const [list, setList] = useState<ProjectSummary[] | null>(null);
  const load = useCallback(() => { void api.get<{ projects: ProjectSummary[] }>('/api/projects').then((r) => setList(r.projects)).catch(() => {}); }, []);
  useEffect(load, [load]);
  useBus('project', load);
  useBus('resync', load);
  return { list, load };
}

export function ProjectCard({ p, onDelete, deleting }: { p: ProjectSummary; onDelete?: () => void; deleting?: boolean }) {
  const st = projectState(p);
  const href = `#/p/${p.id}/${p.render ? 'export' : p.scenes ? 'scenes' : 'script'}`;
  return (
    <article className="proj">
      <a className="proj-thumb" href={href} aria-label={`Open ${p.title}`}>
        {p.thumbnail ? <img src={mediaUrl(p.id, p.thumbnail)} alt="" loading="lazy" /> : <Icon name="film" size={24} />}
        {p.render && <span className="proj-dur">{fmtTime(p.render.duration)}</span>}
      </a>
      <div className="proj-body">
        <h3 className="clamp2"><a href={href}>{p.title}</a></h3>
        <div className="row wrap tight"><Chip tone={st.tone}>{st.label}</Chip>{p.scenes > 0 && <span className="muted small">{plural(p.scenes, 'scene')}</span>}</div>
        <div className="row between tight"><span className="muted small">{ago(p.updatedAt)}</span>{onDelete && <Button small variant="ghost" icon="trash" busy={deleting} onClick={onDelete} aria-label={`Delete ${p.title}`} />}</div>
      </div>
    </article>
  );
}

export default function Projects() {
  const { confirm } = useStudio();
  const { busy, run } = useAction();
  const { list } = useProjects();
  const remove = async (p: ProjectSummary) => {
    if (!(await confirm({ title: `Delete "${p.title}"?`, body: 'All its clips, voices and exported videos are removed from this computer. This cannot be undone.', confirmLabel: 'Delete project', danger: true }))) return;
    await run(p.id, () => api.del(`/api/projects/${p.id}`), 'Project deleted');
  };
  return (
    <div className="page wide">
      <PageHead title="Projects" actions={<a className="btn primary" href="#/new"><Icon name="plus" size={17} /><span>New video</span></a>} />
      {!list ? <p className="muted">Loading</p> : !list.length ? <Empty title="No projects yet" action={<a className="btn primary" href="#/new">New video</a>}>A project holds the script, the scenes, the sound and the exported videos.</Empty> : (
        <div className="proj-grid">{list.map((p) => <ProjectCard key={p.id} p={p} deleting={busy === p.id} onDelete={() => void remove(p)} />)}</div>
      )}
    </div>
  );
}
