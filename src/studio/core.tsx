import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { api, ApiError } from './api';
import type { Asset, Job, Options, Project, SystemInfo, Usage } from './types';

// ------------------------------------------------------------------------------------------------ router
function subscribeHash(cb: () => void) { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb); }
export function useHash(): string { return useSyncExternalStore(subscribeHash, () => window.location.hash || '#/', () => '#/'); }
export function navigate(path: string) { window.location.hash = path.startsWith('#') ? path : `#${path}`; }

const PAGES = ['new', 'text-to-video', 'image-to-video', 'projects', 'library', 'models', 'settings'] as const;
export type Page = 'home' | 'project' | (typeof PAGES)[number];
export interface Route { page: Page; id: string; tab: string; query: URLSearchParams }

export function parseRoute(hash: string): Route {
  const [path, q = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  const query = new URLSearchParams(q);
  if (parts[0] === 'p' && parts[1]) return { page: 'project', id: parts[1], tab: parts[2] || 'script', query };
  if (parts[0] === 'system') return { page: 'settings', id: '', tab: '', query };
  const page = PAGES.find((x) => x === parts[0]);
  return { page: page || 'home', id: '', tab: parts[1] || '', query };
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
  /** The media library, newest first, kept up to date by events. */
  assets: Asset[];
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
  const [assets, setAssets] = useState<Asset[]>([]);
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
      const [sys, opts, jobsSnap, lib] = await Promise.all([
        api.get<SystemInfo>('/api/system'), api.get<Options>('/api/options'),
        api.get<{ running: Job[]; queued: Job[]; history: Job[] }>('/api/jobs'), api.get<{ assets: Asset[] }>('/api/assets'),
      ]);
      setSystem(sys); setOptions(opts); setAssets(lib.assets);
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
    es.addEventListener('asset', (e) => {
      const a = parse(e as MessageEvent) as (Asset & { deleted?: boolean }) | null;
      if (!a) return;
      setAssets((cur) => (a.deleted ? cur.filter((x) => x.id !== a.id) : cur.some((x) => x.id === a.id) ? cur.map((x) => (x.id === a.id ? a : x)) : [a, ...cur]));
      bus.emit('asset', a);
    });
    es.addEventListener('system', () => void refreshSystem().catch(() => {}));
    for (const name of ['project', 'production', 'install', 'models']) es.addEventListener(name, (e) => { const d = parse(e as MessageEvent); bus.emit(name, d); });
    return () => es.close();
  }, [boot, bus, refreshSystem]);

  // a dropped stream that comes back may have missed events: resync
  const wasDown = useRef(false);
  useEffect(() => {
    if (!sseOk) { wasDown.current = true; return; }
    if (wasDown.current && boot === 'ready') { wasDown.current = false; void api.get<{ running: Job[]; queued: Job[]; history: Job[] }>('/api/jobs').then((s) => setJobs({ active: [...s.running, ...s.queued], history: s.history.slice(0, 40) })).catch(() => {}); void api.get<{ assets: Asset[] }>('/api/assets').then((r) => setAssets(r.assets)).catch(() => {}); bus.emit('resync', null); }
  }, [sseOk, boot, bus]);

  const value: Ctx = { boot, bootError, system, options, usage, jobs, assets, sseOk, bus, toasts, toast, dismissToast, confirm, confirmState, retry: () => void load(), refreshSystem };
  return <StudioCtx.Provider value={value}><div className="cu">{children}<ConfirmHost setState={setConfirmState} state={confirmState} /></div></StudioCtx.Provider>;
}

function ConfirmHost({ state, setState }: { state: Ctx['confirmState']; setState: (s: Ctx['confirmState']) => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  // a real dialog, because the question can come up while another window is open
  useEffect(() => { if (!state) return; box.current?.showModal(); (state.danger ? no : yes).current?.focus(); }, [state]);
  if (!state) return null;
  const done = (v: boolean) => { state.resolve(v); setState(null); };
  return (
    <dialog ref={box} className="dlg ask" role="alertdialog" aria-labelledby="cu-confirm-title" onCancel={(e) => { e.preventDefault(); done(false); }} onMouseDown={(e) => { if (e.target === e.currentTarget) done(false); }}>
      <div className="dlg-in">
        <h3 id="cu-confirm-title">{state.title}</h3>
        {state.body && <div className="ask-body">{state.body}</div>}
        <div className="row end wrap">
          <button ref={no} className="btn" onClick={() => done(false)}>Cancel</button>
          <button ref={yes} className={`btn ${state.danger ? 'danger' : 'primary'}`} onClick={() => done(true)}>{state.confirmLabel || 'Confirm'}</button>
        </div>
      </div>
    </dialog>
  );
}

// ------------------------------------------------------------------------------------------------ project hook
/** Keep the old objects wherever nothing changed. Forms reset when their data changes, so news about one scene must not look like news about all. */
function share<T>(old: unknown, now: T): T {
  if (Object.is(old, now) || !now || typeof now !== 'object' || !old || typeof old !== 'object' || Array.isArray(old) !== Array.isArray(now)) return now;
  const was = old as Record<string, unknown>; const is = now as Record<string, unknown>;
  const out = (Array.isArray(now) ? [] : {}) as Record<string, unknown>;
  const keys = Object.keys(is);
  let same = Object.keys(was).length === keys.length;
  for (const k of keys) { out[k] = share(was[k], is[k]); if (!(k in was) || out[k] !== was[k]) same = false; }
  return (same ? old : out) as T;
}

export function useProject(id: string) {
  const { bus } = useStudio();
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);

  const reload = useCallback(async () => {
    try { const p = await api.get<Project>(`/api/projects/${id}`); if (alive.current) { setProject((old) => share(old, p)); setError(''); } }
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
  const { system } = useStudio();
  const c = system?.capabilities;
  const ai = (ok: boolean | undefined, what: string) => {
    if (!c) return 'The engine is not ready.';
    if (!c.runtime.ok) return c.runtime.checked ? `The AI runtime is not ready (${c.runtime.detail}). Run npm run studio:setup.` : 'The AI runtime is still starting. Try again in a few seconds.';
    return ok ? null : `${what} Install them on the Models page.`;
  };
  return {
    runtime: ai(true, ''),
    textVideo: c && c.runtime.ok && !c.video.available ? c.video.reason : ai(c?.video.available, 'The video models are not installed.'),
    pictureVideo: c && c.runtime.ok && !c.video.available ? c.video.reason : ai(c?.video.fromPicture, 'The models that turn a picture into video are not installed.'),
    image: ai(c?.image.available, 'The picture models are not installed.'),
    identity: ai(c?.image.identity, 'The face models are not installed.'),
    motion: ai(c?.motion.available, 'The depth model is not installed.'),
    tts: ai(c?.tts.available, 'The voice model is not installed.'),
    lips: c && c.runtime.ok && !c.lipSync.available ? `${c.lipSync.reason} Install them on the Models page.` : ai(c?.lipSync.available, 'The lip-sync models are not installed.'),
    writer: c?.planner.llm ? null : 'The writing model is not installed. Install "Qwen3 4B" and "llama.cpp" on the Models page.',
    render: c?.render.available ? null : 'FFmpeg is not available.',
    captions: c?.captions.available ? null : 'The caption font is not installed (Models page).',
    qc: ai(c?.qc.available, 'The face models are not installed.'),
  };
}
export const firstReason = (...r: (string | null | false | undefined)[]) => r.find((x): x is string => !!x) || null;
