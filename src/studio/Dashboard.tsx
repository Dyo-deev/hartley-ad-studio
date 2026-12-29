import { api, assetUrl } from './api';
import { useStudio } from './core';
import { ProjectCard, useProjects } from './Projects';
import { Button, Card, Chip, Icon, Notice, Progress, approx, elapsed, fmtSecs, useTick } from './ui';

const START = [
  { href: '#/new', icon: 'film', name: 'New video', text: 'From an idea to a finished TikTok: script, scenes, voice, music, captions.' },
  { href: '#/text-to-video', icon: 'text', name: 'Text to video', text: 'Describe one shot and get a moving clip.' },
  { href: '#/image-to-video', icon: 'image', name: 'Picture to video', text: 'Choose a photo and make it move.' },
];

export default function Dashboard() {
  const { system, jobs, assets } = useStudio();
  const { list } = useProjects();
  const running = jobs.active.filter((j) => j.state === 'running');
  const waiting = jobs.active.filter((j) => j.state === 'queued');
  useTick(running.length > 0);
  const caps = system?.capabilities;
  const clips = assets.filter((a) => a.kind === 'video' && a.thumb && a.file).slice(0, 8);
  // measured on the reference computer for 49 frames at standard quality, scaled by this computer's own speed
  const perClip = caps ? approx(caps.video.clipSeconds) : '';
  return (
    <div className="page wide home">
      <h1>What do you want to make?</h1>
      <div className="start-grid">{START.map((s) => (
        <a key={s.href} className="start" href={s.href}><span className="start-ico"><Icon name={s.icon} size={22} /></span><strong>{s.name}</strong><span>{s.text}</span></a>
      ))}</div>

      {caps && !caps.runtime.ok && caps.runtime.checked && <Notice tone="fail" title="The AI runtime is not ready">Run <code>npm run studio:setup</code> in the project folder. {caps.runtime.detail}</Notice>}
      {caps && caps.runtime.ok && !caps.video.available && <Notice tone="warn" title="AI video is not available yet" action={<a className="btn sm" href="#/models">Open Models</a>}>{caps.video.reason}</Notice>}

      {jobs.active.length > 0 && (
        <Card title="Working on">
          <ul className="list">{[...running, ...waiting].slice(0, 6).map((j) => (
            <li key={j.id} className="list-row col">
              <div className="row between"><strong className="grow">{j.label}</strong><span className="muted small">{j.startedAt ? elapsed(Date.now() - j.startedAt) : 'waiting'}</span><Button small variant="ghost" icon="stop" onClick={() => void api.post(`/api/jobs/${j.id}/cancel`)}>Stop</Button></div>
              {j.state === 'running' && <Progress pct={j.pct} label={j.label} />}
              <span className="muted small">{j.state === 'running' ? j.message : j.waiting || 'Waiting for its turn'}{j.helper && ` (on ${j.helper})`}</span>
            </li>
          ))}</ul>
          {jobs.active.length > 6 && <p className="muted small">And {jobs.active.length - 6} more.</p>}
        </Card>
      )}

      {list && list.length > 0 && (
        <section><div className="row between"><h2>Recent projects</h2><a href="#/projects">All projects</a></div>
          <div className="proj-grid mt-s">{list.slice(0, 4).map((p) => <ProjectCard key={p.id} p={p} />)}</div></section>
      )}
      {clips.length > 0 && (
        <section><div className="row between"><h2>Latest clips</h2><a href="#/library/clips">Library</a></div>
          <div className="reel mt-s">{clips.map((a) => <a key={a.id} className="reel-item" href={`#/library/clips`} aria-label={a.name}><img src={assetUrl(a.id, a.thumb)} alt="" loading="lazy" /><span>{fmtSecs(a.seconds)}</span></a>)}</div></section>
      )}

      {caps && system && (
        <Card title="On this computer" actions={<a className="btn sm" href="#/settings">Details</a>}>
          <div className="row wrap tight">
            <Chip tone={caps.video.available ? 'ok' : 'warn'}>AI video {caps.video.available ? 'works' : 'not ready'}</Chip>
            <Chip tone={caps.tts.available ? 'ok' : 'warn'}>{caps.tts.voices} voices</Chip>
            <Chip tone={caps.planner.llm ? 'ok' : 'warn'}>{caps.planner.llm ? 'AI script writer' : 'Template scripts only'}</Chip>
            <Chip tone={caps.lipSync.available ? 'ok' : 'neutral'}>{caps.lipSync.available ? 'Lip-sync' : 'No lip-sync'}</Chip>
          </div>
          {caps.video.available && <p className="muted small mt-s">{system.hardware.cuda ? '' : 'There is no graphics card here, so the processor draws every frame. '}A 3-second clip in standard quality takes {perClip}. Everything is free and runs on this computer.</p>}
        </Card>
      )}
    </div>
  );
}
