import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

// ------------------------------------------------------------------------------------------------ icons
const P: Record<string, string> = {
  create: 'M4 5h16v14H4zM4 9h16M8 5v4M12 5v4M16 5v4',
  folder: 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z',
  models: 'M12 3 3 8l9 5 9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5',
  system: 'M5 4h14v10H5zM9 20h6M12 14v6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8 5v14M16 5v14',
  stop: 'M6 6h12v12H6z',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6 6 18',
  alert: 'M12 4 2.5 20h19zM12 10v5M12 18h.01',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5h.01',
  mic: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zM6 11a6 6 0 0 0 12 0M12 17v4',
  music: 'M9 18V6l11-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 9.5h.01',
  camera: 'M4 7h3l2-2h6l2 2h3v12H4zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c0-4 3.6-6 8-6s8 2 8 6',
  save: 'M5 4h12l3 3v13H5zM8 4v5h8V4M8 20v-6h8v6',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  chevron: 'M9 6l6 6-6 6',
  film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4',
  wave: 'M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2',
  scissors: 'M6 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8 7l12 12M8 17 20 5',
  plus: 'M12 5v14M5 12h14',
  library: 'M5 4v16M10 4v16M15 6l4 14',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  skip: 'M6 5v14M10 12l9-7v14z',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  text: 'M5 6h14M12 6v13M9 19h6',
  clip: 'M4 6h11v12H4zM15 10l5-3v10l-5-3z',
  wand: 'M4 20 15 9M14 4v3M12.5 5.5h3M19 10v3M17.5 11.5h3M17 3.5h.01M20.5 6.5h.01',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  captions: 'M3 6h18v12H3zM7 14h5M15 14h2M7 10.5h2M12 10.5h5',
  extend: 'M4 5v14M20 5v14M7 12h9M12.5 8.5 16 12l-3.5 3.5',
};
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] || P.info} />
    </svg>
  );
}

// ------------------------------------------------------------------------------------------------ primitives
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  small?: boolean;
  busy?: boolean;
  icon?: string;
  /** Why the button is disabled; shown as a tooltip and read by screen readers. */
  reason?: string | null;
}
export function Button({ variant = 'secondary', small, busy, icon, reason, children, className = '', disabled, ...rest }: BtnProps) {
  const off = disabled || busy || !!reason;
  return (
    <button {...rest} disabled={off} title={reason || rest.title} aria-label={rest['aria-label']} className={`btn ${variant === 'secondary' ? '' : variant} ${small ? 'sm' : ''} ${className}`}>
      {busy ? <span className="spin" aria-hidden="true" /> : icon ? <Icon name={icon} size={small ? 15 : 17} /> : null}
      {children && <span>{children}</span>}
    </button>
  );
}

export function Reason({ children }: { children?: ReactNode }) {
  return children ? <p className="reason"><Icon name="lock" size={14} /> <span>{children}</span></p> : null;
}

export type Tone = 'ok' | 'warn' | 'fail' | 'info' | 'neutral';
export function Chip({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return <span className={`chip ${tone}`} title={title}>{children}</span>;
}

export function Field({ label, hint, children, wide }: { label: string; hint?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`field ${wide ? 'wide' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={`switch ${disabled ? 'off' : ''}`}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" aria-hidden="true"><span className="thumb" /></span>
      <span>{label}</span>
    </label>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; disabled?: boolean; reason?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} disabled={o.disabled} title={o.reason} className={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Progress({ pct, label, tone }: { pct: number; label?: string; tone?: Tone }) {
  const v = Math.max(0, Math.min(100, pct || 0));
  return (
    <div className="progress" role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={`bar ${tone || ''}`} style={{ width: `${v}%` }} />
    </div>
  );
}

export function Notice({ tone = 'info', title, children, action }: { tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={`notice ${tone}`} role={tone === 'fail' ? 'alert' : 'status'}>
      <Icon name={tone === 'fail' || tone === 'warn' ? 'alert' : 'info'} />
      <div className="notice-body">{title && <strong>{title}</strong>}{children && <div>{children}</div>}</div>
      {action}
    </div>
  );
}

/** A dialog: Escape and a tap outside close it, focus stays inside while it is open. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  return (
    <dialog ref={ref} className={`dlg ${wide ? 'wide' : ''}`} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dlg-in">
        <header className="dlg-head"><h3>{title}</h3><button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button></header>
        {children}
      </div>
    </dialog>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && <header className="card-head">{title && <h3>{title}</h3>}{actions && <div className="card-actions">{actions}</div>}</header>}
      {children}
    </section>
  );
}

export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return <div className="page-head"><div><h1>{title}</h1>{sub && <p className="sub">{sub}</p>}</div>{actions && <div className="page-actions">{actions}</div>}</div>;
}

// ------------------------------------------------------------------------------------------------ formatting
export const fmtTime = (s: number) => { const m = Math.floor(s / 60); const r = s - m * 60; return `${m}:${r.toFixed(1).padStart(4, '0')}`; };
export const fmtSecs = (s: number | null | undefined) => (s == null ? '' : `${s.toFixed(1)} s`);
/** Estimates are rounded so nobody reads them as exact. */
export const approx = (s: number) => {
  if (s < 50) return `about ${Math.max(5, Math.round(s / 5) * 5)} s`;
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return `about ${m} min`;
  const r = Math.round((m % 60) / 5) * 5;
  const h = Math.floor(m / 60) + (r === 60 ? 1 : 0);
  return `about ${h} h${r && r !== 60 ? ` ${r} min` : ''}`;
};
export const elapsed = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); const m = Math.floor(s / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : m ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const fmtMB = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
export const fmtBytes = (b: number) => fmtMB(b / 1048576);
export const fmtDate = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const ago = (t: number) => { const s = Math.round((Date.now() - t) / 1000); if (s < 60) return `${s}s ago`; if (s < 3600) return `${Math.round(s / 60)} min ago`; if (s < 86400) return `${Math.round(s / 3600)} h ago`; return `${Math.round(s / 86400)} d ago`; };
export const title = (s: string) => s.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Re-renders once a second while `active`, for elapsed-time labels. */
export function useTick(active: boolean) {
  const [, set] = useState(0);
  useEffect(() => { if (!active) return undefined; const t = setInterval(() => set((n) => n + 1), 1000); return () => clearInterval(t); }, [active]);
}

/** Debounced value for text inputs that save on pause. */
export function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open, close]);
  return ref;
}

/** Woman, man or animal, and how old: said plainly, because the picture and video models go wrong without it. */
export type Who = { kind?: string; gender: string; age?: number | null };
export function WhoFields({ value: v, onChange }: { value: Who; onChange: (p: { kind?: 'person' | 'animal'; gender?: 'female' | 'male'; age?: number | null }) => void }) {
  const who = v.kind === 'animal' ? 'animal' : v.gender === 'male' ? 'man' : 'woman';
  return (
    <>
      <Field label="Who"><select value={who} onChange={(e) => onChange(e.target.value === 'animal' ? { kind: 'animal' } : { kind: 'person', gender: e.target.value === 'man' ? 'male' : 'female' })}><option value="woman">Woman or girl</option><option value="man">Man or boy</option><option value="animal">Animal</option></select></Field>
      {who !== 'animal' && <Field label="Age"><input inputMode="numeric" maxLength={3} value={v.age ?? ''} placeholder="60" onChange={(e) => { const n = e.target.value; if (/^\d{0,3}$/.test(n) && Number(n) <= 110) onChange({ age: n ? Number(n) : null }); }} /></Field>}
    </>
  );
}
