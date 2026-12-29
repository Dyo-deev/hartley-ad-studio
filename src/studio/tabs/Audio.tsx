/** Narrator, recordings per scene, music, effects and the mix. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useGates, useStudio } from '../core';
import { AssetPicker } from '../media';
import { Button, Card, Chip, Empty, Field, Notice, Switch, fmtSecs, title } from '../ui';
import type { Asset, Project, Scene, TlSettings } from '../types';
import { PRODUCING_REASON, isProducing, spokenText, useProjectJobs, useSceneJob, type TabProps } from './common';

function Narrator({ project, reload, lock }: TabProps & { lock: string | null }) {
  const { options } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const b = project.brief;
  const [playing, setPlaying] = useState('');
  const [speed, setSpeed] = useState(b.speed);
  useEffect(() => { setSpeed(b.speed); }, [b.speed]);
  const player = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => player.current?.pause(), []);
  const voices = useMemo(() => (options?.voices || []).filter((v) => v.lang === b.language), [options, b.language]);
  const set = (p: object) => run('v', async () => { await api.patch(`/api/projects/${project.id}`, { brief: p }); await reload(); });
  const listen = (id: string) => {
    if (playing === id) { player.current?.pause(); setPlaying(''); return; }
    void run(`p-${id}`, async () => { const r = await api.post<{ url: string }>('/api/voices/preview', { voice: id, speed: b.speed }); player.current?.pause(); const a = new Audio(r.url); player.current = a; a.onended = () => setPlaying(''); setPlaying(id); await a.play(); });
  };
  return (
    <Card title="Narrator">
      <div className="form-grid">
        <Field label="Language of the video" hint="The words are not translated. Change them in the Script tab."><select value={b.language} disabled={!!lock} onChange={(e) => void set({ language: e.target.value })}>{options?.languages.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
        <Field label={`Speaking speed: ${speed.toFixed(2)}`}><input type="range" min={0.8} max={1.25} step={0.05} value={speed} disabled={!!lock} onChange={(e) => setSpeed(Number(e.target.value))} onPointerUp={() => { if (speed !== b.speed) void set({ speed }); }} onKeyUp={() => { if (speed !== b.speed) void set({ speed }); }} /></Field>
      </div>
      <div className="voice-grid">{voices.map((v) => (
        <div key={v.id} className={`voice ${v.id === b.voice ? 'on' : ''}`}>
          <div><strong>{v.name}</strong><span className="muted small block">{title(v.gender)}, {v.accent}</span></div>
          <div className="row tight"><Button small variant="ghost" icon={playing === v.id ? 'pause' : 'play'} busy={busy === `p-${v.id}`} reason={gates.tts} aria-label={`Listen to ${v.name}`} onClick={() => listen(v.id)} />
            <Button small disabled={v.id === b.voice} reason={lock} busy={busy === 'v'} onClick={() => void set({ voice: v.id })}>{v.id === b.voice ? 'In use' : 'Use'}</Button></div>
        </div>
      ))}</div>
    </Card>
  );
}

function SceneVoice({ project, s, lock, reload }: TabProps & { s: Scene; lock: string | null }) {
  const gates = useGates();
  const { busy, run } = useAction();
  const [pick, setPick] = useState(false);
  const job = useSceneJob(project, ['scene-voice'], s.index);
  const base = `/api/projects/${project.id}/scenes/${s.id}/voice`;
  const words = spokenText(s);
  const a = s.audio;
  const use = (x: Asset) => { setPick(false); void run('own', async () => { await api.post(base, { asset: x.id }); await reload(); }, 'Adding your recording'); };
  return (
    <li className="list-row col">
      <div className="row between wrap tight"><div className="grow"><strong>Scene {s.index}</strong> <span className="muted small">{words || 'No speech'}</span></div>
        <div className="row tight wrap">{a?.stale && <Chip tone="warn">Changed, record again</Chip>}{a?.uploaded && <Chip tone="info">Your recording</Chip>}
          <Button small icon="mic" busy={!!job || busy === 'rec'} reason={firstReason(lock, gates.tts, !words && 'This scene has no words.')} onClick={() => void run('rec', async () => { await api.post(base, {}); await reload(); })}>{a?.voicePath ? 'Record again' : 'Record'}</Button>
          <Button small icon="upload" reason={lock} busy={busy === 'own'} onClick={() => setPick(true)}>My recording</Button></div></div>
      {job && <span className="muted small">{job.state === 'queued' ? job.waiting || 'Waiting for its turn' : job.message}</span>}
      {a?.voicePath && <div className="row wrap tight"><audio controls preload="none" src={mediaUrl(project.id, a.voicePath)} className="audio-el sm" /><span className="muted small">{fmtSecs(a.voiceSeconds)}{a.alignCoverage != null && a.alignCoverage < 0.85 ? `. Only ${Math.round(a.alignCoverage * 100)}% of the words were recognised: listen if they are clear.` : ''}</span></div>}
      {pick && <AssetPicker kinds={['audio']} title={`Recording for scene ${s.index}`} onClose={() => setPick(false)} onPick={use} note="At most 30 seconds. The captions follow your recording." />}
    </li>
  );
}

function Mix({ project, reload, lock }: TabProps & { lock: string | null }) {
  const { busy, run } = useAction();
  const tl = project.timeline;
  const [s, setS] = useState<TlSettings | null>(tl?.settings ?? null);
  useEffect(() => { setS(project.timeline?.settings ?? null); }, [project.timeline?.settings]);
  if (!tl || !s) return <Card title="Mix"><p className="muted">The levels of voice, music and effects can be set as soon as the timeline is built.</p></Card>;
  const set = (p: Partial<TlSettings>) => setS({ ...s, ...p });
  const level = (label: string, key: 'voiceVolume' | 'musicVolume' | 'sfxVolume') => <Field label={`${label}: ${Math.round(s[key] * 100)}%`}><input type="range" min={0} max={1.5} step={0.05} value={s[key]} onChange={(e) => set({ [key]: Number(e.target.value) } as Partial<TlSettings>)} /></Field>;
  const dirty = JSON.stringify(s) !== JSON.stringify(tl.settings);
  return (
    <Card title="Mix" actions={<Button small variant="primary" icon="save" disabled={!dirty} reason={lock} busy={busy === 'mix'} onClick={() => void run('mix', async () => { await api.put(`/api/projects/${project.id}/timeline`, { ...tl, settings: s }); await reload(); }, 'Saved. You hear it in the next export.')}>Save mix</Button>}>
      <div className="form-grid">{level('Voice', 'voiceVolume')}{level('Music', 'musicVolume')}{level('Effects', 'sfxVolume')}<Field label={`Loudness: ${s.loudness} LUFS`} hint="TikTok plays videos at about -14."><input type="range" min={-20} max={-10} step={1} value={s.loudness} onChange={(e) => set({ loudness: Number(e.target.value) })} /></Field></div>
      <div className="row wrap"><Switch checked={s.music} onChange={(v) => set({ music: v })} label="Music" /><Switch checked={s.sfx} onChange={(v) => set({ sfx: v })} label="Effects" /><Switch checked={s.duck} onChange={(v) => set({ duck: v })} label="Music softer under the voice" /></div>
    </Card>
  );
}

function Music({ project, reload, lock }: { project: Project; reload: () => Promise<void>; lock: string | null }) {
  const { options } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [pick, setPick] = useState(false);
  const jobs = useProjectJobs(project, 'sound-bed');
  const plan = project.plan!; const m = plan.music; const base = `/api/projects/${project.id}`;
  const effects = plan.scenes.filter((s) => s.audio?.sfx?.length);
  return (
    <Card title="Music and sound effects" actions={<Button small icon="music" busy={jobs.length > 0 || busy === 'snd'} reason={firstReason(lock, gates.runtime)} onClick={() => void run('snd', async () => { await api.post(`${base}/sound`, {}); await reload(); })}>{m.path && !m.stale ? 'Make again' : 'Make music and effects'}</Button>}>
      <div className="row end wrap">
        <Field label="Style"><select value={plan.music.style} disabled={!!lock || m.uploaded} onChange={(e) => void run('ms', async () => { await api.patch(`${base}/plan`, { music: { style: e.target.value } }); await reload(); })}>{options?.musicStyles.map((s) => <option key={s} value={s}>{title(s)}</option>)}</select></Field>
        <Button small icon="upload" reason={lock} busy={busy === 'own'} onClick={() => setPick(true)}>Use my own music</Button>
        {m.uploaded && <Button small variant="ghost" icon="x" reason={lock} onClick={() => void run('own', async () => { await api.post(`${base}/music`, { asset: null }); await reload(); })}>Back to studio music</Button>}
        {m.stale && <Chip tone="warn">Changed, make it again</Chip>}
      </div>
      {m.path ? <><audio controls preload="none" src={mediaUrl(project.id, m.path)} className="audio-el" /><p className="muted small">{m.uploaded ? `Your file: ${m.name}. Make sure you may use it.` : `Made by the studio${m.bpm ? `, ${m.bpm} beats per minute` : ''}. Free to use anywhere.`}</p></> : <p className="muted small mt-s">{project.brief.music === false ? 'This video has no music. Use your own file, or turn music on in the mix.' : 'No music yet.'}</p>}
      {effects.length > 0 && <ul className="list">{effects.map((s) => s.audio!.sfx.map((x) => <li key={x.path} className="list-row"><span className="grow">Scene {s.index}: {title(x.name)}</span><audio controls preload="none" src={mediaUrl(project.id, x.path)} className="audio-el sm" /></li>))}</ul>}
      {pick && <AssetPicker kinds={['audio']} title="Choose music" onClose={() => setPick(false)} onPick={(a) => { setPick(false); void run('own', async () => { await api.post(`${base}/music`, { asset: a.id }); await reload(); }); }} note="Only use music you are allowed to publish." />}
    </Card>
  );
}

export default function AudioTab(props: TabProps) {
  const { project, reload } = props;
  const { system } = useStudio();
  const { busy, run } = useAction();
  const gates = useGates();
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const scenes = project.plan!.scenes;
  const open = scenes.filter((s) => spokenText(s) && !s.audio?.uploaded && (!s.audio?.voicePath || s.audio.stale));
  const lips = system?.capabilities.lipSync;
  const all = () => run('all', async () => { for (const s of open) await api.post(`/api/projects/${project.id}/scenes/${s.id}/voice`, {}); await reload(); });
  return (
    <div className="stack gap">
      <Narrator {...props} lock={lock} />
      <Card title="Recordings" actions={open.length > 0 && <Button small variant="primary" icon="mic" busy={busy === 'all'} reason={firstReason(lock, gates.tts)} onClick={() => void all()}>Record {open.length === scenes.length ? 'all scenes' : `${open.length} missing`}</Button>}>
        {!scenes.some((s) => spokenText(s) || s.audio?.voicePath) ? <Empty title="Nothing is said yet">Write the words in the Script tab, or add your own recording to a scene below.</Empty> : null}
        <ul className="list">{scenes.map((s) => <SceneVoice key={s.id} {...props} s={s} lock={lock} />)}</ul>
        {lips && !lips.available ? <Notice title="Lip-sync is not ready">{lips.reason}</Notice> : <p className="muted small">To let a mouth follow a voice, switch on "Lips follow the voice" for that scene on the Scenes tab.</p>}
      </Card>
      <Music {...props} lock={lock} />
      <Mix {...props} lock={lock} />
    </div>
  );
}
