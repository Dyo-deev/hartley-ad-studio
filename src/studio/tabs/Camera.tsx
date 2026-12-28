import { useState } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useGates, useStudio } from '../core';
import { Button, Card, Chip, Notice, fmtSecs, title } from '../ui';
import type { Scene } from '../types';
import { PRODUCING_REASON, isProducing, useSceneJob, type TabProps } from './common';

function ClipCard({ project, scene, reload }: { project: TabProps['project']; scene: Scene; reload: () => Promise<void> }) {
  const { options } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [move, setMove] = useState(scene.camera);
  const job = useSceneJob(project, 'scene-motion', scene.index);
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const apply = () => run('m', async () => {
    if (move !== scene.camera) await api.patch(`/api/projects/${project.id}/plan`, { scenes: [{ id: scene.id, camera: move }] });
    await api.post(`/api/projects/${project.id}/scenes/${scene.id}/motion`, {});
    await reload();
  }, 'Camera move queued');
  return (
    <article className="clip">
      <div className="clip-media">
        {scene.motion ? <video src={mediaUrl(project.id, scene.motion.path)} poster={scene.image ? mediaUrl(project.id, scene.image.path) : undefined} controls playsInline preload="metadata" /> : <div className="clip-empty">{job ? `Rendering… ${Math.round(job.pct)}%` : scene.image ? 'No clip yet' : 'Generate the picture first'}</div>}
      </div>
      <div className="clip-body">
        <div className="row between wrap tight"><strong>Scene {scene.index}</strong><div className="row tight wrap">{scene.motion?.stale && <Chip tone="warn">stale</Chip>}{scene.motion && <Chip>{fmtSecs(scene.motion.seconds)}</Chip>}{scene.motion && <Chip tone="info">{title(scene.motion.move)}</Chip>}</div></div>
        <div className="row end wrap tight">
          <label className="field"><span className="field-label">Camera move</span><select value={move} onChange={(e) => setMove(e.target.value)}>{options?.cameraMoves.map((m) => <option key={m} value={m}>{title(m)}</option>)}</select></label>
          <Button small icon="camera" busy={!!job || busy === 'm'} reason={firstReason(lock, gates.motion, !scene.image && 'Generate this scene\'s picture first.')} onClick={() => void apply()}>{scene.motion ? 'Re-render' : 'Render'} camera move</Button>
        </div>
        {scene.motion && <p className="muted small">{scene.motion.method}. 1080×1920, 30 fps.</p>}
      </div>
    </article>
  );
}

export default function Camera({ project, reload }: TabProps) {
  const { system } = useStudio();
  const caps = system?.capabilities;
  return (
    <div className="stack gap">
      <Notice tone="info" title="Depth-parallax camera move on a real image, not generative video">A depth model separates foreground from background, then the camera glides through the picture so near things move more than far things. The face stays exactly as generated, with no identity drift. Subjects do not move on their own.</Notice>
      <Notice tone="warn" title="Generative video models: unavailable here">{caps?.video.reason || 'No video model is integrated.'}</Notice>
      <div className="clips">{project.plan!.scenes.map((s) => <ClipCard key={s.id} project={project} scene={s} reload={reload} />)}</div>
      <Card title="Available moves"><p className="muted small">{(useStudio().options?.cameraMoves || []).map(title).join(' · ')}</p></Card>
    </div>
  );
}
