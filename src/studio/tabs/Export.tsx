/** Export, download and the automatic quality check. */
import { useState } from 'react';
import { api, downloadUrl, mediaUrl } from '../api';
import { firstReason, navigate, useAction, useGates, useStudio } from '../core';
import { Button, Card, Chip, Empty, Field, Icon, Notice, Progress, Reason, fmtBytes, fmtDate, fmtSecs, plural, type Tone } from '../ui';
import type { Project, QcReport, RenderInfo } from '../types';
import { PRODUCING_REASON, isProducing, listed, useProjectJobs, withoutPicture, type TabProps } from './common';

const VERDICT: Record<string, { tone: Tone; label: string }> = { passed: { tone: 'ok', label: 'Checks passed' }, 'passed-with-notes': { tone: 'warn', label: 'Passed with notes' }, 'needs-fixes': { tone: 'fail', label: 'Needs fixes' } };
const CHECK: Record<string, { tone: Tone; label: string }> = { pass: { tone: 'ok', label: 'Good' }, warn: { tone: 'warn', label: 'Note' }, fail: { tone: 'fail', label: 'Problem' }, 'n/a': { tone: 'neutral', label: 'Not used' } };

/** What the pictures in an export really are. */
function made(m: RenderInfo['made']): string {
  if (!m) return '';
  return [m.aiVideo && plural(m.aiVideo, 'AI video scene'), m.stills && `${plural(m.stills, 'still')} with camera move`, m.own && plural(m.own, 'own clip')].filter(Boolean).join(', ');
}

function Report({ q, project }: { q: QcReport; project: Project }) {
  return (
    <Card title="Quality check" actions={<Chip tone={VERDICT[q.verdict]?.tone}>{VERDICT[q.verdict]?.label || q.verdict}</Chip>}>
      <p>{q.summary}</p>
      <div className="table-wrap"><table className="matrix"><thead><tr><th>Check</th><th>Result</th><th>Measured</th></tr></thead>
        <tbody>{q.checks.filter((c) => c.status !== 'n/a').map((c) => <tr key={c.id}><td data-label="Check">{c.name}</td><td data-label="Result"><Chip tone={CHECK[c.status].tone}>{CHECK[c.status].label}</Chip></td><td data-label="Measured">{c.detail}</td></tr>)}</tbody></table></div>
      <div className="qc-scenes mt">{q.scenes.filter((s) => s.issues.length).map((s) => (
        <article key={s.sceneId} className="qc-scene"><img src={mediaUrl(project.id, s.frame)} alt={`Frame of scene ${s.index}`} loading="lazy" />
          <div><strong>Scene {s.index}</strong>{s.issues.map((i, k) => <p key={k} className={`issue ${i.severity}`}>{i.text}</p>)}<Button small icon="edit" onClick={() => { navigate(`/p/${project.id}/scenes`); setTimeout(() => document.getElementById(s.sceneId)?.scrollIntoView({ behavior: 'smooth' }), 400); }}>Open scene</Button></div></article>
      ))}</div>
      <p className="muted small">{q.disclaimer}</p>
    </Card>
  );
}

export default function Export({ project, reload }: TabProps) {
  const { options, confirm } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [preset, setPreset] = useState('tiktok');
  const job = useProjectJobs(project, 'render')[0];
  const qcJob = useProjectJobs(project, 'qc')[0];
  const base = `/api/projects/${project.id}`;
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const missing = withoutPicture(project);
  const captionsOn = project.timeline?.settings.captions ?? project.brief.captions;
  const reason = firstReason(lock, gates.render, missing.length > 0 && `${listed(missing)} no clip yet.`, captionsOn && gates.captions);
  const first = project.plan?.scenes[0];
  const poster = (r: RenderInfo) => { const p = r.poster || first?.motion?.poster || first?.image?.path; return p ? mediaUrl(project.id, p) : undefined; };
  const remove = async (r: RenderInfo) => { if (await confirm({ title: 'Delete this export?', body: 'Only this MP4 file is removed. The project stays.', confirmLabel: 'Delete', danger: true })) await run(`d-${r.id}`, async () => { await api.del(`${base}/renders/${r.id}`); await reload(); }); };
  return (
    <div className="stack gap">
      <Card title="Export">
        <div className="row end wrap">
          <Field label="Format"><select value={preset} onChange={(e) => setPreset(e.target.value)}>{options?.presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
          <Button variant="primary" icon="film" busy={!!job || busy === 'render'} reason={reason} onClick={() => void run('render', async () => { await api.post(`${base}/render`, { preset }); await reload(); })}>Export MP4</Button>
        </div>
        <Reason>{reason}</Reason>
        {job && <div className="mt-s"><Progress pct={job.pct} label="Export" /><p className="muted small">{job.state === 'queued' ? job.waiting || 'Waiting for its turn' : job.message}</p></div>}
        {project.timeline?.outdated && <Notice tone="warn">Scenes changed after the timeline was built. The export brings it up to date first.</Notice>}
      </Card>

      {!project.renders.length ? <Empty title="No exports yet">The finished video appears here, ready to download and post.</Empty> : project.renders.map((r, i) => {
        const v = r.info.video; const url = mediaUrl(project.id, r.path);
        return (
          <Card key={r.id} title={i === 0 ? 'Latest export' : `Export ${r.id.slice(1)}`} actions={r.qc ? <Chip tone={VERDICT[r.qc.verdict]?.tone}>{VERDICT[r.qc.verdict]?.label}</Chip> : undefined}>
            <div className="render-grid">
              <video className="render-video" src={url} poster={poster(r)} controls playsInline preload="metadata" />
              <div className="stack">
                <dl className="facts">
                  <dt>Length</dt><dd>{fmtSecs(r.duration)}</dd>
                  {v && <><dt>Picture</dt><dd>{v.width}x{v.height}, {Math.round(v.fps * 100) / 100} fps, {v.codec === 'h264' ? 'H.264' : v.codec}</dd></>}
                  {r.info.audio && <><dt>Sound</dt><dd>{r.info.audio.codec.toUpperCase()}, {r.info.audio.sampleRate / 1000} kHz stereo</dd></>}
                  {r.made && <><dt>Made of</dt><dd>{made(r.made)}</dd></>}
                  <dt>File</dt><dd>{fmtBytes(r.info.size)}, {fmtDate(r.createdAt)}</dd>
                </dl>
                <div className="row wrap tight">
                  <a className="btn primary" href={downloadUrl(url, `${project.plan?.title || 'video'}.mp4`)}><Icon name="download" size={17} /><span>Download</span></a>
                  <Button small icon="shield" busy={!!qcJob || busy === `q-${r.id}`} reason={firstReason(lock, gates.qc)} onClick={() => void run(`q-${r.id}`, async () => { await api.post(`${base}/qc`, { renderId: r.id }); await reload(); })}>Check quality</Button>
                  <Button small variant="ghost" icon="trash" busy={busy === `d-${r.id}`} reason={lock} onClick={() => void remove(r)}>Delete</Button>
                </div>
                {i === 0 && !!r.made?.aiVideo && <p className="muted small">When you post it, switch on TikTok's label for AI-generated content. TikTok requires it for realistic AI video.</p>}
              </div>
            </div>
          </Card>
        );
      })}
      {project.qc && <Report q={project.qc} project={project} />}
    </div>
  );
}
