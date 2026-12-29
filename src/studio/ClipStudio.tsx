/** Text to video and picture to video: one clip at a time, with real progress. */
import { useEffect, useMemo, useState } from 'react';
import { api, assetUrl, downloadUrl } from './api';
import { firstReason, navigate, useAction, useGates, useStudio } from './core';
import { AssetPicker, Thumb, UploadButton, VISUAL_LABEL } from './media';
import { Button, Card, Chip, Empty, Field, Icon, Notice, PageHead, Progress, Reason, Seg, Switch, approx, elapsed, fmtSecs, title } from './ui';
import type { Asset } from './types';

interface Draft { prompt: string; quality: string; seconds: number; style: string; camera: string; pace: 'economy' | 'natural'; smooth: boolean; upscale: boolean; seed: string; picture: string; from: string }
const fresh = (): Draft => ({ prompt: '', quality: 'standard', seconds: 3, style: 'realistic', camera: 'auto', pace: 'economy', smooth: true, upscale: false, seed: '', picture: '', from: '' });
// kept while the app is open, so changing page never loses what was typed
const drafts: Record<'text' | 'picture', Draft> = { text: fresh(), picture: fresh() };

const IDEAS = {
  text: ['A golden retriever runs along a beach at sunset, splashing through shallow water', 'Steam rises from a cup of coffee on a wooden table while rain runs down the window behind it', 'A woman in a yellow raincoat walks through a night market, neon signs reflect in the puddles'],
  picture: ['She smiles, turns her head slowly and her hair moves in the wind', 'The waves roll in and the clouds drift slowly', 'He lifts the cup, takes a sip and looks out of the window'],
};

export function ClipCard({ asset: a, onReuse }: { asset: Asset; onReuse?: (a: Asset) => void }) {
  const { jobs, confirm } = useStudio();
  const { busy, run } = useAction();
  const job = jobs.active.find((j) => j.asset === a.id);
  const working = a.status === 'queued' || a.status === 'working';
  const file = a.file ? assetUrl(a.id, a.file) : '';
  const r = a.request;
  const remove = async () => {
    if (!(await confirm({ title: 'Delete this clip?', body: 'It is removed from the library. Videos that already use it keep their own copy.', confirmLabel: 'Delete', danger: true }))) return;
    await run('del', () => api.del(`/api/assets/${a.id}`));
  };
  return (
    <article className={`clipcard ${working ? 'is-working' : ''}`}>
      <div className="clipcard-media">
        {file ? <video src={file} poster={a.thumb ? assetUrl(a.id, a.thumb) : undefined} controls loop playsInline preload="none" /> : (
          <>{r?.picture && <img src={assetUrl(a.id, 'first.png')} alt="" className="dimmed" />}<span className="clipcard-wait">{working ? (a.status === 'queued' ? 'Waiting for its turn' : 'Being made') : 'No video'}</span></>
        )}
      </div>
      <div className="clipcard-body">
        <p className="clamp2">{r?.prompt || a.name}</p>
        <div className="row wrap tight">
          <Chip tone={a.visualKind === 'camera-move' ? 'neutral' : 'info'}>{VISUAL_LABEL[a.visualKind || 'upload']}</Chip>
          {a.seconds ? <Chip>{fmtSecs(a.seconds)}</Chip> : null}
          {r && <Chip>{title(r.quality)}</Chip>}
        </div>
        {working && (
          <div className="stack">
            <Progress pct={job?.pct ?? 0} label={a.name} />
            <p className="muted small">{job ? (job.state === 'queued' ? job.waiting || 'Waiting for its turn' : job.message) : 'Waiting for its turn'}</p>
            {job && <div><Button small icon="stop" onClick={() => void api.post(`/api/jobs/${job.id}/cancel`)}>Stop</Button></div>}
          </div>
        )}
        {(a.status === 'failed' || a.status === 'cancelled' || a.status === 'interrupted') && (
          <Notice tone={a.status === 'failed' ? 'fail' : 'warn'} action={<Button small icon="play" busy={busy === 'go'} onClick={() => void run('go', () => api.post(`/api/assets/${a.id}/continue`))}>Continue</Button>}>{a.error || 'Not finished.'}</Notice>
        )}
        {a.status === 'ready' && (
          <div className="row wrap tight">
            <a className="btn sm" href={downloadUrl(file, `${a.name}.mp4`)}><Icon name="download" size={15} /><span>Download</span></a>
            <Button small icon="film" busy={busy === 'proj'} onClick={() => void run('proj', async () => { const p = await api.post<{ id: string }>(`/api/assets/${a.id}/project`); navigate(`/p/${p.id}/scenes`); })}>Add voice and captions</Button>
            <Button small icon="extend" title="Start a new clip from the last frame of this one" onClick={() => navigate(`/image-to-video?continue=${a.id}`)}>Continue the shot</Button>
          </div>
        )}
        {!working && (
          <div className="row wrap tight">
            {r && onReuse && <Button small variant="ghost" icon="copy" onClick={() => onReuse(a)}>Use these settings</Button>}
            <Button small variant="ghost" icon="trash" busy={busy === 'del'} onClick={() => void remove()}>Delete</Button>
          </div>
        )}
        {a.result && (
          <details><summary>Details</summary>
            <dl className="facts compact">
              <dt>Made with</dt><dd>{a.result.model}</dd><dt>Drawn as</dt><dd>{a.result.drawn}</dd><dt>Finished as</dt><dd>1080x1920, 30 fps{a.result.smoothed ? ', in-between frames added' : ''}{a.result.upscaled ? ', sharpened' : ''}</dd>
              <dt>Time taken</dt><dd>{elapsed(a.result.elapsed * 1000)}</dd>{r && <><dt>Seed</dt><dd>{r.seed}</dd></>}
            </dl>
          </details>
        )}
      </div>
    </article>
  );
}

