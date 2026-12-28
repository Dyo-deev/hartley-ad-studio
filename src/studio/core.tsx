import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { api, ApiError } from './api';
import type { Job, Options, Project, SystemInfo, Usage } from './types';

// ------------------------------------------------------------------------------------------------ router
function subscribeHash(cb: () => void) { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb); }
export function useHash(): string { return useSyncExternalStore(subscribeHash, () => window.location.hash || '#/', () => '#/'); }
export function navigate(path: string) { window.location.hash = path.startsWith('#') ? path : `#${path}`; }

export type Route =
  | { name: 'create' }
  | { name: 'projects' }
  | { name: 'models' }
  | { name: 'system' }
  | { name: 'project'; id: string; tab: string };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
  if (parts[0] === 'p' && parts[1]) return { name: 'project', id: parts[1], tab: parts[2] || 'storyboard' };
  if (parts[0] === 'projects') return { name: 'projects' };
  if (parts[0] === 'models') return { name: 'models' };
  if (parts[0] === 'system') return { name: 'system' };
  return { name: 'create' };
}

// ------------------------------------------------------------------------------------------------ event bus (SSE)
type Handler = (data: any) => void; // eslint-disable-line @typescript-eslint/no-explicit-any
class Bus {
  private map = new Map<string, Set<Handler>>();
  on(ev: string, h: Handler) { if (!this.map.has(ev)) this.map.set(ev, new Set()); this.map.get(ev)!.add(h); return () => { this.map.get(ev)?.delete(h); }; }
  emit(ev: string, data: unknown) { this.map.get(ev)?.forEach((h) => h(data)); }
}

export function useBus(event: string, handler: Handler) {
  const { bus } = useStudio();
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => bus.on(event, (d) => ref.current(d)), [bus, event]);
}

// ------------------------------------------------------------------------------------------------ toasts & confirm
export interface ToastItem { id: number; kind: 'ok' | 'error' | 'info'; text: string }
export interface ConfirmOpts { title: string; body?: ReactNode; confirmLabel?: string; danger?: boolean }

// ------------------------------------------------------------------------------------------------ context
interface Ctx {
  boot: 'loading' | 'offline' | 'ready';
  bootError: string;
  system: SystemInfo | null;
  options: Options | null;
  usage: Usage | null;
  jobs: { active: Job[]; history: Job[] };
  sseOk: boolean;
  bus: Bus;
  toasts: ToastItem[];
  toast: (text: string, kind?: ToastItem['kind']) => void;
  dismissToast: (id: number) => void;
  confirm: (o: ConfirmOpts) => Promise<boolean>;
  confirmState: (ConfirmOpts & { resolve: (v: boolean) => void }) | null;
  retry: () => void;
  refreshSystem: () => Promise<void>;
}
const StudioCtx = createContext<Ctx | null>(null);
export function useStudio(): Ctx { const c = useContext(StudioCtx); if (!c) throw new Error('StudioProvider missing'); return c; }

