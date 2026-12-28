import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconAlert,
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconHistory,
  IconLock,
} from './components/Icons';
import { EditStep } from './components/EditStep';
import { ExportStep } from './components/ExportStep';
import { HistoryDrawer } from './components/HistoryDrawer';
import { Onboarding, Brand } from './components/Onboarding';
import { PresenterStep } from './components/PresenterStep';
import { ProductStep } from './components/ProductStep';
import { PromptsStep } from './components/PromptsStep';
import { ScriptStep } from './components/ScriptStep';
import { ToastHost, type ToastItem, type ToastKind } from './components/Toast';
import { getPresenter, getAllProjects, deleteProject, openDb, putProject, putPresenter, getMedia, putMedia } from './db';
import { revokeProjectURLs } from './assetUrls';
import { analyzeImage, looksLikeImage, MAX_PHOTO_BYTES } from './media';
import { createBlankProject, createSampleProject, installStarterPresenter } from './sample';
import { STEP_META, STEP_ORDER, STYLE_LABELS } from './constants';
import type { PresenterRecord, Project, StepId } from './types';
import {
  formatBytes,
  formatRelativeTime,
  friendlyStorageError,
  projectTitle,
  sortProjects,
  uid,
} from './utils';

type BootState = 'loading' | 'ready' | 'error';
type SaveStatus = 'saved' | 'saving' | 'error';

function SavePill({ status, lastSavedAt, saveError }: { status: SaveStatus; lastSavedAt: string | null; saveError: string }) {
  const label = status === 'saving' ? 'Saving…' : status === 'error' ? 'Not saved' : 'Saved';
  const title =
    status === 'saved'
      ? `Autosaved on this device ${formatRelativeTime(lastSavedAt).toLowerCase()}`
      : status === 'saving'
        ? 'Autosaving on this device…'
        : saveError;
  return (
    <span className={`save-pill save-${status}`} title={title} aria-live="polite">
      {status === 'saving' ? (
        <span className="spinner spinner-sm" aria-hidden="true" />
      ) : status === 'error' ? (
        <IconAlert size={13} />
      ) : (
        <IconCheck size={13} />
      )}
      <span className="save-label">{label}</span>
      {status === 'saved' && lastSavedAt ? <span className="save-time">{formatRelativeTime(lastSavedAt)}</span> : null}
    </span>
  );
}

