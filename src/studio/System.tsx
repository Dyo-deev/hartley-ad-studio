import { useState } from 'react';
import { api } from './api';
import { useAction, useStudio } from './core';
import { Button, Card, Chip, Notice, PageHead, Progress, fmtMB, ago, type Tone } from './ui';
import type { Capabilities, Job } from './types';

type Level = 'working' | 'limited' | 'unavailable';
interface Row { name: string; level: Level; how: string; note: string }

function matrix(c: Capabilities, cuda: boolean): Row[] {
  const L = (ok: boolean, limited = false): Level => (!ok ? 'unavailable' : limited ? 'limited' : 'working');
  return [
    { name: 'Script writer: local language model', level: L(c.planner.llm, !cuda), how: 'Qwen3 4B via llama.cpp', note: c.planner.llm ? (cuda ? 'Runs on your GPU.' : 'Runs on the CPU: a full script takes a couple of minutes.') : 'Not installed. Install it in Models, or use the template planner.' },
    { name: 'Script writer: template planner', level: 'limited', how: 'Built-in', note: 'Builds the structure from your idea; it cannot write a real script. Always available.' },
    { name: 'Photoreal scene images', level: L(c.image.available, !cuda), how: c.image.method, note: c.image.available ? (cuda ? 'GPU accelerated.' : `Works on the CPU at about ${c.image.secondsPerImage ?? '?'} s per image at standard quality.`) : 'Models not installed.' },
    { name: 'Character identity consistency', level: L(c.image.identity), how: 'IP-Adapter Plus Face + SFace check', note: 'Reference face guides every scene; the quality check measures the match.' },
    { name: 'Camera motion', level: L(c.motion.available), how: c.motion.method, note: 'Real depth-based parallax on a real picture. Subjects do not move by themselves.' },
    { name: 'Generative video (text/image to video)', level: 'unavailable', how: 'None integrated', note: c.video.reason },
    { name: 'Voices (text to speech)', level: L(c.tts.available), how: `Kokoro 82M, ${c.tts.voices} voices`, note: 'Faster than real time on the CPU.' },
    { name: 'Word timing for captions', level: L(c.asr.available, true), how: 'faster-whisper base.en', note: `${c.asr.language} only. Other languages get approximate caption timing.` },
    { name: 'Music', level: L(c.music.available), how: c.music.method, note: 'Synthesised beds in 12 styles. Not AI-generated music.' },
    { name: 'Sound effects', level: L(c.sfx.available), how: c.sfx.method, note: `${c.sfx.names.length} synthesised effects.` },
    { name: 'Burned-in captions', level: L(c.captions.available), how: 'libass + Poppins', note: 'Latin alphabet only.' },
    { name: 'Editing and rendering', level: L(c.render.available), how: 'FFmpeg (H.264, AAC)', note: 'Multi-track timeline, transitions, grading, loudness mastering, 1080×1920 at 30 fps.' },
    { name: 'Quality control', level: L(c.qc.available), how: 'FFmpeg analysis + YuNet/SFace', note: 'Technical checks only; cannot judge story or taste.' },
    { name: 'Lip-sync', level: 'unavailable', how: 'None integrated', note: c.lipSync.reason },
  ];
}
const LEVEL: Record<Level, { tone: Tone; label: string }> = { working: { tone: 'ok', label: 'Fully working here' }, limited: { tone: 'warn', label: 'Limited by hardware or scope' }, unavailable: { tone: 'fail', label: 'Unavailable' } };

function Meter({ label, value, max, mark, unit = 'MB', note }: { label: string; value: number; max: number; mark?: number; unit?: string; note?: string }) {
  const pct = max ? (value / max) * 100 : 0;
  return (
    <div className="meter">
      <div className="meter-head"><span>{label}</span><span>{unit === 'MB' ? `${fmtMB(value)} of ${fmtMB(max)}` : `${value.toFixed(0)}${unit}`}</span></div>
      <div className="progress"><div className={`bar ${pct > 90 ? 'fail' : pct > 75 ? 'warn' : ''}`} style={{ width: `${Math.min(100, pct)}%` }} />{mark ? <span className="mark" style={{ left: `${(mark / max) * 100}%` }} title="Memory budget for AI jobs" /> : null}</div>
      {note && <p className="muted small">{note}</p>}
    </div>
  );
}

