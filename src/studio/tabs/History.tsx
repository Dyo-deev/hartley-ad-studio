import { useNavigateAfterDelete } from './history-helpers';
import { Button, Card, Chip, fmtDate } from '../ui';
import { useStudio } from '../core';
import type { TabProps } from './common';

export default function History({ project }: TabProps) {
  const { jobs } = useStudio();
  const del = useNavigateAfterDelete(project);
  const mine = jobs.history.filter((j) => j.project === project.id).slice(0, 30);
  const events = [...project.history].reverse().slice(0, 120);
  return (
    <div className="stack gap">
      <Card title="Project history">
        {!events.length ? <p className="muted">Nothing recorded yet.</p> : (
          <ul className="list timeline-list">{events.map((e, i) => <li key={i} className="list-row"><span className="muted small when">{fmtDate(e.at)}</span><div className="grow"><strong>{e.event}</strong>{e.detail && <span className="muted small block">{e.detail}</span>}</div></li>)}</ul>
        )}
      </Card>
      <Card title="Jobs for this project (this session)">
        {!mine.length ? <p className="muted">No finished jobs in this session.</p> : (
          <ul className="list">{mine.map((j) => <li key={j.id} className="list-row"><div className="grow">{j.label}{j.error && <span className="muted small block">{j.error}</span>}</div><Chip tone={j.state === 'done' ? 'ok' : j.state === 'failed' ? 'fail' : 'neutral'}>{j.state}</Chip><span className="muted small">{j.finishedAt ? fmtDate(j.finishedAt) : ''}</span></li>)}</ul>
        )}
      </Card>
      <Card title="Project files">
        <p className="muted small">{project.sizeMB != null ? `${project.sizeMB} MB on disk. ` : ''}Created {fmtDate(project.createdAt)}.</p>
        <Button variant="danger" icon="trash" onClick={() => void del()}>Delete this project</Button>
      </Card>
    </div>
  );
}