export default function App() {
  const [bootState, setBootState] = useState<BootState>('loading');
  const [bootError, setBootError] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const projectRef = useRef<Project | null>(null);
  projectRef.current = project;
  const [presenter, setPresenter] = useState<PresenterRecord | null>(null);
  const [presenterUrl, setPresenterUrl] = useState<string | undefined>(undefined);
  const [step, setStep] = useState<StepId>('product');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [onboarding, setOnboarding] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [opBusy, setOpBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const timerRef = useRef<number | null>(null);
  const saveVersionRef = useRef(0);
  const toastTimers = useRef<Map<string, number>>(new Map());

  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = uid('toast');
    setToasts((current) => [...current.slice(-2), { id, message, kind }]);
    const timer = window.setTimeout(
      () => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
        toastTimers.current.delete(id);
      },
      kind === 'error' ? 6500 : 3800,
    );
    toastTimers.current.set(id, timer);
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimers.current.get(id);
    if (timer) window.clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  // Boot: open local storage, load projects, install the starter presenter once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await openDb();
        const [storedProjects, storedPresenter] = await Promise.all([getAllProjects(), getPresenter()]);
        let activePresenter = storedPresenter;
        if (!activePresenter) {
          activePresenter = await installStarterPresenter();
        }
        if (cancelled) return;
        setPresenter(activePresenter);
        const sorted = sortProjects(storedProjects);
        setProjects(sorted);
        let lastId: string | null = null;
        try {
          lastId = localStorage.getItem('hartley:lastProjectId');
        } catch {
          lastId = null;
        }
        const active = sorted.find((item) => item.id === lastId) ?? sorted[0] ?? null;
        if (active) {
          projectRef.current = active;
          setProject(active);
          setStep('product');
          setOnboarding(false);
        } else {
          setOnboarding(true);
        }
        setBootState('ready');
      } catch (error) {
        if (cancelled) return;
        setBootError(error instanceof Error ? error.message : friendlyStorageError(error));
        setBootState('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!presenter) {
      setPresenterUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(presenter.blob);
    setPresenterUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [presenter]);

  const saveSnapshot = useCallback(async (snapshot: Project, version: number) => {
    try {
      await putProject(snapshot);
      if (saveVersionRef.current === version) {
        setProjects((current) => sortProjects([snapshot, ...current.filter((item) => item.id !== snapshot.id)]));
        setSaveStatus('saved');
        setLastSavedAt(new Date().toISOString());
        setSaveError('');
      }
    } catch (error) {
      if (saveVersionRef.current === version) {
        setSaveStatus('error');
        setSaveError(friendlyStorageError(error));
      }
      throw error;
    }
  }, []);

  // Debounced autosave. Every project edit updates updatedAt through updateProject.
  useEffect(() => {
    if (!project) {
      setSaveStatus('saved');
      return;
    }
    const version = ++saveVersionRef.current;
    setSaveStatus('saving');
    const snapshot = project;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void saveSnapshot(snapshot, version).catch(() => undefined);
    }, 500);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [project, saveSnapshot]);

  // Best-effort save when the tab is hidden or closed (useful on iPhone Safari).
  useEffect(() => {
    const flushOnHide = () => {
      const active = projectRef.current;
      if (!active) return;
      void putProject(active).catch(() => undefined);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushOnHide();
    };
    window.addEventListener('pagehide', flushOnHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushOnHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const flushCurrent = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const current = projectRef.current;
    if (!current) return;
    const version = ++saveVersionRef.current;
    await saveSnapshot(current, version);
  }, [saveSnapshot]);

  const updateProject = useCallback((updater: (current: Project) => Project) => {
    setProject((previous) => {
      if (!previous) return previous;
      const next = updater(previous);
      if (next === previous) return previous;
      const stamped: Project = { ...next, updatedAt: new Date().toISOString() };
      projectRef.current = stamped;
      return stamped;
    });
  }, []);

  const activateProject = useCallback((next: Project | null, nextStep: StepId = 'product') => {
    projectRef.current = next;
    setProject(next);
    setStep(nextStep);
    setOnboarding(next === null);
    try {
      if (next) localStorage.setItem('hartley:lastProjectId', next.id);
      else localStorage.removeItem('hartley:lastProjectId');
    } catch {
      // localStorage can be disabled in strict private modes; IndexedDB still works.
    }
  }, []);

  const goTo = useCallback(
    (next: StepId) => {
      if (exporting) return;
      setStep(next);
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    },
    [exporting],
  );

  const handleStartBlank = useCallback(async () => {
    if (opBusy || loadingSample) return;
    setOpBusy(true);
    setSampleError(null);
    try {
      await flushCurrent();
      const blank = createBlankProject();
      await putProject(blank);
      setProjects((current) => sortProjects([blank, ...current.filter((item) => item.id !== blank.id)]));
      activateProject(blank, 'product');
      setHistoryOpen(false);
      setLastSavedAt(blank.updatedAt);
      notify('New blank project created. Add your real product photos and facts.', 'info');
    } catch (error) {
      const message = error instanceof Error ? error.message : friendlyStorageError(error);
      notify(message, 'error');
    } finally {
      setOpBusy(false);
    }
  }, [activateProject, flushCurrent, loadingSample, notify, opBusy]);

  const handleStartSample = useCallback(async () => {
    if (opBusy || loadingSample) return;
    setLoadingSample(true);
    setSampleError(null);
    try {
      await flushCurrent();
    } catch {
      setLoadingSample(false);
      notify('Save or free some storage before loading another project.', 'error');
      return;
    }
    try {
      const sample = await createSampleProject();
      await putProject(sample);
      setProjects((current) => sortProjects([sample, ...current.filter((item) => item.id !== sample.id)]));
      const previousId = projectRef.current?.id;
      activateProject(sample, 'product');
      if (previousId && previousId !== sample.id) revokeProjectURLs(previousId);
      setHistoryOpen(false);
      setLastSavedAt(sample.updatedAt);
      notify('Sample ad loaded. Every step is filled in — try the live preview and export.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The sample ad could not be created. Check your connection, then try again.';
      setSampleError(message);
      notify(message, 'error');
    } finally {
      setLoadingSample(false);
    }
  }, [activateProject, flushCurrent, loadingSample, notify, opBusy]);

  const handleOpenProject = useCallback(
    async (id: string) => {
      if (opBusy || exporting) return;
      if (projectRef.current?.id === id) {
        setHistoryOpen(false);
        return;
      }
      setOpBusy(true);
      try {
        await flushCurrent();
        const target = projects.find((item) => item.id === id);
        if (!target) throw new Error('That project could not be found. Reload the page, then try again.');
        const previousId = projectRef.current?.id;
        activateProject(target, 'product');
        if (previousId && previousId !== target.id) revokeProjectURLs(previousId);
        setHistoryOpen(false);
        setLastSavedAt(target.updatedAt);
        notify(`Opened “${projectTitle(target)}”.`, 'info');
      } catch (error) {
        notify(error instanceof Error ? error.message : friendlyStorageError(error), 'error');
      } finally {
        setOpBusy(false);
      }
    },
    [activateProject, exporting, flushCurrent, notify, opBusy, projects],
  );

  const handleDuplicateProject = useCallback(
    async (id: string) => {
      if (opBusy || exporting) return;
      setOpBusy(true);
      const newId = uid('project');
      try {
        await flushCurrent();
        const source = projectRef.current?.id === id ? projectRef.current : projects.find((item) => item.id === id);
        if (!source) throw new Error('That project could not be found.');
        const assetIds = new Set<string>();
        source.product.photos.forEach((photo) => assetIds.add(photo.id));
        source.product.realFootage.forEach((asset) => {
          assetIds.add(asset.id);
          if (asset.posterId) assetIds.add(asset.posterId);
        });
        source.timeline.forEach((item) => {
          assetIds.add(item.assetId);
          if (item.posterId) assetIds.add(item.posterId);
        });
        if (source.music) assetIds.add(source.music.assetId);

        for (const assetId of assetIds) {
          const record = await getMedia(source.id, assetId);
          if (record) await putMedia(newId, assetId, record.blob, record.name, record.mime);
        }
        const now = new Date().toISOString();
        const clone: Project = {
          ...source,
          id: newId,
          createdAt: now,
          updatedAt: now,
          exported: null,
          product: {
            ...source.product,
            features: [...source.product.features],
            photos: source.product.photos.map((photo) => ({ ...photo })),
            realFootage: source.product.realFootage.map((asset) => ({ ...asset })),
          },
          scenes: source.scenes.map((scene) => ({ ...scene })),
          timeline: source.timeline.map((item) => ({ ...item })),
          music: source.music ? { ...source.music } : null,
          design: { ...source.design },
        };
        await putProject(clone);
        setProjects((current) => sortProjects([clone, ...current.filter((item) => item.id !== clone.id)]));
        setSaveStatus('saved');
        notify(`Duplicated “${projectTitle(clone)}”. Open it from project history.`, 'success');
      } catch (error) {
        try {
          await deleteProject(newId);
        } catch {
          // No partial copy was stored.
        }
        notify(error instanceof Error ? error.message : friendlyStorageError(error), 'error');
      } finally {
        setOpBusy(false);
      }
    },
    [exporting, flushCurrent, notify, opBusy, projects],
  );

  const handleDeleteProject = useCallback(
    async (id: string) => {
      if (opBusy || exporting) return;
      setOpBusy(true);
      try {
        const wasCurrent = projectRef.current?.id === id;
        if (wasCurrent) {
          if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          saveVersionRef.current += 1; // Stop a pending save from re-creating the project.
        }
        await deleteProject(id);
        revokeProjectURLs(id);
        const remaining = sortProjects(projects.filter((item) => item.id !== id));
        setProjects(remaining);
        if (wasCurrent) {
          const next = remaining[0] ?? null;
          activateProject(next, 'product');
          setLastSavedAt(next?.updatedAt ?? null);
          setHistoryOpen(false);
        }
        notify('Project deleted from this device.', 'info');
      } catch (error) {
        notify(friendlyStorageError(error), 'error');
      } finally {
        setOpBusy(false);
      }
    },
    [activateProject, exporting, notify, opBusy, projects],
  );

  const replacePresenter = useCallback(
    async (file: File) => {
      if (!looksLikeImage(file)) {
        throw new Error('That file is not an image. Choose a JPG, PNG or WebP portrait.');
      }
      if (file.size > MAX_PHOTO_BYTES) {
        throw new Error(`That image is ${formatBytes(file.size)}. Use an image of 15 MB or smaller.`);
      }
      let meta: { width: number; height: number };
      try {
        meta = await analyzeImage(file);
      } catch (error) {
        throw new Error(error instanceof Error ? error.message : 'That image could not be opened.');
      }
      const record: PresenterRecord = {
        id: 'hartley',
        blob: file,
        name: file.name || 'hartley-reference.jpg',
        mime: file.type || 'image/jpeg',
        size: file.size,
        width: meta.width,
        height: meta.height,
        updatedAt: new Date().toISOString(),
        source: 'upload',
      };
      try {
        await putPresenter(record);
      } catch (error) {
        throw new Error(friendlyStorageError(error));
      }
      setPresenter(record);
      notify("Hartley's reference is saved on this device and will be reused in every project.", 'success');
    },
    [notify],
  );

  const retrySave = useCallback(async () => {
    try {
      await flushCurrent();
      notify('Project saved on this device.', 'success');
    } catch {
      notify('Still could not save. Free some device storage, then try again.', 'error');
    }
  }, [flushCurrent, notify]);

  if (bootState === 'loading') {
    return (
      <div className="boot-screen">
        <Brand />
        <span className="spinner spinner-lg" aria-hidden="true" />
        <p className="muted">Opening your studio…</p>
      </div>
    );
  }

  if (bootState === 'error') {
    return (
      <div className="boot-screen boot-error">
        <Brand />
        <span className="boot-error-icon">
          <IconAlert size={30} />
        </span>
        <h1>Local storage could not start</h1>
        <p className="muted">
          Hartley Ad Studio keeps projects and media in this browser. Turn off private browsing for this site, allow site data, then reload.
        </p>
        <p className="boot-error-detail">{bootError}</p>
        <button type="button" className="btn btn-primary btn-lg" onClick={() => window.location.reload()}>
          Reload the studio
        </button>
      </div>
    );
  }

  if (onboarding || !project) {
    return (
      <>
        <Onboarding
          loadingSample={loadingSample}
          sampleError={sampleError}
          onStartSample={() => void handleStartSample()}
          onStartBlank={() => void handleStartBlank()}
        />
        <ToastHost toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const stepIndex = STEP_ORDER.indexOf(step);
  const meta = STEP_META[step];
  const previousStep = stepIndex > 0 ? STEP_ORDER[stepIndex - 1] : null;
  const nextStep = stepIndex < STEP_ORDER.length - 1 ? STEP_ORDER[stepIndex + 1] : null;
  const navDisabled = exporting || opBusy;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <div className="side-project">
          <span className="side-label">Current project</span>
          <strong title={projectTitle(project)}>{projectTitle(project)}</strong>
          <span className="side-project-meta">
            {STYLE_LABELS[project.style]} · {project.scenes.length} scenes · {project.timeline.length} clips
          </span>
        </div>

        <nav className="side-steps" aria-label="Ad steps">
          {STEP_ORDER.map((id, index) => (
            <button
              key={id}
              type="button"
              className={`side-step ${step === id ? 'is-active' : ''}`}
              aria-current={step === id ? 'step' : undefined}
              disabled={navDisabled && id !== step}
              onClick={() => goTo(id)}
            >
              <span className="side-step-num">{index + 1}</span>
              <span className="side-step-label">{STEP_META[id].label}</span>
              {step === id ? <span className="side-step-dot" aria-hidden="true" /> : null}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <button type="button" className="btn btn-secondary side-history-btn" onClick={() => setHistoryOpen(true)}>
            <IconHistory size={18} />
            <span>Project history</span>
            <span className="count-badge">{projects.length}</span>
          </button>
          <div className="privacy-note">
            <IconLock size={14} />
            <span>Private by design. Projects and media stay in this browser.</span>
          </div>
        </div>
      </aside>

      <div className="mobile-header">
        <div className="mobile-top">
          <Brand compact />
          <div className="mobile-top-right">
            <SavePill status={saveStatus} lastSavedAt={lastSavedAt} saveError={saveError} />
            <button
              type="button"
              className="btn btn-secondary mobile-history-btn"
              onClick={() => setHistoryOpen(true)}
              aria-label={`Open project history, ${projects.length} saved project${projects.length === 1 ? '' : 's'}`}
            >
              <IconHistory size={18} />
              <span className="count-badge">{projects.length}</span>
            </button>
          </div>
        </div>
        <nav className="mobile-steps" aria-label="Ad steps">
          {STEP_ORDER.map((id, index) => (
            <button
              key={id}
              type="button"
              className={`m-step ${step === id ? 'is-active' : ''}`}
              aria-current={step === id ? 'step' : undefined}
              disabled={navDisabled && id !== step}
              onClick={() => goTo(id)}
            >
              <span className="m-step-num">{index + 1}</span>
              {STEP_META[id].shortLabel}
            </button>
          ))}
        </nav>
      </div>

      <main className="main">
        <div className="main-inner">
          <header className="page-head">
            <div className="page-head-copy">
              <span className="eyebrow">
                Step {stepIndex + 1} of 6 · {meta.eyebrow}
              </span>
              <h1>{meta.title}</h1>
              <p className="page-sub">{meta.subtitle}</p>
            </div>
            <div className="page-head-side">
              <SavePill status={saveStatus} lastSavedAt={lastSavedAt} saveError={saveError} />
            </div>
          </header>

          {saveStatus === 'error' ? (
            <div className="callout danger save-error" role="alert">
              <IconAlert size={19} />
              <div>
                <strong>Autosave stopped.</strong> {saveError || 'Your latest changes are not saved yet.'}
                <button type="button" className="btn btn-secondary btn-sm callout-action" onClick={() => void retrySave()}>
                  Try saving again
                </button>
              </div>
            </div>
          ) : null}

          <div className="step-body" key={`${project.id}:${step}`}>
            {step === 'product' ? <ProductStep project={project} updateProject={updateProject} notify={notify} /> : null}
            {step === 'presenter' ? (
              <PresenterStep presenter={presenter} presenterUrl={presenterUrl} onReplace={replacePresenter} />
            ) : null}
            {step === 'script' ? (
              <ScriptStep project={project} presenter={presenter} updateProject={updateProject} notify={notify} goTo={goTo} />
            ) : null}
            {step === 'prompts' ? (
              <PromptsStep project={project} presenter={presenter} presenterUrl={presenterUrl} notify={notify} goTo={goTo} />
            ) : null}
            {step === 'edit' ? <EditStep project={project} updateProject={updateProject} notify={notify} goTo={goTo} /> : null}
            {step === 'check' ? (
              <ExportStep
                project={project}
                presenter={presenter}
                updateProject={updateProject}
                notify={notify}
                goTo={goTo}
                onExportingChange={setExporting}
              />
            ) : null}
          </div>
        </div>
      </main>

      <div className="bottom-nav">
        <div className="bottom-nav-inner">
          {step === 'check' ? (
            <>
              <button type="button" className="btn btn-ghost btn-nav" onClick={() => goTo('edit')} disabled={navDisabled}>
                <IconArrowLeft size={19} /> Back to edit
              </button>
              <span className="bottom-nav-note">
                {exporting ? 'Export in progress — keep this tab open' : 'Encoding runs on this device'}
              </span>
            </>
          ) : (
            <>
              {previousStep ? (
                <button type="button" className="btn btn-ghost btn-nav" onClick={() => goTo(previousStep)} disabled={navDisabled}>
                  <IconArrowLeft size={19} /> Back
                </button>
              ) : (
                <span className="bottom-nav-spacer" aria-hidden="true" />
              )}
              <span className="bottom-nav-note">Step {stepIndex + 1} of 6</span>
              {nextStep ? (
                <button
                  type="button"
                  className="btn btn-primary btn-nav-next"
                  onClick={() => goTo(nextStep)}
                  disabled={navDisabled}
                >
                  {nextStep === 'check' ? 'Final check' : `Next: ${STEP_META[nextStep].label}`}
                  <IconArrowRight size={19} />
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>

      <HistoryDrawer
        open={historyOpen}
        projects={projects}
        currentId={project.id}
        busy={opBusy || loadingSample}
        exporting={exporting}
        loadingSample={loadingSample}
        onCreateBlank={() => void handleStartBlank()}
        onCreateSample={() => void handleStartSample()}
        onOpen={(id) => void handleOpenProject(id)}
        onDuplicate={(id) => void handleDuplicateProject(id)}
        onDelete={(id) => void handleDeleteProject(id)}
        onClose={() => setHistoryOpen(false)}
      />

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
