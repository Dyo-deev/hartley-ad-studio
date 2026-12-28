import { useCallback, useEffect, useState } from 'react';
import { api, mediaUrl } from './api';
import { navigate, useAction, useBus, useStudio } from './core';
import { Button, Card, Chip, Empty, PageHead, ago, fmtSecs, title } from './ui';
import type { LibraryCharacter, ProjectSummary } from './types';

const STATUS_TONE: Record<string, 'ok' | 'info' | 'neutral'> = { rendered: 'ok', assembled: 'info', planned: 'info', draft: 'neutral' };

export default function Library() {
  const { confirm, options } = useStudio();
  const { busy, run } = useAction();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [chars, setChars] = useState<LibraryCharacter[] | null>(null);
  const load = useCallback(async () => {
    const [p, c] = await Promise.all([api.get<{ projects: ProjectSummary[] }>('/api/projects'), api.get<{ characters: LibraryCharacter[] }>('/api/library/characters')]);
    setProjects(p.projects); setChars(c.characters);
  }, []);
  useEffect(() => { void load().catch(() => {}); }, [load]);
  useBus('project', () => { void load().catch(() => {}); });

  const modeName = (id: string) => options?.modes.find((m) => m.id === id)?.name || title(id);
  const del = async (p: ProjectSummary) => {
    if (!(await confirm({ title: 'Delete this project?', body: <>“{p.title}” and all its pictures, audio and renders will be removed from this machine. This cannot be undone.</>, confirmLabel: 'Delete project', danger: true }))) return;
    await run(`del-${p.id}`, async () => { await api.del(`/api/projects/${p.id}`); await load(); }, 'Project deleted');
  };
  const delChar = async (c: LibraryCharacter) => {
    if (!(await confirm({ title: `Remove ${c.name} from the library?`, body: 'Videos that already use this character keep their own copy.', confirmLabel: 'Remove', danger: true }))) return;
    await run(`delc-${c.id}`, async () => { await api.del(`/api/library/characters/${c.id}`); await load(); }, 'Removed from library');
  };

  return (
    <div className="page">
      <PageHead title="Projects" sub="Every video you have started. Everything is stored on this machine." actions={<Button variant="primary" icon="plus" onClick={() => navigate('/')}>New video</Button>} />
      {projects === null ? <p className="muted">Loading…</p> : !projects.length ? (
        <Empty title="No projects yet" action={<Button variant="primary" onClick={() => navigate('/')}>Create your first video</Button>}>Your videos will appear here once you create one.</Empty>
      ) : (
        <div className="proj-grid">
          {projects.map((p) => (
            <article key={p.id} className="proj">
              <a className="proj-thumb" href={`#/p/${p.id}/storyboard`} aria-label={`Open ${p.title}`}>
                {p.thumbnail ? <img src={mediaUrl(p.id, p.thumbnail)} alt="" loading="lazy" /> : <span>No picture yet</span>}
                {p.render && <span className="proj-dur">{fmtSecs(p.render.duration)}</span>}
              </a>
              <div className="proj-body">
                <h3><a href={`#/p/${p.id}/storyboard`}>{p.title}</a></h3>
                <p className="muted small clamp2">{p.idea}</p>
                <div className="row wrap tight"><Chip tone={STATUS_TONE[p.status] || 'neutral'}>{p.status}</Chip><Chip>{modeName(p.mode)}</Chip>{p.scenes > 0 && <Chip>{p.scenes} scenes</Chip>}<span className="muted small">{ago(p.updatedAt)}</span></div>
                <div className="row tight">
                  <Button small variant="primary" onClick={() => navigate(`/p/${p.id}/storyboard`)}>Open</Button>
                  {p.render && <Button small onClick={() => navigate(`/p/${p.id}/render`)}>Video</Button>}
                  <Button small variant="ghost" icon="trash" busy={busy === `del-${p.id}`} onClick={() => void del(p)} aria-label={`Delete ${p.title}`}>Delete</Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <Card title="Character library" className="mt">
        <p className="muted small">Characters you save from a video keep their reference photo and face data, so you can reuse the same person in other videos. Add them from a project's Characters tab.</p>
        {chars === null ? <p className="muted">Loading…</p> : !chars.length ? <p className="muted">No saved characters yet.</p> : (
          <ul className="list">
            {chars.map((c) => (
              <li key={c.id} className="list-row">
                <img className="lib-thumb" src={`/libmedia/${c.id}/ref.png`} alt={`Reference photo of ${c.name}`} loading="lazy" />
                <div className="grow"><strong>{c.name}</strong> <span className="muted small">{c.role} · {c.gender} voice {c.voice}</span><p className="muted small clamp2">{c.appearance}{c.wardrobe ? `, ${c.wardrobe}` : ''}</p></div>
                <Chip tone={c.hasEmbedding ? 'ok' : 'warn'}>{c.hasEmbedding ? 'face data saved' : 'no face data'}</Chip>
                <Button small variant="ghost" icon="trash" busy={busy === `delc-${c.id}`} onClick={() => void delChar(c)} aria-label={`Remove ${c.name}`}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
