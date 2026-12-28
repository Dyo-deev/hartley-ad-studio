import { lazy, Suspense, useState } from 'react';
import './studio.css';
import '@fontsource-variable/manrope';
import { StudioProvider, parseRoute, useHash, useStudio } from './core';
import { api } from './api';
import { Button, Icon, Notice, Progress, useOutsideClose } from './ui';
import Create from './Create';
import Library from './Library';

const Models = lazy(() => import('./Models'));
const System = lazy(() => import('./System'));
const ProjectPage = lazy(() => import('./Project'));

const NAV = [
  { id: 'create', label: 'Create', icon: 'create', href: '/' },
  { id: 'projects', label: 'Projects', icon: 'folder', href: '/projects' },
  { id: 'models', label: 'Models', icon: 'models', href: '/models' },
  { id: 'system', label: 'System', icon: 'system', href: '/system' },
] as const;

function Brand() {
  return (
    <a className="brand" href="#/" aria-label="Cloud Ultra Studio home">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><rect x="1" y="1" width="24" height="24" rx="6" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10 8.5v9l7.5-4.5z" fill="currentColor" /></svg>
      <span><strong>Cloud Ultra</strong><small>Studio</small></span>
    </a>
  );
}

function JobBar() {
  const { jobs } = useStudio();
  const running = jobs.active.filter((j) => j.state === 'running');
  const queued = jobs.active.filter((j) => j.state === 'queued');
  if (!running.length && !queued.length) return null;
  const cur = running[0] || queued[0];
  const cancel = () => void api.post(`/api/jobs/${cur.id}/cancel`).catch(() => {});
  return (
    <div className="jobbar" role="status" aria-live="polite">
      <div className="jobbar-main">
        <div className="jobbar-title"><span className="pulse" aria-hidden="true" /><strong>{cur.label}</strong>{running.length + queued.length > 1 && <span className="jobbar-count">+{running.length + queued.length - 1} more</span>}</div>
        <div className="jobbar-msg">{cur.state === 'queued' ? (cur.waiting || 'Queued') : cur.message}</div>
        {cur.state === 'running' && <Progress pct={cur.pct} label={cur.label} />}
      </div>
      <Button small variant="ghost" onClick={cancel} aria-label={`Cancel ${cur.label}`}>Cancel</Button>
    </div>
  );
}

function Offline() {
  const { retry, bootError, boot } = useStudio();
  return (
    <div className="offline">
      <Brand />
      <h1>The studio engine is not running</h1>
      <p className="lead">Cloud Ultra Studio does its work on your own machine: the AI models, FFmpeg and the project files live in a small local engine. This page cannot reach it.</p>
      {bootError && !/cannot reach the studio engine/i.test(bootError) && <p className="muted small">Details: {bootError}</p>}
      <ol className="steps">
        <li>Open a terminal in the project folder.</li>
        <li>Install once: <code>npm install</code> and <code>npm run studio:setup</code> (downloads the open models, free, no accounts).</li>
        <li>Start the engine: <code>npm run studio</code>, then press Retry.</li>
      </ol>
      <div className="row">
        <Button variant="primary" icon="refresh" busy={boot === 'loading'} onClick={retry}>Retry</Button>
        <a className="btn" href="#/ad-studio"><Icon name="legacy" size={17} /><span>Open Ad Studio (legacy)</span></a>
      </div>
      <p className="muted small">The original Hartley Ad Studio runs fully in your browser and does not need the engine.</p>
    </div>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useStudio();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
          <span>{t.text}</span>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => dismissToast(t.id)}><Icon name="x" size={15} /></button>
        </div>
      ))}
    </div>
  );
}

function Shell() {
  const { sseOk, system } = useStudio();
  const hash = useHash();
  const route = parseRoute(hash);
  const [more, setMore] = useState(false);
  const moreRef = useOutsideClose(more, () => setMore(false));
  const active = route.name === 'project' ? 'projects' : route.name;
  const caps = system?.capabilities;
  return (
    <div className="shell">
      <aside className="side">
        <Brand />
        <nav aria-label="Studio">
          {NAV.map((n) => (
            <a key={n.id} href={`#${n.href}`} className={active === n.id ? 'on' : ''} aria-current={active === n.id ? 'page' : undefined}><Icon name={n.icon} /><span>{n.label}</span></a>
          ))}
          <hr />
          <a href="#/ad-studio"><Icon name="legacy" /><span>Ad Studio (legacy)</span></a>
        </nav>
        <div className="side-foot">
          <span className={`dot ${caps?.runtime.ok ? 'ok' : 'warn'}`} aria-hidden="true" />
          <span>{caps?.runtime.ok ? 'Engine ready' : 'Runtime not ready'}{system?.country ? ` · ${system.country}` : ''}</span>
        </div>
      </aside>
      <main className="main">
        {!sseOk && <div className="banner" role="status">Live connection to the engine lost. Retrying…</div>}
        <JobBar />
        <Suspense fallback={<div className="page"><p className="muted">Loading…</p></div>}>
          {route.name === 'create' && <Create />}
          {route.name === 'projects' && <Library />}
          {route.name === 'models' && <Models />}
          {route.name === 'system' && <System />}
          {route.name === 'project' && <ProjectPage id={route.id} tab={route.tab} />}
        </Suspense>
      </main>
      <nav className="tabbar" aria-label="Studio">
        {NAV.map((n) => (
          <a key={n.id} href={`#${n.href}`} className={active === n.id ? 'on' : ''} aria-current={active === n.id ? 'page' : undefined}><Icon name={n.icon} size={21} /><span>{n.label}</span></a>
        ))}
        <div className="more-wrap" ref={moreRef}>
          <button className={more ? 'on' : ''} onClick={() => setMore((m) => !m)} aria-expanded={more} aria-haspopup="menu"><Icon name="more" size={21} /><span>More</span></button>
          {more && (
            <div className="sheet" role="menu">
              <a role="menuitem" href="#/ad-studio"><Icon name="legacy" /> Ad Studio (legacy)</a>
              <div className="sheet-note">Engine {caps?.runtime.ok ? 'ready' : 'not ready'}{system?.country ? ` · country ${system.country}` : ''}</div>
            </div>
          )}
        </div>
      </nav>
      <Toasts />
    </div>
  );
}

function Gate() {
  const { boot } = useStudio();
  if (boot === 'loading') return <div className="splash"><Brand /><p className="muted">Connecting to the engine…</p></div>;
  if (boot === 'offline') return <Offline />;
  return <Shell />;
}

export default function StudioApp() {
  return <StudioProvider><Gate /></StudioProvider>;
}
