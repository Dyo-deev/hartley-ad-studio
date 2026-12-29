/** What this computer can do, what it is doing, and the few settings the studio has. */
import { useEffect, useState } from 'react';
import { api } from './api';
import { useAction, useStudio } from './core';
import { Button, Card, Chip, Field, Notice, PageHead, Switch, ago, approx, fmtMB, type Tone } from './ui';
import type { Helpers, SystemInfo } from './types';

type Level = 'works' | 'slow' | 'no';
const LEVEL: Record<Level, { tone: Tone; label: string }> = { works: { tone: 'ok', label: 'Works' }, slow: { tone: 'warn', label: 'Works, with limits' }, no: { tone: 'fail', label: 'Not available' } };

function features(sys: SystemInfo): { name: string; level: Level; how: string; note: string }[] {
  const c = sys.capabilities; const gpu = sys.hardware.cuda;
  const on = (ok: boolean, limited = false): Level => (!ok ? 'no' : limited ? 'slow' : 'works');
  const install = 'Install its models on the Models page.';
  return [
    { name: 'AI video from text', level: on(c.video.available, true), how: 'FastWan 2.2 TI2V 5B', note: c.video.available ? `Real generated movement at up to 480x832, enlarged to 1080x1920. A 3-second clip takes ${approx(c.video.clipSeconds)} in standard quality. Hands, small faces and written text can look wrong.` : c.video.reason },
    { name: 'AI video from a picture', level: on(c.video.fromPicture, true), how: 'FastWan 2.2 TI2V 5B with the Wan 2.2 encoder', note: c.video.fromPicture ? 'Keeps the person or place in the picture. Large turns of the head can change a face.' : install },
    { name: 'Smooth motion', level: on(c.video.smooth), how: 'RIFE 4.25', note: c.video.smooth ? 'Adds in-between frames, so clips play at 30 frames per second.' : install },
    { name: 'Sharpening', level: on(c.video.upscale, true), how: 'Real-ESRGAN', note: c.video.upscale ? 'Optional. Very slow without a graphics card and only a little sharper.' : install },
    { name: 'Still pictures', level: on(c.image.available, !gpu), how: 'Realistic Vision V5.1', note: c.image.available ? `About ${c.image.secondsPerImage} s per picture.` : install },
    { name: 'Same face in every scene', level: on(c.image.identity, true), how: 'IP-Adapter Plus Face', note: c.image.identity ? 'Works for pictures and for videos that start from a picture. Not for AI video from text alone.' : install },
    { name: 'Camera move over a still', level: on(c.motion.available), how: 'Depth Anything V2', note: 'Not AI video: only the camera moves. Fast.' },
    { name: 'Script writer', level: on(c.planner.llm), how: 'Qwen3 4B', note: c.planner.llm ? 'Writes the story and every scene in one to three minutes.' : `${install} Until then a simple template is used.` },
    { name: 'Voices', level: on(c.tts.available), how: `Kokoro, ${c.tts.voices} voices in 9 languages`, note: c.tts.available ? 'Faster than real time. You can also use your own recordings.' : install },
    { name: 'Lip-sync', level: on(c.lipSync.available, true), how: 'MuseTalk 1.5', note: c.lipSync.reason || `Makes a mouth follow the voice, about ${approx(c.lipSync.secondsPerFrame * 30).replace('about ', '')} of work per second of speech. Best on faces that look towards the camera.` },
    { name: 'Captions timed to the voice', level: on(c.captions.available, true), how: 'Kokoro, faster-whisper', note: 'A generated voice gives the exact time of every word, in all 9 languages. In your own recording the words are timed exactly for English and by their length for other languages.' },
    { name: 'Music and sound effects', level: on(c.music.available, true), how: 'Synthesised here', note: `${c.music.styles.length} music styles and ${c.sfx.names.length} effects, free to use anywhere. Computed by formulas, not by AI, so simpler than recorded music. You can upload your own.` },
    { name: 'Editing and export', level: on(c.render.available), how: 'FFmpeg', note: '1080x1920 MP4 at 30 or 24 frames per second, with transitions, colour, captions and a loudness mix.' },
  ];
}

