import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAssetUrl } from '../assetUrls';
import { STYLE_LABELS } from '../constants';
import type { Project } from '../types';
import { formatRelativeTime, getCurrentExportInfo, projectTitle } from '../utils';
import {
  IconAlert,
  IconBag,
  IconCheck,
  IconCopy,
  IconFolder,
  IconLock,
  IconPlus,
  IconSparkle,
  IconTrash,
  IconX,
} from './Icons';

function ProjectRow({
  project,
  isCurrent,
  busy,
  exporting,
  onOpen,
  onDuplicate,
  onDelete,
}: {
  project: Project;
  isCurrent: boolean;
  busy: boolean;
  exporting: boolean;
  onOpen: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const thumbUrl = useAssetUrl(project.id, project.product.photos[0]?.id);
  const exportedNow = getCurrentExportInfo(project);
  const disabled = busy || exporting;
  const meta = `${STYLE_LABELS[project.style]} · ${project.scenes.length || 0} scenes · ${project.timeline.length} clips`;

  return (
    <article className={`project-row ${isCurrent ? 'is-current' : ''}`}>
      <div className="project-main">
        <div className="project-thumb">
          {thumbUrl ? <img src={thumbUrl} alt="" /> : <IconBag size={24} />}
        </div>
        <div className="project-info">
          <div className="project-title-line">
            <button
              type="button"
              className="project-title-btn"
              onClick={() => onOpen(project.id)}
              disabled={disabled || isCurrent}
              title={isCurrent ? 'This project is open' : 'Open project'}
            >
              {projectTitle(project)}
            </button>
            {isCurrent ? <span className="chip chip-accent">Open now</span> : null}
          </div>
          <p className="project-meta">{meta}</p>
          <p className="project-meta subtle">
            Saved {formatRelativeTime(project.updatedAt)}
            {exportedNow ? (
              <span className="exported-tag">
                <IconCheck size={12} /> Exported
              </span>
            ) : project.exported ? (
              <span className="stale-tag">Edited since export</span>
            ) : (
              <span className="draft-tag">Draft</span>
            )}
          </p>
        </div>
      </div>

      <div className="project-actions">
        {confirmDelete ? (
          <div className="confirm-delete" role="group" aria-label="Confirm delete project">
            <span>Delete this project?</span>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => {
                setConfirmDelete(false);
                onDelete(project.id);
              }}
            >
              Delete
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <>
            {!isCurrent ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onOpen(project.id)}
                disabled={disabled}
              >
                Open
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm-icon"
              onClick={() => onDuplicate(project.id)}
              disabled={disabled}
              aria-label={`Duplicate ${projectTitle(project)}`}
              title="Duplicate project"
            >
              <IconCopy size={17} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm-icon danger-hover"
              onClick={() => setConfirmDelete(true)}
              disabled={disabled}
              aria-label={`Delete ${projectTitle(project)}`}
              title="Delete project"
            >
              <IconTrash size={17} />
            </button>
          </>
        )}
      </div>
    </article>
  );
}

export function HistoryDrawer({
  open,
  projects,
  currentId,
  busy,
  exporting,
  loadingSample,
  onCreateBlank,
  onCreateSample,
  onOpen,
  onDuplicate,
  onDelete,
  onClose,
}: {
  open: boolean;
  projects: Project[];
  currentId: string | null;
  busy: boolean;
  exporting: boolean;
  loadingSample: boolean;
  onCreateBlank: () => void;
  onCreateSample: () => void;
  onOpen: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;
  const disabled = busy || exporting;

  return createPortal(
    <div
      className="drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Project history">
        <header className="drawer-head">
          <div>
            <span className="eyebrow">Project history</span>
            <h2>Your ads</h2>
            <p className="muted small">Every project saves itself on this device.</p>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close project history">
            <IconX size={20} />
          </button>
        </header>

        <div className="drawer-top-actions">
          <button type="button" className="btn btn-primary" onClick={onCreateBlank} disabled={disabled || loadingSample}>
            <IconPlus size={18} /> New blank ad
          </button>
          <button type="button" className="btn btn-secondary" onClick={onCreateSample} disabled={disabled || loadingSample}>
            {loadingSample ? <span className="spinner" aria-hidden="true" /> : <IconSparkle size={17} />}
            {loadingSample ? 'Loading…' : 'Sample ad'}
          </button>
        </div>

        {exporting ? (
          <div className="callout warning drawer-callout">
            <IconAlert size={18} />
            <div>An export is running. Keep this tab open and wait for it to finish or cancel it before switching projects.</div>
          </div>
        ) : null}

        <div className="drawer-list">
          {projects.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon">
                <IconFolder size={26} />
              </span>
              <h3>No projects yet</h3>
              <p className="muted">Start from blank, or load the sample ad to see every step filled in.</p>
            </div>
          ) : (
            projects.map((project) => (
              <ProjectRow
                key={project.id}
                project={project}
                isCurrent={project.id === currentId}
                busy={busy}
                exporting={exporting}
                onOpen={onOpen}
                onDuplicate={onDuplicate}
                onDelete={onDelete}
              />
            ))
          )}
        </div>

        <footer className="drawer-foot">
          <IconLock size={14} /> Projects and media live only in this browser. Clearing site data removes them.
        </footer>
      </aside>
    </div>,
    document.body,
  );
}
