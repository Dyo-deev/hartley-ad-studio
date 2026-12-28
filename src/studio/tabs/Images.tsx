import { useState } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useGates } from '../core';
import { Button, Chip, Empty, ago, fmtSecs } from '../ui';
import type { Scene } from '../types';
import { PRODUCING_REASON, isProducing, useSceneJob, type TabProps } from './common';

function ImageCard({ project, scene, reload, open }: { project: TabProps['project']; scene: Scene; reload: () => Promise<void>; open: (src: string) => void }) {
  const gates = useGates();
  const { busy, run } = useAction();
  const job = useSceneJob(project, 'scene-image', scene.index);
  const img = scene.image;
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  return (
    <article className="imgcard">
      <button className="imgcard-pic" onClick={() => img && open(mediaUrl(project.id, img.path))} disabled={!img} aria-label={img ? `Enlarge picture of scene ${scene.index}` : undefined}>
        {img ? <img src={mediaUrl(project.id, img.path)} alt={`Scene ${scene.index}`} loading="lazy" /> : <span>{job ? `Generating… ${Math.round(job.pct)}%` : 'No picture yet'}</span>}
      </button>
      <div className="imgcard-body">
        <div className="row between wrap tight"><strong>Scene {scene.index}</strong>
          <div className="row tight wrap">{img?.stale && <Chip tone="warn">stale</Chip>}{img?.check && (img.check.issues.length ? <Chip tone="warn">{img.check.issues.length} issue{img.check.issues.length > 1 ? 's' : ''}</Chip> : <Chip tone="ok">inspected</Chip>)}</div></div>
        {img && (
          <dl className="facts compact">
            <dt>Seed</dt><dd>{img.seed}</dd><dt>Took</dt><dd>{fmtSecs(img.seconds)}</dd><dt>Size</dt><dd>{img.width}×{img.height} (upscaled to 1080×1920 on render)</dd>
            <dt>Face refs</dt><dd>{img.identityRefs ? `${img.identityRefs} identity reference${img.identityRefs > 1 ? 's' : ''}` : 'none'}</dd>
            {img.check && <><dt>Checked</dt><dd>{img.check.faces} face{img.check.faces === 1 ? '' : 's'} · sharpness {img.check.sharpness} · brightness {img.check.meanLuma}/255</dd></>}
          </dl>
        )}
        {img?.check?.issues.map((i) => <p key={i} className="issue warn">{i}</p>)}
        {img && <details><summary>Prompt used</summary><p className="prompt">{img.prompt}</p></details>}
        {img && img.versions.length > 1 && (
          <div><span className="muted small">Versions: pick the one you want to use</span>
            <div className="thumbs">{img.versions.map((v, i) => (
              <div key={v.path} className={`thumb${v.path === img.path ? ' current' : ''}`}>
                <button onClick={() => open(mediaUrl(project.id, v.path))} title={`Seed ${v.seed}, ${ago(v.at)}`}><img src={mediaUrl(project.id, v.path)} alt={`Version ${i + 1}, seed ${v.seed}`} loading="lazy" /></button>
                {v.path === img.path ? <span className="muted small">in use</span>
                  : <Button small reason={lock} busy={busy === `v${i}`} onClick={() => void run(`v${i}`, async () => { await api.post(`/api/projects/${project.id}/scenes/${scene.id}/use-version`, { index: i }); await reload(); }, 'Version selected. Redo the camera move for this scene.')}>Use</Button>}
              </div>
            ))}</div></div>
        )}
        <Button small icon="refresh" busy={!!job || busy === 'img'} reason={firstReason(lock, gates.image)} onClick={() => void run('img', async () => { await api.post(`/api/projects/${project.id}/scenes/${scene.id}/image`, {}); await reload(); }, 'New picture queued')}>New picture</Button>
      </div>
    </article>
  );
}

export default function Images({ project, reload }: TabProps) {
  const [zoom, setZoom] = useState<string | null>(null);
  const scenes = project.plan!.scenes;
  if (!scenes.length) return <Empty title="No scenes" />;
  return (
    <>
      <p className="muted small">Pictures are generated at 512×896 by Realistic Vision with an LCM sampler and upscaled when rendered. Each picture is real model output: nothing here is a placeholder.</p>
      <div className="img-grid">{scenes.map((s) => <ImageCard key={s.id} project={project} scene={s} reload={reload} open={setZoom} />)}</div>
      {zoom && <div className="lightbox" role="dialog" aria-modal="true" aria-label="Enlarged picture" onClick={() => setZoom(null)}><img src={zoom} alt="" /><button className="btn" onClick={() => setZoom(null)}>Close</button></div>}
    </>
  );
}
