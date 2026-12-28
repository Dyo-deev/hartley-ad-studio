import { useMemo, useState } from 'react';
import { api } from './api';
import { navigate, useAction, useGates, useStudio, firstReason } from './core';
import { Button, Card, Chip, Field, Notice, PageHead, Reason, Seg, Switch, Icon } from './ui';
import type { Project } from './types';

interface Char { name: string; appearance: string; wardrobe: string; gender: 'female' | 'male' }

export default function Create() {
  const { options, system } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [idea, setIdea] = useState('');
  const [mode, setMode] = useState('cinematic');
  const [duration, setDuration] = useState(20);
  const [language, setLanguage] = useState('en-gb');
  const [voice, setVoice] = useState('');
  const [speed, setSpeed] = useState(1);
  const [quality, setQuality] = useState('standard');
  const [captions, setCaptions] = useState(true);
  const [captionStyle, setCaptionStyle] = useState('word-pop');
  const [music, setMusic] = useState('auto');
  const [sfx, setSfx] = useState(true);
  const [script, setScript] = useState('');
  const [style, setStyle] = useState('');
  const [planner, setPlanner] = useState<'auto' | 'template'>('auto');
  const [chars, setChars] = useState<Char[]>([]);

  const caps = system?.capabilities;
  const m = options?.modes.find((x) => x.id === mode);
  const voices = useMemo(() => (options?.voices || []).filter((v) => v.lang === language), [options, language]);
  const sceneCount = m ? Math.max(3, Math.min(10, Math.round(duration / m.sceneSec))) : 0;
  const perImage = caps?.image.secondsPerImage;
  const imageCount = sceneCount + chars.length;
  const llm = caps?.planner.llm;

  if (!options || !caps) return null;

  const body = () => ({
    idea, mode, durationSec: duration, language, voice: voice || undefined, speed, quality, captions, captionStyle, sfx, script: script || undefined, style: style || undefined,
    music: music === 'auto' ? undefined : music === 'off' ? false : music, characters: chars.filter((c) => c.name.trim() || c.appearance.trim()),
  });
  const ideaOk = idea.trim().length >= 3;
  const create = async (produce: boolean) => {
    const p = await run(produce ? 'produce' : 'plan', async () => {
      const proj = await api.post<Project>('/api/projects', body());
      if (produce) await api.post(`/api/projects/${proj.id}/produce`, { planner });
      else await api.post(`/api/projects/${proj.id}/plan`, { planner });
      return proj;
    });
    if (p) navigate(`/p/${p.id}/storyboard`);
  };
  const produceReason = firstReason(!ideaOk && 'Write your idea first.', gates.runtime, gates.image, gates.motion, gates.tts, gates.render, gates.qc, captions && !caps.captions.available && 'The caption font is not installed. Open Models.');
  const planReason = firstReason(!ideaOk && 'Write your idea first.');
  const setChar = (i: number, patch: Partial<Char>) => setChars((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <div className="page create">
      <PageHead title="Create a video" sub="Describe the idea. The Director writes the script, builds a storyboard, generates every picture and voice locally, edits and renders a 9:16 MP4." />

      <Card title="1. The idea">
        <Field label="What is the video about?" hint="One or two sentences are enough. The more specific, the better the story.">
          <textarea value={idea} onChange={(e) => setIdea(e.target.value)} rows={4} maxLength={1200} placeholder="e.g. A night-shift librarian finds a book that describes tomorrow in her own handwriting." />
        </Field>
        <Field label="Your own narration (optional)" hint="If you paste a script, the Director keeps your wording and splits it across the scenes.">
          <textarea value={script} onChange={(e) => setScript(e.target.value)} rows={3} maxLength={3000} />
        </Field>
      </Card>

      <Card title="2. Production mode">
        <div className="mode-grid" role="radiogroup" aria-label="Production mode">
          {options.modes.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={mode === x.id} className={`mode ${mode === x.id ? 'on' : ''}`} onClick={() => setMode(x.id)}>
              <strong>{x.name}</strong>
              <span>{x.blurb}</span>
            </button>
          ))}
        </div>
        {m && <p className="arc"><strong>Story arc:</strong> {m.arc.join(' → ')}</p>}
      </Card>

      <Card title="3. Length, voice and look">
        <div className="form-grid">
          <Field label={`Length: ${duration} seconds`} hint={`About ${sceneCount} scenes of roughly ${m?.sceneSec ?? 5} s each.`}>
            <input type="range" min={10} max={60} step={1} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
          </Field>
          <Field label="Language">
            <select value={language} onChange={(e) => { setLanguage(e.target.value); setVoice(''); }}>{options.languages.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          </Field>
          <Field label="Narrator voice" hint={language.startsWith('en') ? undefined : 'No speech recogniser for this language: caption timing is approximate.'}>
            <select value={voice} onChange={(e) => setVoice(e.target.value)}>
              <option value="">Default for this language</option>
              {voices.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.gender} · {v.accent}</option>)}
            </select>
          </Field>
          <Field label={`Speaking speed: ${speed.toFixed(2)}×`}>
            <input type="range" min={0.7} max={1.3} step={0.05} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
          </Field>
          <Field label="Image quality" hint="Draft is the fastest way to check a story before spending minutes per picture.">
            <select value={quality} onChange={(e) => setQuality(e.target.value)}>{options.qualities.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}</select>
          </Field>
          <Field label="Extra visual direction (optional)" hint="Added to every scene's image prompt, e.g. “rainy London, 1990s”.">
            <input value={style} onChange={(e) => setStyle(e.target.value)} maxLength={200} />
          </Field>
        </div>
      </Card>

      <Card title="4. Sound and captions">
        <div className="form-grid">
          <Field label="Music" hint={`${caps.music.method}: synthesised, not AI-generated.`}>
            <select value={music} onChange={(e) => setMusic(e.target.value)}>
              <option value="auto">Automatic for the mode ({m?.music})</option>
              <option value="off">No music</option>
              {options.musicStyles.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="Captions">
            <div className="stack">
              <Switch checked={captions} onChange={setCaptions} label="Burn captions into the video" disabled={!caps.captions.available} />
              {captions && <select value={captionStyle} onChange={(e) => setCaptionStyle(e.target.value)} aria-label="Caption style">{Object.entries(options.captionStyles).map(([k, d]) => <option key={k} value={k}>{k} — {d}</option>)}</select>}
            </div>
          </Field>
          <Field label="Sound effects"><Switch checked={sfx} onChange={setSfx} label="Add sound effects where the story calls for them" /></Field>
        </div>
      </Card>

      <Card title="5. Recurring characters (optional)" actions={<Button small icon="plus" disabled={chars.length >= 3} onClick={() => setChars((c) => [...c, { name: '', appearance: '', wardrobe: '', gender: 'female' }])}>Add character</Button>}>
        {!chars.length && <p className="muted">No fixed characters. The Director may invent them from your idea, or the video can be about places and things. Fixed characters keep the same face and clothing in every scene.</p>}
        {chars.map((c, i) => (
          <div key={i} className="char-row">
            <Field label="Name"><input value={c.name} onChange={(e) => setChar(i, { name: e.target.value })} maxLength={40} /></Field>
            <Field label="Voice type"><select value={c.gender} onChange={(e) => setChar(i, { gender: e.target.value as Char['gender'] })}><option value="female">Female voice</option><option value="male">Male voice</option></select></Field>
            <Field label="Appearance" hint="Age, hair, face, build. Fictional people only." wide><input value={c.appearance} onChange={(e) => setChar(i, { appearance: e.target.value })} maxLength={200} placeholder="woman in her 30s, shoulder-length auburn hair, freckles" /></Field>
            <Field label="Wardrobe" wide><input value={c.wardrobe} onChange={(e) => setChar(i, { wardrobe: e.target.value })} maxLength={120} placeholder="green wool coat, grey scarf" /></Field>
            <Button small variant="ghost" icon="trash" onClick={() => setChars((cs) => cs.filter((_, j) => j !== i))} aria-label={`Remove character ${i + 1}`}>Remove</Button>
          </div>
        ))}
      </Card>

      <Card title="6. Script writer and estimate">
        <Seg label="Script writer" value={planner} onChange={setPlanner} options={[
          { id: 'auto', label: llm ? 'Local language model' : 'Automatic (template)' },
          { id: 'template', label: 'Template planner' }]} />
        {!llm && <Notice tone="warn" title="The local language model is not installed.">The Director will use the template planner, which builds the structure from your idea but cannot write a real script. Install “Qwen3 4B” and “llama.cpp” in Models for a written script, or paste your own narration above.</Notice>}
        <ul className="estimate">
          <li><Icon name="film" size={16} /> {sceneCount} scenes, {imageCount} pictures to generate</li>
          <li><Icon name="clock" size={16} /> {perImage ? `About ${Math.round(perImage / 60 * 10) / 10} min per picture at standard quality on this CPU, so roughly ${Math.round((imageCount * perImage) / 60)} min of picture generation alone` : 'Generation time depends on this machine'}</li>
          <li><Icon name="camera" size={16} /> Camera moves are depth-based motion on real pictures, not generated video</li>
          <li><Icon name="mic" size={16} /> Speech is voice-over: characters are never shown speaking</li>
        </ul>
        <div className="row wrap">
          <Button variant="primary" icon="film" busy={busy === 'produce'} reason={produceReason} onClick={() => void create(true)}>Produce full video</Button>
          <Button icon="edit" busy={busy === 'plan'} reason={planReason} onClick={() => void create(false)}>Write script &amp; storyboard only</Button>
          {llm !== undefined && <Chip tone={llm ? 'ok' : 'warn'}>{llm ? 'Local language model ready' : 'Template planner'}</Chip>}
        </div>
        <Reason>{produceReason && ideaOk ? produceReason : null}</Reason>
      </Card>
    </div>
  );
}
