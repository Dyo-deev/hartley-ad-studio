import { api, mediaUrl } from '../api';
import { firstReason, useAction, useGates } from '../core';
import { Button, Card, Chip, Empty, Notice, fmtDate, type Tone } from '../ui';
import { PRODUCING_REASON, isProducing, useProjectJobs, type TabProps } from './common';

const CHECK_TONE: Record<string, Tone> = { pass: 'ok', warn: 'warn', fail: 'fail', 'n/a': 'neutral' };
const VERDICT_TONE: Record<string, Tone> = { passed: 'ok', 'passed-with-notes': 'warn', 'needs-fixes': 'fail' };

export default function Quality({ project, reload }: TabProps) {
  const gates = useGates();
  const { busy, run } = useAction();
  const qcJobs = useProjectJobs(project, 'qc');
  const q = project.qc;
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const runQc = () => run('qc', async () => { await api.post(`/api/projects/${project.id}/qc`, {}); await reload(); }, 'Quality check queued');
  const regen = (sceneId: string) => run(`r-${sceneId}`, async () => { await api.post(`/api/projects/${project.id}/scenes/${sceneId}/regenerate`, {}); await reload(); }, 'Regenerating that scene; render and re-check afterwards');
  const qcReason = firstReason(lock, gates.qc, !project.renders.length && 'Render the video first.');

  return (
    <div className="stack gap">
      <div className="row between wrap">
        <p className="muted small grow">Checks run on the real rendered file: format, black and frozen frames, loudness and clipping, silence, faces, sharpness, exposure, identity match, voice clarity, caption speed.</p>
        <Button variant="primary" icon="shield" busy={qcJobs.length > 0 || busy === 'qc'} reason={qcReason} onClick={() => void runQc()}>Run quality check</Button>
      </div>
      {!q ? <Empty title="No quality report yet">Render the video, then run the quality check. A full production run does both automatically.</Empty> : (
        <>
          <Card title="Result" actions={<Chip tone={VERDICT_TONE[q.verdict] || 'neutral'}>{q.verdict}</Chip>}>
            <p className="verdict-line">{q.summary}</p>
            <div className="row wrap tight"><Chip tone="info">Score {q.score}%</Chip>{q.renderId && <Chip>Render {q.renderId}</Chip>}<Chip>{fmtDate(q.at)}</Chip></div>
            {q.autoFixed && q.autoFixed.length > 0 && <Notice tone="info" title="Scenes regenerated once automatically">{q.autoFixed.length} scene(s) failed the first check and were regenerated before this report.</Notice>}
            <p className="muted small">{q.disclaimer}</p>
          </Card>
          <Card title="Checks">
            <div className="table-wrap"><table className="matrix">
              <thead><tr><th>Check</th><th>Result</th><th>Measured</th></tr></thead>
              <tbody>{q.checks.map((c) => <tr key={c.id}><td data-label="Check">{c.name}</td><td data-label="Result"><Chip tone={CHECK_TONE[c.status]}>{c.status}</Chip></td><td data-label="Measured">{c.detail}</td></tr>)}</tbody>
            </table></div>
          </Card>
          <Card title="Scene by scene">
            <div className="qc-scenes">
              {q.scenes.map((s) => (
                <article key={s.sceneId} className="qc-scene">
                  <img src={mediaUrl(project.id, s.frame)} alt={`Frame from scene ${s.index}`} loading="lazy" />
                  <div>
                    <div className="row between wrap tight"><strong>Scene {s.index}</strong>{!s.issues.length && <Chip tone="ok">no issues</Chip>}</div>
                    <dl className="facts compact">
                      <dt>Faces</dt><dd>{s.measured.faces}</dd><dt>Sharpness</dt><dd>{s.measured.sharpness}</dd><dt>Brightness</dt><dd>{s.measured.meanLuma}/255</dd>
                      {s.measured.identity !== null && <><dt>Face match</dt><dd>{s.measured.identity.toFixed(2)} (same person at 0.36+)</dd></>}
                    </dl>
                    {s.issues.map((i, k) => <p key={k} className={`issue ${i.severity}`}>{i.text}</p>)}
                    {(s.regenerate || s.issues.length > 0) && <Button small icon="refresh" busy={busy === `r-${s.sceneId}`} reason={firstReason(lock, gates.image, gates.tts, gates.motion)} onClick={() => void regen(s.sceneId)}>Regenerate this scene</Button>}
                  </div>
                </article>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