export function StudioProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<Ctx['boot']>('loading');
  const [bootError, setBootError] = useState('');
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [options, setOptions] = useState<Options | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [jobs, setJobs] = useState<{ active: Job[]; history: Job[] }>({ active: [], history: [] });
  const [sseOk, setSseOk] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<Ctx['confirmState']>(null);
  const bus = useMemo(() => new Bus(), []);
  const toastId = useRef(0);

  const toast = useCallback((text: string, kind: ToastItem['kind'] = 'info') => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 9000 : 4500);
  }, []);
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setConfirmState({ ...o, resolve })), []);

  const refreshSystem = useCallback(async () => { setSystem(await api.get<SystemInfo>('/api/system')); }, []);

  const load = useCallback(async () => {
    setBoot('loading');
    try {
      const [sys, opts, jobsSnap] = await Promise.all([
        api.get<SystemInfo>('/api/system'), api.get<Options>('/api/options'),
        api.get<{ running: Job[]; queued: Job[]; history: Job[] }>('/api/jobs'),
      ]);
      setSystem(sys); setOptions(opts);
      setJobs({ active: [...jobsSnap.running, ...jobsSnap.queued], history: jobsSnap.history.slice(0, 40) });
      setBoot('ready');
    } catch (e) {
      setBootError(e instanceof ApiError ? e.message : String(e));
      setBoot('offline');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // live events
  useEffect(() => {
    if (boot !== 'ready') return undefined;
    const es = new EventSource('/api/events');
    const parse = (e: MessageEvent) => { try { return JSON.parse(e.data); } catch { return null; } };
    es.onopen = () => { setSseOk(true); };
    es.onerror = () => setSseOk(false);
    es.addEventListener('usage', (e) => { const d = parse(e as MessageEvent); if (d) { setUsage(d); bus.emit('usage', d); } });
    es.addEventListener('job', (e) => {
      const j = parse(e as MessageEvent) as Job | null;
      if (!j) return;
      setJobs((cur) => {
        const rest = cur.active.filter((x) => x.id !== j.id);
        if (j.state === 'running' || j.state === 'queued') return { active: [...rest, j].sort((a, b) => (a.state === b.state ? a.createdAt - b.createdAt : a.state === 'running' ? -1 : 1)), history: cur.history };
        return { active: rest, history: [j, ...cur.history.filter((x) => x.id !== j.id)].slice(0, 60) };
      });
      bus.emit('job', j);
    });
    for (const name of ['project', 'production', 'install', 'models']) es.addEventListener(name, (e) => { const d = parse(e as MessageEvent); bus.emit(name, d); });
    return () => es.close();
  }, [boot, bus]);

  // a dropped stream that comes back may have missed events: resync
  const wasDown = useRef(false);
  useEffect(() => {
    if (!sseOk) { wasDown.current = true; return; }
    if (wasDown.current && boot === 'ready') { wasDown.current = false; void api.get<{ running: Job[]; queued: Job[]; history: Job[] }>('/api/jobs').then((s) => setJobs({ active: [...s.running, ...s.queued], history: s.history.slice(0, 40) })).catch(() => {}); bus.emit('resync', null); }
  }, [sseOk, boot, bus]);

  const value: Ctx = { boot, bootError, system, options, usage, jobs, sseOk, bus, toasts, toast, dismissToast, confirm, confirmState, retry: () => void load(), refreshSystem };
  return <StudioCtx.Provider value={value}><div className="cu">{children}<ConfirmHost setState={setConfirmState} state={confirmState} /></div></StudioCtx.Provider>;
}

function ConfirmHost({ state, setState }: { state: Ctx['confirmState']; setState: (s: Ctx['confirmState']) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (state) ref.current?.focus(); }, [state]);
  useEffect(() => {
    if (!state) return undefined;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { state.resolve(false); setState(null); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [state, setState]);
  if (!state) return null;
  const done = (v: boolean) => { state.resolve(v); setState(null); };
  return (
    <div className="cu-modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) done(false); }}>
      <div className="cu-modal" role="alertdialog" aria-modal="true" aria-labelledby="cu-confirm-title">
        <h3 id="cu-confirm-title">{state.title}</h3>
        {state.body && <div className="cu-modal-body">{state.body}</div>}
        <div className="cu-modal-actions">
          <button className="btn" onClick={() => done(false)}>Cancel</button>
          <button ref={ref} className={`btn ${state.danger ? 'danger' : 'primary'}`} onClick={() => done(true)}>{state.confirmLabel || 'Confirm'}</button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ project hook
export function useProject(id: string) {
  const { bus } = useStudio();
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);

  const reload = useCallback(async () => {
    try { const p = await api.get<Project>(`/api/projects/${id}`); if (alive.current) { setProject(p); setError(''); } }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : String(e)); }
  }, [id]);
  const soon = useCallback(() => { clearTimeout(timer.current); timer.current = setTimeout(() => void reload(), 250); }, [reload]);

  useEffect(() => { alive.current = true; setProject(null); void reload(); return () => { alive.current = false; clearTimeout(timer.current); }; }, [id, reload]);
  useEffect(() => bus.on('project', (d: { id: string; deleted?: boolean }) => { if (d.id === id) { if (d.deleted) navigate('/projects'); else soon(); } }), [bus, id, soon]);
  useEffect(() => bus.on('production', (d: { id: string; state: string }) => { if (d.id === id) { soon(); } }), [bus, id, soon]);
  useEffect(() => bus.on('job', (j: Job) => { if (j.project === id && (j.state === 'done' || j.state === 'failed' || j.state === 'cancelled')) soon(); }), [bus, id, soon]);
  useEffect(() => bus.on('resync', () => void reload()), [bus, reload]);
  return { project, error, reload };
}

// ------------------------------------------------------------------------------------------------ helpers
/** Wraps an async action: busy flag, errors become toasts. */
export function useAction() {
  const { toast } = useStudio();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(async <T,>(key: string, fn: () => Promise<T>, okText?: string): Promise<T | undefined> => {
    setBusy(key);
    try { const r = await fn(); if (okText) toast(okText, 'ok'); return r; }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); return undefined; }
    finally { setBusy((b) => (b === key ? null : b)); }
  }, [toast]);
  return { busy, run };
}

/** Why an action cannot run right now, or null. */
export function useGates() {
  const { system, usage } = useStudio();
  const c = system?.capabilities;
  const need = (ok: boolean | undefined, what: string) => (ok ? null : `${what} Open Models to install it.`);
  return {
    runtime: c && !c.runtime.ok ? `The Python AI runtime is not ready (${c.runtime.detail}). Run npm run studio:setup.` : null,
    image: c ? (!c.runtime.ok ? `The Python AI runtime is not ready.` : need(c.image.available, 'The image models are not installed.')) : 'Engine not ready.',
    identity: c ? (!c.runtime.ok ? 'The Python AI runtime is not ready.' : need(c.image.identity, 'The face-identity models are not installed.')) : 'Engine not ready.',
    motion: c ? (!c.runtime.ok ? 'The Python AI runtime is not ready.' : need(c.motion.available, 'The depth model is not installed.')) : 'Engine not ready.',
    tts: c ? (!c.runtime.ok ? 'The Python AI runtime is not ready.' : need(c.tts.available, 'The Kokoro voice model is not installed.')) : 'Engine not ready.',
    render: c ? need(c.render.available, 'FFmpeg is not available.') : 'Engine not ready.',
    qc: c ? (!c.runtime.ok ? 'The Python AI runtime is not ready.' : need(c.qc.available, 'The face models are not installed.')) : 'Engine not ready.',
    busyJobs: usage?.scheduler.running.length ?? 0,
  };
}
export const firstReason = (...r: (string | null | false | undefined)[]) => r.find((x): x is string => !!x) || null;