export default function ClipStudio({ mode, query }: { mode: 'text' | 'picture'; query: URLSearchParams }) {
  const { options, assets, system } = useStudio();
  const gates = useGates();
  const { busy, run } = useAction();
  const [d, setD] = useState<Draft>(() => drafts[mode]);
  const [picking, setPicking] = useState(false);
  const [estimate, setEstimate] = useState<{ seconds: number; frames: number; parts: number } | null>(null);
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  useEffect(() => { setD(drafts[mode]); }, [mode]);
  useEffect(() => { drafts[mode] = d; }, [mode, d]);

  // links such as "turn this picture into video" or "continue the shot" arrive here
  const picked = query.get('picture'); const before = query.get('continue');
  useEffect(() => { if (mode === 'picture' && (picked || before)) set({ picture: picked || '', from: before || '' }); }, [mode, picked, before]);

  const picture = assets.find((a) => a.id === d.picture);
  const source = assets.find((a) => a.id === d.from);
  const { quality, seconds, pace, upscale } = d;
  useEffect(() => {
    const t = setTimeout(() => { void api.post<{ seconds: number; frames: number; parts: number }>('/api/estimate', { kind: 'clip', quality, seconds, pace, upscale, picture: mode === 'picture' ? 'x' : null }).then(setEstimate).catch(() => setEstimate(null)); }, 200);
    return () => clearTimeout(t);
  }, [quality, seconds, pace, upscale, mode, system?.capabilities.video.clipSeconds]);

  const mine = useMemo(() => assets.filter((a) => a.kind === 'video' && a.source === 'generated' && a.visualKind === (mode === 'text' ? 'ai-video' : 'photo-video')), [assets, mode]);
  if (!options || !system) return null;

  const reason = firstReason(mode === 'text' ? gates.textVideo : gates.pictureVideo, mode === 'picture' && !picture && !source && 'Choose a picture first.', d.prompt.trim().length < 3 && (mode === 'text' ? 'Describe the video first.' : 'Say what should move first.'));
  const generate = () => run('go', async () => {
    await api.post('/api/clips', { prompt: d.prompt, quality, seconds, pace, style: d.style, camera: d.camera, smooth: d.smooth, upscale, seed: d.seed ? Number(d.seed) : undefined, picture: mode === 'picture' && picture ? picture.id : undefined, continueFrom: mode === 'picture' && source ? source.id : undefined });
  }, 'Added to the queue. You can leave this page: the work goes on.');
  const improve = () => run('wand', async () => { const r = await api.post<{ prompt: string }>('/api/prompt', { text: d.prompt, fromPicture: mode === 'picture' }); set({ prompt: r.prompt }); });
  const reuse = (a: Asset) => { const r = a.request!; set({ prompt: r.prompt, quality: r.quality, seconds: r.seconds, style: r.style, camera: r.camera, pace: r.pace, smooth: r.smooth, upscale: r.upscale, seed: '' }); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const style = options.videoStyles.find((x) => x.id === d.style);
  const q = options.videoQualities.find((x) => x.id === quality);

  return (
    <div className="page wide">
      <PageHead title={mode === 'text' ? 'Text to video' : 'Picture to video'} sub={mode === 'text' ? 'Describe one shot. A video model on this computer draws every frame, so people, animals, water and light really move.' : 'Choose a photo or picture and say what should happen. The video model keeps who and what is in the picture and makes it move.'} />
      <div className="studio-cols">
        <div className="stack gap">
          <Card>
            {mode === 'picture' && (
              <div className="first-frame">
                {picture ? <Thumb asset={picture} className="tall" /> : source ? <Thumb asset={source} className="tall" /> : <button type="button" className="thumb-box tall ask" onClick={() => setPicking(true)}><Icon name="image" size={26} /><span>Choose a picture</span></button>}
                <div className="stack">
                  <strong>{source ? 'Starts from the last frame of' : picture ? 'First frame' : 'First frame'}</strong>
                  <p className="muted small">{source ? source.name : picture ? picture.name : 'The video starts with this picture. Upright pictures work best; others are cropped to 9:16.'}</p>
                  <div className="row wrap tight">
                    <Button small icon="library" onClick={() => setPicking(true)}>{picture || source ? 'Change' : 'From the library'}</Button>
                    <UploadButton small kind="image" onDone={(a) => set({ picture: a.id, from: '' })} />
                  </div>
                </div>
              </div>
            )}
            <Field label={mode === 'text' ? 'What happens in the shot?' : 'What should move?'} hint="One subject and one simple movement work best. Write in English.">
              <textarea rows={5} value={d.prompt} maxLength={1200} onChange={(e) => set({ prompt: e.target.value })} placeholder={IDEAS[mode][0]} />
            </Field>
            <div className="row wrap tight mt-s">
              <Button small icon="wand" busy={busy === 'wand'} reason={firstReason(gates.writer, d.prompt.trim().length < 3 && 'Write a few words first.')} onClick={() => void improve()}>Improve my text</Button>
              {IDEAS[mode].map((x, i) => <Button key={x} small variant="ghost" onClick={() => set({ prompt: x })} aria-label={`Use example ${i + 1}`}>Example {i + 1}</Button>)}
            </div>
          </Card>

          <Card>
            <div className="form-grid">
              <Field label="Look" hint={style ? undefined : ''}><select value={d.style} onChange={(e) => set({ style: e.target.value })}>{options.videoStyles.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>
              <Field label="Camera"><select value={d.camera} onChange={(e) => set({ camera: e.target.value })}>{options.clipCameras.map((x) => <option key={x} value={x}>{x === 'auto' ? 'Let the model decide' : title(x)}</option>)}</select></Field>
              <Field label={`Length: ${seconds.toFixed(1)} s`}><input type="range" min={1.5} max={10} step={0.5} value={seconds} onChange={(e) => set({ seconds: Number(e.target.value) })} /></Field>
            </div>
            <div className="mt-s stack">
              <span className="field-label">Quality</span>
              <Seg label="Quality" value={quality} onChange={(v) => set({ quality: v })} options={options.videoQualities.map((x) => ({ id: x.id, label: x.label }))} />
              <span className="field-hint">{q?.detail}</span>
            </div>
            <details className="mt-s"><summary>More settings</summary>
              <div className="form-grid">
                <Field label="Speed of movement" hint={d.pace === 'economy' ? 'Fewer frames are drawn and shown slightly slower. Much faster to make.' : 'Real-time movement. Takes up to twice as long to make.'}><select value={d.pace} onChange={(e) => set({ pace: e.target.value as Draft['pace'] })}><option value="economy">Slightly slowed down (faster to make)</option><option value="natural">Real time</option></select></Field>
                <Field label="Seed" hint="The same seed and text give the same clip. Empty means a new one each time."><input inputMode="numeric" value={d.seed} onChange={(e) => set({ seed: e.target.value.replace(/\D/g, '').slice(0, 9) })} placeholder="Random" /></Field>
              </div>
              <div className="switches">
                <Switch checked={d.smooth} onChange={(v) => set({ smooth: v })} disabled={!system.capabilities.video.smooth} label="Smooth motion (adds in-between frames, 30 fps)" />
                <Switch checked={d.upscale} onChange={(v) => set({ upscale: v })} disabled={!system.capabilities.video.upscale} label="Sharpen with Real-ESRGAN (much slower, small gain)" />
              </div>
            </details>
          </Card>

          <div className="go">
            <Button variant="primary" icon="clip" busy={busy === 'go'} reason={reason} onClick={() => void generate()}>Generate clip</Button>
            <span className="muted">{estimate ? `${approx(estimate.seconds).replace(/^a/, 'A')}${system.capabilities.video.measured ? '' : ' (first guess, it gets better after your first clip)'}` : ''}</span>
          </div>
          <Reason>{reason}</Reason>
        </div>

        <section className="stack gap" aria-label="Your clips">
          <h2>{mode === 'text' ? 'Clips from text' : 'Clips from pictures'}</h2>
          {!mine.length ? <Empty title="No clips yet">Your clips appear here, with their progress while they are being made. They are also kept in the Library.</Empty> : <div className="clip-list">{mine.slice(0, 24).map((a) => <ClipCard key={a.id} asset={a} onReuse={reuse} />)}</div>}
        </section>
      </div>
      {picking && <AssetPicker kinds={['image']} title="Choose the first frame" onClose={() => setPicking(false)} onPick={(a) => { set({ picture: a.id, from: '' }); setPicking(false); }} note="Only use photos of people who agreed to it. Pictures stay on this computer." />}
    </div>
  );
}
