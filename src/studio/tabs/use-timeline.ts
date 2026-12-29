import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAction } from '../core';
import type { Project, Timeline } from '../types';
import { cloneTl, relayout } from './timeline-lib';

/** A working copy of the project's timeline: edits redraw at once and are stored with save(). */
export function useTimelineDraft(project: Project, reload: () => Promise<void>) {
  const { busy, run } = useAction();
  const server = project.timeline!;
  const [draft, setDraft] = useState<Timeline>(() => relayout(cloneTl(server)));
  const [dirty, setDirty] = useState(false);
  const [base, setBase] = useState(server);
  useEffect(() => { if (server !== base) { setBase(server); if (!dirty) setDraft(relayout(cloneTl(server))); } }, [server, base, dirty]);
  const edit = (fn: (t: Timeline) => void) => { setDraft((d) => { const n = cloneTl(d); fn(n); return relayout(n); }); setDirty(true); };
  const save = () => run('save', async () => { const r = await api.put<Timeline>(`/api/projects/${project.id}/timeline`, draft); setDraft(relayout(cloneTl(r))); setDirty(false); await reload(); }, 'Saved. You see it in the next export.');
  const revert = () => { setDraft(relayout(cloneTl(server))); setDirty(false); };
  const rebuild = () => run('build', async () => { await api.post(`/api/projects/${project.id}/assemble`, {}); setDirty(false); await reload(); });
  return { draft, dirty, edit, save, revert, rebuild, busy };
}
