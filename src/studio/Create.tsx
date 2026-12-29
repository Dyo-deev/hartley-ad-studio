/** New video: from an idea (or a finished script) to a project. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { firstReason, navigate, useAction, useGates, useStudio } from './core';
import { Button, Card, Field, Icon, Notice, PageHead, Reason, Seg, Switch, WhoFields, approx, plural, title } from './ui';
import type { Project } from './types';

interface Person { name: string; kind?: 'person' | 'animal'; age?: number | null; appearance: string; wardrobe: string; gender: 'female' | 'male' }
const start = () => ({
  idea: '', script: '', hasScript: false, mode: 'cinematic', durationSec: 15, visuals: 'ai-video', look: 'cinematic', videoQuality: 'standard', language: 'en-gb', voice: '', speed: 1, speaking: 'narrator' as 'narrator' | 'camera' | 'both', captions: true, captionStyle: 'word-pop',
  music: 'auto', sfx: true, style: '', quality: 'standard', pace: 'economy' as 'economy' | 'natural', smooth: true, upscale: false, planner: 'auto', people: [] as Person[],
});
let kept = start(); // stays while the app is open

export default function Create() {
  const { options, system } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [f, setF] = useState(() => kept);
  const [estimate, setEstimate] = useState<{ scenes: number; aiScenes: number; seconds: number; length: number; speakers: string[]; narrated: boolean; measured: boolean } | null>(null);
  const [playing, setPlaying] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  useEffect(() => { kept = f; }, [f]);
  useEffect(() => () => player.current?.pause(), []);

  const { visuals, mode, videoQuality, upscale } = f;
  const script = f.hasScript ? f.script.trim() : '';
  const people = f.people.length;
  const llm = !!system?.capabilities.planner.llm && f.planner !== 'template';
  const dialogue = llm && f.speaking !== 'narrator'; const conversation = dialogue && f.speaking === 'both';
  const names = f.people.map((p) => p.name.trim()).filter(Boolean).join('|');
  const { durationSec, pace } = f;
  useEffect(() => { // the studio reads the wishes the same way it will when it writes the video
    const characters = names ? names.split('|').map((name) => ({ name })) : [];
    const t = setTimeout(() => { void api.post<NonNullable<typeof estimate>>('/api/estimate', { visuals, durationSec, mode, videoQuality, upscale, pace, script, characters, dialogue, conversation }).then(setEstimate).catch(() => setEstimate(null)); }, 300);
    return () => clearTimeout(t);
  }, [visuals, durationSec, mode, videoQuality, upscale, pace, script, names, dialogue, conversation]);
  const speakers = script ? estimate?.speakers || [] : [];

  const voices = useMemo(() => (options?.voices || []).filter((v) => v.lang === f.language), [options, f.language]);
  if (!options || !system) return null;
  const caps = system.capabilities;
  const m = options.modes.find((x) => x.id === mode);
  const voice = f.voice || undefined; // none: the studio picks one that fits the story

  const create = (then: 'plan' | 'produce' | 'blank') => run(then, async () => {
    const body = { idea: f.idea, mode, durationSec, visuals, look: f.look, videoQuality, language: f.language, voice, speed: f.speed, dialogue, conversation, captions: f.captions, captionStyle: f.captionStyle, music: f.music === 'auto' ? undefined : f.music === 'none' ? false : f.music,
      sfx: f.sfx, style: f.style, quality: f.quality, pace: f.pace, smooth: f.smooth, upscale, script, characters: f.people.filter((p) => p.name.trim()), blank: then === 'blank' };
    const p = await api.post<Project>('/api/projects', body);
    if (then !== 'blank') await api.post(`/api/projects/${p.id}/${then}`, { planner: f.planner });
    kept = start();
    navigate(`/p/${p.id}/${then === 'blank' ? 'scenes' : 'script'}`);
  });
  const listen = () => run('listen', async () => {
    if (playing) { player.current?.pause(); setPlaying(false); return; }
    const r = await api.post<{ url: string }>('/api/voices/preview', { voice, speed: f.speed });
    const a = new Audio(r.url); player.current = a; a.onended = () => setPlaying(false);
    setPlaying(true); await a.play();
  });
  const person = (i: number, p: Partial<Person>) => set({ people: f.people.map((x, k) => (k === i ? { ...x, ...p } : x)) });

  const noIdea = f.idea.trim().length < 3 && 'Write your idea first.';
  const visualGate = visuals === 'camera-move' ? firstReason(gates.image, gates.motion) : visuals === 'mixed' ? firstReason(gates.textVideo, gates.image, gates.motion) : gates.textVideo;
  const makeReason = firstReason(noIdea, visualGate, gates.tts, gates.render, f.captions && gates.captions);

  return (
    <div className="page create">
      <PageHead title="New video" sub="Write what the video is about. The studio writes the script, makes every scene, records the voice, adds music and captions and exports an upright video for TikTok, Reels and Shorts." />

      <Card>
        <Field label="What is your video about?"><textarea rows={4} value={f.idea} maxLength={1200} onChange={(e) => set({ idea: e.target.value })} placeholder="A lighthouse keeper finds a message in a bottle with tomorrow's date on it" /></Field>
        <div className="mt-s"><Switch checked={f.hasScript} onChange={(v) => set({ hasScript: v })} label="I already have the words" /></div>
        {f.hasScript && <Field label="Your script" hint={dialogue ? 'Every word is kept. Write a name before a line to let that person say it, for example "Rosa: Good morning!".' : 'Every word is kept and divided over the scenes.'}><textarea rows={6} value={f.script} maxLength={3000} onChange={(e) => set({ script: e.target.value })} /></Field>}
        {speakers.length > 0 && <p className="small mt-s"><Icon name="user" size={14} /> {speakers.length === 1 ? `${speakers[0]} speaks` : `${speakers.slice(0, -1).join(', ')} and ${speakers.at(-1)} speak`}{estimate?.narrated ? '. The narrator reads the other lines.' : '.'}</p>}
      </Card>

      <Card title="Kind of video">
        <div className="pills" role="radiogroup" aria-label="Kind of video">{options.modes.map((x) => <button key={x.id} type="button" role="radio" aria-checked={x.id === mode} className={`pill ${x.id === mode ? 'on' : ''}`} onClick={() => set({ mode: x.id })}>{x.name}</button>)}</div>
        {m && <p className="muted small mt-s">{m.blurb} The story goes: {m.arc.map((x) => x.toLowerCase()).join(', ')}.</p>}
        <div className="form-grid mt-s">
          {script ? <p className="muted small">{estimate?.length ? `Length: about ${estimate.length} s, as long as your words take.` : 'Your words decide the length.'}</p>
            : <Field label={`Length: about ${durationSec} s`}><input type="range" min={6} max={60} step={1} value={durationSec} onChange={(e) => set({ durationSec: Number(e.target.value) })} /></Field>}
        </div>
      </Card>

      <Card title="Pictures">
        <div className="options" role="radiogroup" aria-label="How scenes are made">{options.visualPlans.map((x) => (
          <button key={x.id} type="button" role="radio" aria-checked={x.id === visuals} className={`option ${x.id === visuals ? 'on' : ''}`} onClick={() => set({ visuals: x.id })}><strong>{x.label}</strong><span>{x.detail}</span></button>
        ))}</div>
        {visuals !== 'camera-move' && !caps.video.available && <Notice tone="warn" title="AI video cannot run here yet">{caps.video.reason}</Notice>}
        <div className="form-grid mt-s">
          <Field label="Look"><select value={f.look} onChange={(e) => set({ look: e.target.value })}>{options.videoStyles.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>
          {visuals !== 'camera-move' && <div className="field"><span className="field-label">Video quality</span><Seg label="Video quality" value={videoQuality} onChange={(v) => set({ videoQuality: v })} options={options.videoQualities.map((x) => ({ id: x.id, label: x.label }))} /><span className="field-hint">{options.videoQualities.find((x) => x.id === videoQuality)?.detail}</span></div>}
        </div>
      </Card>

      <Card title="Voice, music and captions">
        <div className="field"><span className="field-label">Who speaks</span>
          <Seg label="Who speaks" value={llm ? f.speaking : 'narrator'} onChange={(v) => set({ speaking: v as typeof f.speaking })} options={[{ id: 'narrator', label: 'Narrator' }, { id: 'camera', label: 'One person', disabled: !llm }, { id: 'both', label: 'Two people', disabled: !llm }]} />
          <span className="field-hint">{!llm ? 'People can speak when the AI writer writes the script.' : !dialogue ? 'You hear a voice, and see what it tells about.' : `Every second scene shows ${f.speaking === 'both' ? 'two people talking to each other' : 'somebody talking to the camera'}; the scenes between show what it is about. ${caps.lipSync.available ? 'Lips follow the voices.' : `Lips do not follow the voices: ${caps.lipSync.reason.replace(/^./, (x) => x.toLowerCase())}`}`}</span></div>
        <div className="form-grid mt-s">
          <Field label="Language"><select value={f.language} onChange={(e) => set({ language: e.target.value, voice: '' })}>{options.languages.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
          <div className="field"><label className="field-label" htmlFor="new-voice">Voice</label>
            <div className="row tight"><select id="new-voice" value={f.voice} onChange={(e) => { player.current?.pause(); setPlaying(false); set({ voice: e.target.value }); }}><option value="">Fits the story</option>{voices.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.gender})</option>)}</select>
              <Button type="button" icon={playing ? 'pause' : 'play'} busy={busy === 'listen'} reason={firstReason(gates.tts, !f.voice && 'Choose a voice to hear it.')} onClick={() => void listen()}>{playing ? 'Stop' : 'Listen'}</Button></div></div>
          <Field label="Music"><select value={f.music} onChange={(e) => set({ music: e.target.value })}><option value="auto">Matches the kind of video</option><option value="none">No music</option>{options.musicStyles.map((s) => <option key={s} value={s}>{title(s)}</option>)}</select></Field>
          {f.captions && <Field label="Caption style" hint={options.captionStyles[f.captionStyle]}><select value={f.captionStyle} onChange={(e) => set({ captionStyle: e.target.value })}>{Object.keys(options.captionStyles).map((k) => <option key={k} value={k}>{title(k)}</option>)}</select></Field>}
        </div>
        <div className="row wrap mt-s">
          <div className="switches">
            <Switch checked={f.captions} onChange={(v) => set({ captions: v })} label="Captions" />
            <Switch checked={f.sfx} onChange={(v) => set({ sfx: v })} label="Sound effects" />
          </div>
        </div>
      </Card>

      <Card title="Who is in the video" actions={<Button small icon="plus" disabled={people >= options.maxCharacters} onClick={() => set({ people: [...f.people, { name: '', appearance: '', wardrobe: '', gender: 'female' }] })}>Add a person</Button>}>
        {!people ? <p className="muted small">Optional. Without this the script invents people only when the story needs them. A person you describe here looks the same in every scene.</p> : f.people.map((p, i) => (
          <div key={i} className="char-row">
            <Field label="Name"><input value={p.name} maxLength={40} onChange={(e) => person(i, { name: e.target.value })} /></Field>
            <WhoFields value={p} onChange={(w) => person(i, w)} />
            <Field label="Looks"><input value={p.appearance} maxLength={200} onChange={(e) => person(i, { appearance: e.target.value })} placeholder={p.kind === 'animal' ? 'golden retriever, light fur' : 'grey beard, blue eyes'} /></Field>
            <Field label="Clothes"><input value={p.wardrobe} maxLength={120} onChange={(e) => person(i, { wardrobe: e.target.value })} placeholder={p.kind === 'animal' ? 'red collar' : 'dark blue wool coat'} /></Field>
            <Button small variant="ghost" icon="trash" onClick={() => set({ people: f.people.filter((_, k) => k !== i) })}>Remove</Button>
          </div>
        ))}
      </Card>

      <details className="card"><summary>More settings</summary>
        <div className="form-grid mt-s">
          <Field label="Extra style notes" hint="Added to every scene, in English."><input value={f.style} maxLength={200} onChange={(e) => set({ style: e.target.value })} placeholder="rainy evening, warm window light" /></Field>
          <Field label="Script written by"><select value={f.planner} onChange={(e) => set({ planner: e.target.value })}><option value="auto">AI writer{caps.planner.llm ? '' : ' (not installed)'}</option><option value="template">Simple template, no AI writing</option></select></Field>
          <Field label={`Speaking speed: ${f.speed.toFixed(2)}`}><input type="range" min={0.8} max={1.25} step={0.05} value={f.speed} onChange={(e) => set({ speed: Number(e.target.value) })} /></Field>
          <Field label="Speed of movement"><select value={f.pace} onChange={(e) => set({ pace: e.target.value as typeof f.pace })}><option value="economy">Slightly slowed down (faster to make)</option><option value="natural">Close to real time (slower to make)</option></select></Field>
          <Field label="Quality of still pictures"><select value={f.quality} onChange={(e) => set({ quality: e.target.value })}>{options.qualities.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>
        </div>
        <div className="switches">
          <Switch checked={f.smooth} onChange={(v) => set({ smooth: v })} disabled={!caps.video.smooth} label="Smooth motion (in-between frames, 30 fps)" />
          <Switch checked={f.upscale} onChange={(v) => set({ upscale: v })} disabled={!caps.video.upscale} label="Sharpen clips with Real-ESRGAN (much slower, small gain)" />
        </div>
      </details>

      <section className="card summary">
        <div className="grow">
          <strong>{estimate ? `${plural(estimate.scenes, 'scene')}, ${estimate.aiScenes ? `${plural(estimate.aiScenes, 'AI clip')}` : 'no AI video'}` : ' '}</strong>
          <p className="muted small">{estimate ? `Making everything takes ${approx(estimate.seconds)} on this computer. You can close the page: the work goes on.` : ''}</p>
        </div>
        <div className="row wrap">
          <Button variant="primary" icon="text" busy={busy === 'plan'} reason={noIdea || null} onClick={() => void create('plan')}>Write the script</Button>
          <Button icon="film" busy={busy === 'produce'} reason={makeReason} onClick={() => void create('produce')}>Make everything now</Button>
          <Button variant="ghost" busy={busy === 'blank'} reason={noIdea || null} onClick={() => void create('blank')}>Start empty</Button>
        </div>
        <Reason>{noIdea || makeReason}</Reason>
        <p className="muted small"><Icon name="info" size={14} /> "Write the script" lets you read and change it before the slow part starts.</p>
      </section>
    </div>
  );
}
