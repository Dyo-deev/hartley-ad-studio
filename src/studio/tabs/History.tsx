import { api } from '../api';
import { navigate, useAction, useStudio } from '../core';
import { Button, Card, Chip, fmtDate, title } from '../ui';
import type { TabProps } from './common';

export default function History({ project }: TabProps) {
  const { jobs, confirm } = useStudio();
  const { busy, run } = useAction();
  const mine = jobs.history.filter((j) => j.project === project.id).slice(0, 30);
  const events = [...project.history].reverse().slice(0, 120);
  const remove = async () => {
    if (!(await confirm({ title: 'Delete this project?', body: 'All its clips, voices and exports are removed from this computer. This cannot be undone.', confirmLabel: 'Delete project', danger: true }))) return;
    await run('del', async () => { await api.del(`/api/projects/${project.id}`); navigate('/projects'); }, 'Project deleted');
  };
  return (
    <div className="stack gap">
      <Card title="What happened"><ul className="list">{events.map((e, i) => <li key={i} className="list-row"><span className="muted small when">{fmtDate(e.at)}</span><div className="grow">{title(e.event)}{e.detail && <span className="muted small block">{e.detail}</span>}</div></li>)}</ul></Card>
      {mine.length > 0 && <Card title="Jobs since the engine started"><ul className="list">{mine.map((j) => <li key={j.id} className="list-row"><div className="grow">{j.label}{j.error && j.state === 'failed' && <span className="muted small block">{j.error}</span>}</div><Chip tone={j.state === 'done' ? 'ok' : j.state === 'failed' ? 'fail' : 'neutral'}>{j.state === 'done' ? 'Done' : j.state === 'failed' ? 'Failed' : 'Stopped'}</Chip></li>)}</ul></Card>}
      <Card title="Files"><p className="muted small">{project.sizeMB != null ? `This project uses ${project.sizeMB} MB. ` : ''}Started {fmtDate(project.createdAt)}.</p><Button variant="danger" icon="trash" busy={busy === 'del'} onClick={() => void remove()}>Delete project</Button></Card>
    </div>
  );
}