export default function System() {
  const { system, usage, jobs, refreshSystem } = useStudio();
  const { busy, run } = useAction();
  const [cancelling, setCancelling] = useState('');
  if (!system) return null;
  const hw = system.hardware; const caps = system.capabilities;
  const cancel = async (j: Job) => { setCancelling(j.id); try { await api.post(`/api/jobs/${j.id}/cancel`); } finally { setCancelling(''); } };
  const history = jobs.history.slice(0, 12);
  return (
    <div className="page">
      <PageHead title="System" sub="What this machine can do, live resource use, and what the engine is working on." actions={<Button icon="refresh" busy={busy === 'recheck'} onClick={() => void run('recheck', async () => { await api.post('/api/system/recheck'); await refreshSystem(); }, 'Hardware and runtime re-checked')}>Re-check</Button>} />

      <div className="grid2">
        <Card title="Live resources">
          <Meter label="CPU" value={usage?.cpuPercent ?? 0} max={100} unit="%" note={`${hw.cpu.threads} threads · ${hw.cpu.model}${hw.cpu.avx512 ? ' · AVX-512' : hw.cpu.avx2 ? ' · AVX2' : ''}`} />
          <Meter label="Memory in use" value={usage?.memoryUsedMB ?? 0} max={hw.memory.limitMB} mark={system.budgetMB} note={`Budget for AI jobs ${fmtMB(system.budgetMB)} of ${fmtMB(hw.memory.limitMB)} (the rest is kept for the system). ${hw.memory.swapMB ? '' : 'No swap: an over-committed job would be killed, so the scheduler refuses jobs that do not fit.'}`} />
          <div className="kv">
            <span>Python AI worker</span><strong>{usage?.workers.py.alive ? fmtMB(usage.workers.py.rssMB) : 'stopped (frees memory when idle)'}</strong>
            <span>Language model</span><strong>{usage?.workers.llm.alive ? fmtMB(usage.workers.llm.rssMB) : 'stopped'}</strong>
            <span>Disk free</span><strong>{hw.disk ? `${hw.disk.freeGB} GB of ${hw.disk.totalGB} GB` : 'unknown'}</strong>
            <span>GPU</span><strong>{hw.gpus.length ? hw.gpus.map((g) => `${g.name} (${fmtMB(g.vramMB)})`).join(', ') : 'none detected'}</strong>
          </div>
          {!hw.cuda && <Notice tone="info">No NVIDIA GPU was detected. Everything runs on the CPU, which works but is slow for pictures. Video diffusion models stay unavailable.</Notice>}
        </Card>
        <Card title="Runtime">
          <div className="kv">
            <span>Python AI runtime</span><strong><Chip tone={caps.runtime.ok ? 'ok' : 'fail'}>{caps.runtime.ok ? 'ready' : 'not ready'}</Chip> {caps.runtime.detail}</strong>
            <span>FFmpeg</span><strong>{caps.runtime.ffmpeg ? <Chip tone="ok">ready</Chip> : <Chip tone="fail">missing</Chip>} {caps.runtime.ffmpeg?.replace(/Copyright.*/, '').trim()}</strong>
            <span>Platform</span><strong>{hw.platform}</strong>
            <span>Country (licences)</span><strong>{system.country || 'not set'}</strong>
            <span>Data folder</span><strong className="mono">{system.home}</strong>
            <span>Engine version</span><strong>{system.version}</strong>
          </div>
          {!caps.runtime.ok && <Notice tone="fail" title="The AI runtime is not ready">Run <code>npm run studio:setup</code> in the project folder, then press Re-check.</Notice>}
        </Card>
      </div>

      <Card title="Jobs">
        {!jobs.active.length ? <p className="muted">Nothing is running or waiting.</p> : (
          <ul className="list">
            {jobs.active.map((j) => (
              <li key={j.id} className="list-row col">
                <div className="row between"><div><strong>{j.label}</strong> <Chip tone={j.state === 'running' ? 'info' : 'neutral'}>{j.state}</Chip> <span className="muted small">{j.owner}{j.needMB ? ` · needs ~${fmtMB(j.needMB)}` : ''}</span></div>
                  <Button small variant="ghost" busy={cancelling === j.id} onClick={() => void cancel(j)}>Cancel</Button></div>
                {j.state === 'running' ? <><Progress pct={j.pct} label={j.label} /><p className="muted small">{j.message}</p></> : <p className="muted small">{j.waiting || 'Queued'}</p>}
              </li>
            ))}
          </ul>
        )}
        {history.length > 0 && <details className="mt"><summary>Recent jobs ({history.length})</summary>
          <ul className="list">{history.map((j) => <li key={j.id} className="list-row"><div className="grow">{j.label}{j.error && <span className="muted small block">{j.error}</span>}</div><Chip tone={j.state === 'done' ? 'ok' : j.state === 'failed' ? 'fail' : 'neutral'}>{j.state}</Chip><span className="muted small">{j.finishedAt ? ago(j.finishedAt) : ''}</span></li>)}</ul></details>}
      </Card>

      <Card title="Capability matrix">
        <p className="muted small">Measured from what is installed and working on this machine right now.</p>
        <div className="table-wrap"><table className="matrix">
          <thead><tr><th>Feature</th><th>Status</th><th>How</th><th>Notes</th></tr></thead>
          <tbody>{matrix(caps, hw.cuda).map((r) => <tr key={r.name}><td data-label="Feature"><strong>{r.name}</strong></td><td data-label="Status"><Chip tone={LEVEL[r.level].tone}>{LEVEL[r.level].label}</Chip></td><td data-label="How">{r.how}</td><td data-label="Notes">{r.note}</td></tr>)}</tbody>
        </table></div>
      </Card>
    </div>
  );
}
