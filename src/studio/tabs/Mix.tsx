import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAction, useStudio } from '../core';
import { Button, Card, Field, Notice, Switch } from '../ui';
import type { TlSettings } from '../types';
import type { TabProps } from './common';

/** Mix and master settings stored in the timeline (PUT /timeline). */
export default function Mix({ project, reload }: TabProps) {
  const { options } = useStudio();
  const { busy, run } = useAction();
  const tl = project.timeline;
  const [s, setS] = useState<TlSettings | null>(tl?.settings ?? null);
  useEffect(() => { setS(project.timeline?.settings ?? null); }, [project.timeline?.settings]);
  if (!tl || !s) {
    const missing = project.plan!.scenes.filter((x) => !x.image && !x.motion).map((x) => x.index);
    return (
      <Card title="Mix and mastering">
        <p className="muted">The mix settings live in the timeline, which is assembled once the scenes have pictures.</p>
        <Button icon="film" busy={busy === 'asm'} reason={missing.length ? `Scenes ${missing.join(', ')} have no picture yet.` : null} onClick={() => void run('asm', async () => { await api.post(`/api/projects/${project.id}/assemble`, {}); await reload(); }, 'Timeline assembled')}>Assemble timeline</Button>
      </Card>
    );
  }
  const set = (patch: Partial<TlSettings>) => setS((x) => (x ? { ...x, ...patch } : x));
  const dirty = JSON.stringify(s) !== JSON.stringify(tl.settings);
  const save = () => run('mix', async () => { await api.put(`/api/projects/${project.id}/timeline`, { ...tl, settings: s }); await reload(); }, 'Mix saved. It applies the next time you render.');
  const slider = (label: string, key: 'voiceVolume' | 'musicVolume' | 'sfxVolume', max = 1.5) => (
    <Field label={`${label}: ${Math.round(s[key] * 100)}%`}><input type="range" min={0} max={max} step={0.05} value={s[key]} onChange={(e) => set({ [key]: Number(e.target.value) } as Partial<TlSettings>)} /></Field>
  );
  return (
    <Card title="Mix and mastering" actions={<Button small variant="primary" icon="save" disabled={!dirty} busy={busy === 'mix'} onClick={() => void save()}>Save mix</Button>}>
      <div className="form-grid">
        {slider('Voice level', 'voiceVolume')}
        {slider('Music level', 'musicVolume')}
        {slider('Sound-effect level', 'sfxVolume')}
        <Field label={`Loudness target: ${s.loudness} LUFS`} hint="TikTok-friendly is around −14."><input type="range" min={-20} max={-10} step={1} value={s.loudness} onChange={(e) => set({ loudness: Number(e.target.value) })} /></Field>
        <Field label="Music"><Switch checked={s.music} onChange={(v) => set({ music: v })} label="Include the music bed" /></Field>
        <Field label="Sound effects"><Switch checked={s.sfx} onChange={(v) => set({ sfx: v })} label="Include sound effects" /></Field>
        <Field label="Ducking"><Switch checked={s.duck} onChange={(v) => set({ duck: v })} label="Lower the music under the voice" /></Field>
        <Field label="Captions"><Switch checked={s.captions} onChange={(v) => set({ captions: v })} label="Burn in captions" /></Field>
        {s.captions && <Field label="Caption style"><select value={s.captionStyle} onChange={(e) => set({ captionStyle: e.target.value })}>{Object.keys(options?.captionStyles || {}).map((k) => <option key={k}>{k}</option>)}</select></Field>}
        {s.captions && <Field label="Caption accent colour"><input type="color" value={s.captionAccent} onChange={(e) => set({ captionAccent: e.target.value })} aria-label="Caption accent colour" /></Field>}
      </div>
      <Notice tone="info">The final mix is compressed, ducked, loudness-normalised and limited by FFmpeg. Quality control measures the result.</Notice>
    </Card>
  );
}