function Meter({ label, value, max, text, note }: { label: string; value: number; max: number; text: string; note?: string }) {
  const pct = max ? (value / max) * 100 : 0;
  return (
    <div className="meter"><div className="meter-head"><span>{label}</span><span>{text}</span></div>
      <div className="progress"><div className={`bar ${pct > 92 ? 'fail' : pct > 80 ? 'warn' : ''}`} style={{ width: `${Math.min(100, pct)}%` }} /></div>
      {note && <p className="muted small">{note}</p>}</div>
  );
}

const SKILL: Record<string, string> = { textVideo: 'AI video from text', pictureVideo: 'AI video from a picture', lipSync: 'lip-sync', smooth: 'smooth motion', upscale: 'sharpening' };

/** A second computer in the same network can draw clips for this studio. */
function HelpCard() {
  const { system } = useStudio(); // changes whenever a computer comes or goes
  const { busy, run } = useAction();
  const [h, setH] = useState<Helpers | null>(null);
  useEffect(() => { void api.get<Helpers>('/api/helpers').then(setH).catch(() => setH(null)); }, [system]);
  if (!h) return null;
  const ask = (name: string, path: string, body = {}) => void run(name, async () => { setH(await api.post<Helpers>(path, body)); });
  const command = `npm run studio:helper -- --studio ${h.addresses[0] || 'http://ADDRESS:4200'} --key ${h.key}`;
  const copy = () => void run('copy', () => navigator.clipboard.writeText(command), 'Copied');
  return (
    <Card title="Help from another computer">
      <p className="muted small">Do you own a second or faster computer? It can draw clips and match lips for this studio, so several scenes are made at the same time. Your projects stay here.</p>
      <Switch checked={h.enabled} disabled={!!busy} onChange={(v) => ask('set', '/api/helpers', { enabled: v })} label="Let other computers in my network help" />
      {h.error && <Notice tone="fail">{h.error}</Notice>}
      {h.enabled && h.listening && <>
        <p className="mt-s">On the other computer, set the studio up in the same way, then start this there:</p>
        <pre className="command"><code>{command}</code></pre>
        <div className="row wrap tight"><Button small icon="copy" busy={busy === 'copy'} onClick={copy}>Copy</Button><Button small variant="ghost" icon="refresh" busy={busy === 'key'} onClick={() => ask('key', '/api/helpers/key')}>Make a new key</Button></div>
        <p className="muted small mt-s">Whoever has this key can take part, so share it only with your own computers. A new key disconnects all of them.</p>
        {h.helpers.length ? <ul className="list">{h.helpers.map((x) => (
          <li key={x.id} className="list-row"><div className="grow"><strong>{x.name}</strong><span className="muted small block">{x.threads} threads. Can do {x.can.map((k) => SKILL[k] || k).join(', ')}.</span></div><Chip tone={x.busy ? 'warn' : 'ok'}>{x.busy ? 'Working' : 'Ready'}</Chip></li>
        ))}</ul> : <p className="muted small">No computer is connected yet.</p>}
      </>}
    </Card>
  );
}

