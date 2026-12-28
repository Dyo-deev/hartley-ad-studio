import { useState } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useGates, useStudio } from '../core';
import { Button, Card, Chip, Empty, Field, Progress, Reason, fmtBytes, fmtDate, fmtSecs, type Tone } from '../ui';
import { PRODUCING_REASON, isProducing, useProjectJobs, type TabProps } from './common';

const VERDICT_TONE: Record<string, Tone> = { passed: 'ok', 'passed-with-notes': 'warn', 'needs-fixes': 'fail' };

export default function Render({ project, reload }: TabProps) {
  const { options, system } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [preset, setPreset] = useState('tiktok');
  const jobs = useProjectJobs(project, 'render');
  const qcJobs = useProjectJobs(project, 'qc');
  const job = jobs[0];
  const captionsOn = project.timeline?.settings.captions ?? project.brief.captions;
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const missing = project.plan!.scenes.filter((s) => !s.image && !s.motion).map((s) => s.index);
  const reason = firstReason(lock, gates.render, missing.length ? `Scenes ${missing.join(', ')} have no picture yet. Produce them first.` : null, captionsOn && system && !system.capabilities.captions.available ? 'Captions are on but the caption font is not installed (Models).' : null);
  const doRender = () => run('render', async () => { await api.post(`/api/projects/${project.id}/render`, { preset }); await reload(); }, 'Render queued');
  const doQc = (renderId: string) => run(`qc-${renderId}`, async () => { await api.post(`/api/projects/${project.id}/qc`, { renderId }); await reload(); }, 'Quality check queued');

  return (
    <div className="stack gap">
      <Card title="Render the timeline">
        <p className="muted small">Renders the current timeline (including your edits) with FFmpeg: transitions, colour grade, burned-in captions, mixed and loudness-mastered audio. {project.timeline ? '' : 'The timeline is assembled from the scenes automatically.'}</p>
        <div className="row end wrap">
          <Field label="Preset"><select value={preset} onChange={(e) => setPreset(e.target.value)}>{(options?.presets || []).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
          <Button variant="primary" icon="film" busy={!!job || busy === 'render'} reason={reason} onClick={() => void doRender()}>Render video</Button>
        </div>
        <Reason>{reason}</Reason>
        {job && <div><Progress pct={job.pct} label="Render progress" /><p className="muted small">{job.state === 'queued' ? job.waiting : job.message}</p></div>}
      </Card>

      {!project.renders.length ? <Empty title="No renders yet">When you render, the finished MP4 appears here with its technical details and quality check.</Empty> : project.renders.map((r) => {
        const v = r.info.video; const a = r.info.audio;
        const url = mediaUrl(project.id, r.path);
        const qcBusy = qcJobs.length > 0 || busy === `qc-${r.id}`;
        return (
          <Card key={r.id} title={`Render ${r.id}`} actions={r.qc ? <Chip tone={VERDICT_TONE[r.qc.verdict] || 'neutral'}>{r.qc.verdict} · {r.qc.score}%</Chip> : <Chip>not checked</Chip>} className="render-card">
            <div className="render-grid">
              <video className="render-video" src={url} controls playsInline preload="metadata" />
              <div>
                <dl className="facts">
                  <dt>Length</dt><dd>{fmtSecs(r.duration)}</dd>
                  {v && <><dt>Picture</dt><dd>{v.width}×{v.height} · {v.fps.toFixed(2)} fps · {v.codec} {v.profile || ''} · {v.pixFmt}</dd></>}
                  {a && <><dt>Audio</dt><dd>{a.codec} · {a.channels} ch · {a.sampleRate} Hz</dd></>}
                  <dt>File</dt><dd>{fmtBytes(r.info.size)} · preset {r.preset}</dd>
                  <dt>Created</dt><dd>{fmtDate(r.createdAt)}</dd>
                </dl>
                <div className="row wrap tight">
                  <a className="btn primary" href={url} download={`${project.plan?.title || project.id}-${r.id}.mp4`}>Download MP4</a>
                  <Button small icon="shield" busy={qcBusy} reason={firstReason(lock, gates.qc)} onClick={() => void doQc(r.id)}>Run quality check</Button>
                </div>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
