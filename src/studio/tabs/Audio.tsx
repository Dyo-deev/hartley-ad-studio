import { useMemo, useRef, useState } from 'react';
import { api, mediaUrl } from '../api';
import { firstReason, useAction, useGates, useStudio } from '../core';
import { Button, Card, Chip, Field, Icon, Notice, title } from '../ui';
import { PRODUCING_REASON, isProducing, useProjectJobs, type TabProps } from './common';
import Mix from './Mix';

export default function AudioTab(props: TabProps) {
  const { project, reload } = props;
  const { options, system } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const plan = project.plan!;
  const [lang, setLang] = useState(project.brief.language);
  const [gender, setGender] = useState('all');
  const [playing, setPlaying] = useState('');
  const player = useRef<HTMLAudioElement | null>(null);
  const soundJobs = useProjectJobs(project, 'sound-bed');
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const voices = useMemo(() => (options?.voices || []).filter((v) => v.lang === lang && (gender === 'all' || v.gender === gender)), [options, lang, gender]);
  const caps = system?.capabilities;

  const preview = (voiceId: string) => run(`p-${voiceId}`, async () => {
    const r = await api.post<{ url: string }>('/api/voices/preview', { voice: voiceId, speed: project.brief.speed });
    player.current?.pause();
    const a = new Audio(r.url);
    player.current = a;
    a.onended = () => setPlaying('');
    setPlaying(voiceId);
    await a.play();
  });
  const useVoice = (voiceId: string) => run('v', async () => { await api.patch(`/api/projects/${project.id}`, { brief: { voice: voiceId } }); await reload(); }, 'Narrator changed. Use “Re-record all scenes” to apply it.');
  const rerecord = () => run('rr', async () => { for (const s of plan.scenes) await api.post(`/api/projects/${project.id}/scenes/${s.id}/voice`, {}); await reload(); }, 'Re-recording every scene');
  const setMusic = (style: string) => run('ms', async () => { await api.patch(`/api/projects/${project.id}/plan`, { music: { style } }); await reload(); }, 'Music style changed. Compose to apply it.');
  const compose = () => run('snd', async () => { await api.post(`/api/projects/${project.id}/sound`, {}); await reload(); }, 'Composing music and effects');
  const narrator = options?.voices.find((v) => v.id === project.brief.voice);
  const sfxScenes = plan.scenes.filter((s) => s.audio?.sfx?.length);

  return (
    <div className="stack gap">
      <Notice tone="info" title="Voices are neural; music and effects are synthesised">Voices come from Kokoro, a neural text-to-speech model. Music and sound effects are procedural synthesis (oscillators, plucked strings, filtered noise), not AI-generated audio, so they are clean and royalty-free but simpler than recorded music.</Notice>

      <Card title="Narrator" actions={<Button small icon="mic" busy={busy === 'rr'} reason={firstReason(lock, gates.tts)} onClick={() => void rerecord()}>Re-record all scenes</Button>}>
        <p>Current narrator: <strong>{narrator ? `${narrator.name} (${narrator.gender}, ${narrator.accent})` : project.brief.voice}</strong> · speed {project.brief.speed.toFixed(2)}×</p>
        {caps && !caps.tts.available && <Notice tone="warn">The Kokoro voice model is not installed. Open Models to install it.</Notice>}
        <div className="row wrap">
          <Field label="Language"><select value={lang} onChange={(e) => setLang(e.target.value)}>{options?.languages.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
          <Field label="Voice type"><select value={gender} onChange={(e) => setGender(e.target.value)}><option value="all">All</option><option value="female">Female</option><option value="male">Male</option></select></Field>
        </div>
        {lang !== project.brief.language && <p className="muted small">This video is written in a different language; a narrator must match it to be used.</p>}
        <div className="voice-grid">
          {voices.map((v) => (
            <div key={v.id} className={`voice ${v.id === project.brief.voice ? 'on' : ''}`}>
              <div><strong>{v.name}</strong><span className="muted small block">{v.gender} · {v.accent}</span></div>
              <div className="row tight">
                <Button small variant="ghost" icon={playing === v.id ? 'pause' : 'play'} busy={busy === `p-${v.id}`} reason={gates.tts} onClick={() => (playing === v.id ? (player.current?.pause(), setPlaying('')) : void preview(v.id))} aria-label={`Preview ${v.name}`}>Preview</Button>
                <Button small disabled={v.id === project.brief.voice} reason={lang !== project.brief.language ? 'Choose a voice in the video\'s language.' : null} busy={busy === 'v'} onClick={() => void useVoice(v.id)}>{v.id === project.brief.voice ? 'In use' : 'Use'}</Button>
              </div>
            </div>
          ))}
          {!voices.length && <p className="muted">No voices match.</p>}
        </div>
        <p className="muted small">Characters keep their own voices; edit them in the Characters tab.</p>
      </Card>

      <Card title="Music" actions={<Button small icon="music" busy={!!soundJobs.length || busy === 'snd'} reason={firstReason(lock, gates.runtime)} onClick={() => void compose()}>Compose music and effects</Button>}>
        <div className="row end wrap">
          <Field label="Style"><select value={plan.music.style} onChange={(e) => void setMusic(e.target.value)} disabled={project.brief.music === false}>{options?.musicStyles.map((s) => <option key={s} value={s}>{title(s)}</option>)}</select></Field>
          {plan.music.stale && <Chip tone="warn">stale: compose to apply</Chip>}
          {project.brief.music === false && <Chip>Music turned off in the brief</Chip>}
        </div>
        {plan.music.path ? (
          <div><audio controls preload="none" src={mediaUrl(project.id, plan.music.path)} className="audio-el" />
            <p className="muted small">{plan.music.bpm ? `${plan.music.bpm} BPM` : ''}{plan.music.key ? ` · key of ${plan.music.key}` : ''} · {plan.music.method || 'procedural synthesis (non-neural)'}</p></div>
        ) : <p className="muted">No music composed yet.</p>}
      </Card>

      <Card title="Sound effects per scene">
        {!sfxScenes.length ? <p className="muted">No sound effects yet. Pick them per scene in the Storyboard, then compose.</p> : (
          <ul className="list">{sfxScenes.map((s) => (
            <li key={s.id} className="list-row col"><strong>Scene {s.index}</strong>
              {s.audio!.sfx.map((x) => <div key={x.path} className="row between wrap tight"><span><Icon name="wave" size={15} /> {title(x.name)} <span className="muted small">{x.seconds.toFixed(1)} s</span></span><audio controls preload="none" src={mediaUrl(project.id, x.path)} className="audio-el sm" /></div>)}</li>
          ))}</ul>
        )}
      </Card>

      <Mix {...props} />
    </div>
  );
}