export default function Settings() {
  const { system, usage, jobs, refreshSystem } = useStudio();
  const { busy, run } = useAction();
  const [country, setCountry] = useState(system?.country || '');
  if (!system) return null;
  const hw = system.hardware; const caps = system.capabilities;
  const saveCountry = () => run('country', async () => { await api.post('/api/system/country', { country }); await refreshSystem(); }, 'Saved');
  return (
    <div className="page">
      <PageHead title="Settings" sub="What works on this computer and what it is using." actions={<Button icon="refresh" busy={busy === 'check'} onClick={() => void run('check', async () => { await api.post('/api/system/recheck'); await refreshSystem(); }, 'Checked again')}>Check again</Button>} />
      <div className="grid2">
        <Card title="In use now">
          <Meter label="Processor" value={usage?.cpuPercent ?? 0} max={100} text={`${Math.round(usage?.cpuPercent ?? 0)}%`} note={`${hw.cpu.threads} threads, ${hw.cpu.model}`} />
          <Meter label="Memory" value={usage?.memoryUsedMB ?? 0} max={hw.memory.limitMB} text={`${fmtMB(usage?.memoryUsedMB ?? 0)} of ${fmtMB(hw.memory.limitMB)}`} note={`AI jobs may use ${fmtMB(system.budgetMB)}. A job that does not fit waits, so the computer does not crash.`} />
          {hw.disk && <Meter label="Disk" value={hw.disk.totalGB - hw.disk.freeGB} max={hw.disk.totalGB} text={`${hw.disk.freeGB} GB free`} />}
          <dl className="facts"><dt>Graphics card</dt><dd>{hw.gpus.length ? hw.gpus.map((g) => `${g.name} (${fmtMB(g.vramMB)})`).join(', ') : 'None found, so the processor does all the work'}</dd></dl>
        </Card>
        <Card title="Engine">
          <dl className="facts">
            <dt>AI runtime</dt><dd><Chip tone={caps.runtime.ok ? 'ok' : 'fail'}>{caps.runtime.ok ? 'Ready' : 'Not ready'}</Chip> {caps.runtime.detail}</dd>
            <dt>Video editor</dt><dd><Chip tone={caps.runtime.ffmpeg ? 'ok' : 'fail'}>{caps.runtime.ffmpeg ? 'Ready' : 'Missing'}</Chip> {caps.runtime.ffmpeg?.split(' ').slice(0, 3).join(' ')}</dd>
            <dt>Video speed</dt><dd>{caps.video.measured ? `Measured: a standard 3-second clip takes ${approx(caps.video.clipSeconds)}` : 'Not measured yet. It is learned from your first clip.'}</dd>
            <dt>Files</dt><dd className="mono">{system.home}</dd>
            <dt>Version</dt><dd>{system.version}</dd>
          </dl>
          {!caps.runtime.ok && caps.runtime.checked && <Notice tone="fail" title="The AI runtime is not ready">Run <code>npm run studio:setup</code> in the project folder, then press Check again.</Notice>}
        </Card>
      </div>

      <Card title="What works here">
        <div className="table-wrap"><table className="matrix">
          <thead><tr><th>Feature</th><th>State</th><th>Made with</th><th>Good to know</th></tr></thead>
          <tbody>{features(system).map((r) => <tr key={r.name}><td data-label="Feature"><strong>{r.name}</strong></td><td data-label="State"><Chip tone={LEVEL[r.level].tone}>{LEVEL[r.level].label}</Chip></td><td data-label="Made with">{r.how}</td><td data-label="Good to know">{r.note}</td></tr>)}</tbody>
        </table></div>
      </Card>

      <HelpCard />

      <Card title="Country">
        <p className="muted small">Some free models may not be used in every country. The studio blocks a model where its licence does not allow it.</p>
        <div className="row end wrap"><Field label="Two letters, for example GB"><input value={country} maxLength={2} style={{ width: '6rem' }} onChange={(e) => setCountry(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} /></Field>
          <Button icon="save" busy={busy === 'country'} disabled={country === system.country} onClick={() => void saveCountry()}>Save</Button></div>
        {system.countryNote && <Notice tone="warn">{system.countryNote}</Notice>}
      </Card>

      {jobs.history.length > 0 && <Card title="Finished jobs"><ul className="list">{jobs.history.slice(0, 15).map((j) => (
        <li key={j.id} className="list-row"><div className="grow">{j.label}{j.error && j.state === 'failed' && <span className="muted small block">{j.error}</span>}</div><Chip tone={j.state === 'done' ? 'ok' : j.state === 'failed' ? 'fail' : 'neutral'}>{j.state === 'done' ? 'Done' : j.state === 'failed' ? 'Failed' : 'Stopped'}</Chip><span className="muted small">{j.finishedAt ? ago(j.finishedAt) : ''}</span></li>
      ))}</ul></Card>}
    </div>
  );
}
