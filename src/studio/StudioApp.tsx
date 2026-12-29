import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import './studio.css';
import '@fontsource-variable/manrope';
import { StudioProvider, parseRoute, useHash, useStudio, type Page } from './core';
import { api } from './api';
import { Button, Icon, Notice, Progress, useOutsideClose } from './ui';
import Dashboard from './Dashboard';

const Create = lazy(() => import('./Create'));
const ClipStudio = lazy(() => import('./ClipStudio'));
const Projects = lazy(() => import('./Projects'));
const LibraryPage = lazy(() => import('./LibraryPage'));
const Models = lazy(() => import('./Models'));
const Settings = lazy(() => import('./Settings'));
const ProjectPage = lazy(() => import('./Project'));

const NAV: { id: Page; label: string; short?: string; icon: string; href: string; group: number; mobile?: boolean }[] = [
  { id: 'home', label: 'Dashboard', short: 'Home', icon: 'home', href: '/', group: 0, mobile: true },
  { id: 'new', label: 'New video', short: 'New', icon: 'plus', href: '/new', group: 1, mobile: true },
  { id: 'text-to-video', label: 'Text to video', icon: 'text', href: '/text-to-video', group: 1 },
  { id: 'image-to-video', label: 'Picture to video', icon: 'image', href: '/image-to-video', group: 1 },
  { id: 'projects', label: 'Projects', icon: 'folder', href: '/projects', group: 2, mobile: true },
  { id: 'library', label: 'Library', icon: 'library', href: '/library', group: 2, mobile: true },
  { id: 'models', label: 'Models', icon: 'models', href: '/models', group: 3 },
  { id: 'settings', label: 'Settings', icon: 'settings', href: '/settings', group: 3 },
];

function Brand() {
  return (
    <a className="brand" href="#/" aria-label="Cloud Ultra Studio home">
      <svg width="18" height="30" viewBox="0 0 18 30" aria-hidden="true"><rect x="1" y="1" width="16" height="28" rx="4" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M6.6 10.8v8.4l6.4-4.2z" fill="currentColor" /></svg>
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
        <div className="jobbar-msg">{cur.state === 'queued' ? (cur.waiting || 'Queued') : cur.message}{cur.helper && ` (on ${cur.helper})`}</div>
        {cur.state === 'running' && <Progress pct={cur.pct} label={cur.label} />}
      </div>
      <Button small variant="ghost" icon="stop" onClick={cancel} aria-label={`Stop ${cur.label}`}>Stop</Button>
    </div>
  );
}

function Offline() {
  const { retry, bootError, boot } = useStudio();
  return (
    <div className="offline">
      <Brand />
      <h1>The studio engine is not running</h1>
      <p className="lead">The AI models, the video editor and your files live in a small program called the engine. This page cannot reach it.</p>
      {bootError && !/cannot reach the studio engine/i.test(bootError) && <p className="muted small">Details: {bootError}</p>}
      <ol className="steps">
        <li>Open a terminal in the project folder.</li>
        <li>Install once: <code>npm install</code>, then <code>npm run studio:setup</code>. It downloads the free models. No account is needed.</li>
        <li>Start the engine: <code>npm run studio</code>, then press Retry.</li>
      </ol>
      <div className="row">
        <Button variant="primary" icon="refresh" busy={boot === 'loading'} onClick={retry}>Retry</Button>
      </div>
    </div>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useStudio();
  const box = useRef<HTMLDivElement>(null);
  // in the browser's top layer, so that a message is not hidden behind an open window
  useEffect(() => {
    const b = box.current;
    if (!b?.showPopover) return;
    if (b.matches(':popover-open')) b.hidePopover();
    if (toasts.length) b.showPopover();
  }, [toasts]);
  return (
    <div ref={box} className="toasts" popover="manual" aria-live="polite">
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
  const route = parseRoute(useHash());
  const [more, setMore] = useState(false);
  const moreRef = useOutsideClose(more, () => setMore(false));
  const active: Page = route.page === 'project' ? 'projects' : route.page;
  const caps = system?.capabilities;
  const ready = !!caps?.runtime.ok;
  useEffect(() => { setMore(false); window.scrollTo(0, 0); }, [route.page, route.id]);
  const link = (n: (typeof NAV)[number], size = 18) => (
    <a key={n.id} href={`#${n.href}`} className={active === n.id ? 'on' : ''} aria-current={active === n.id ? 'page' : undefined}><Icon name={n.icon} size={size} /><span>{size > 18 ? n.short || n.label : n.label}</span></a>
  );
  return (
    <div className="shell">
      <aside className="side">
        <Brand />
        <nav aria-label="Studio">{[0, 1, 2, 3].map((g) => <div key={g} className="nav-group">{NAV.filter((n) => n.group === g).map((n) => link(n))}</div>)}</nav>
        <div className="side-foot"><span className={`dot ${ready ? 'ok' : 'warn'}`} aria-hidden="true" /><span>{ready ? 'Engine ready' : caps?.runtime.checked ? 'AI runtime not ready' : 'Engine starting'}</span></div>
      </aside>
      <main className="main">
        {!sseOk && <div className="banner" role="status">The live connection to the engine was lost. Trying again.</div>}
        <JobBar />
        <Suspense fallback={<div className="page"><p className="muted">Loading</p></div>}>
          {route.page === 'home' && <Dashboard />}
          {route.page === 'new' && <Create />}
          {route.page === 'text-to-video' && <ClipStudio key="text" mode="text" query={route.query} />}
          {route.page === 'image-to-video' && <ClipStudio key="picture" mode="picture" query={route.query} />}
          {route.page === 'projects' && <Projects />}
          {route.page === 'library' && <LibraryPage tab={route.tab} />}
          {route.page === 'models' && <Models />}
          {route.page === 'settings' && <Settings />}
          {route.page === 'project' && <ProjectPage key={route.id} id={route.id} tab={route.tab} />}
        </Suspense>
      </main>
      <nav className="tabbar" aria-label="Studio">
        {NAV.filter((n) => n.mobile).map((n) => link(n, 21))}
        <div className="more-wrap" ref={moreRef}>
          <button className={more || !NAV.find((n) => n.id === active)?.mobile ? 'on' : ''} onClick={() => setMore((m) => !m)} aria-expanded={more} aria-haspopup="menu"><Icon name="more" size={21} /><span>More</span></button>
          {more && <div className="sheet" role="menu" onClick={() => setMore(false)}>{NAV.filter((n) => !n.mobile).map((n) => link(n))}</div>}
        </div>
      </nav>
      <Toasts />
    </div>
  );
}

function Gate() {
  const { boot } = useStudio();
  if (boot === 'loading') return <div className="splash"><Brand /><p className="muted">Connecting to the engine</p></div>;
  if (boot === 'offline') return <Offline />;
  return <Shell />;
}

export default function StudioApp() {
  return <StudioProvider><Gate /></StudioProvider>;
}
