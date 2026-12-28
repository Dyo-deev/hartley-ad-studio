import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { useAction, useBus, useStudio } from './core';
import { Button, Card, Chip, Field, Notice, PageHead, Progress, fmtMB, title, type Tone } from './ui';
import type { License, ModelInfo } from './types';

const STATUS: Record<ModelInfo['status'], { tone: Tone; label: string }> = {
  verified: { tone: 'ok', label: 'Installed and verified' }, installed: { tone: 'ok', label: 'Installed' }, installing: { tone: 'info', label: 'Installing' },
  'not-installed': { tone: 'neutral', label: 'Not installed' }, blocked: { tone: 'fail', label: 'Blocked by licence' }, 'not-integrated': { tone: 'warn', label: 'Not integrated' },
};
const commercial = (l: License): { tone: Tone; text: string } => (l.commercialUse === true ? { tone: 'ok', text: 'Commercial use allowed' } : l.commercialUse === 'restricted' ? { tone: 'warn', text: 'Commercial use with conditions' } : { tone: 'fail', text: 'Not for commercial use' });

function ModelCard({ m, prog, onInstall, onVerify, onRemove, busy }: { m: ModelInfo; prog?: { pct: number; message: string }; onInstall: () => void; onVerify: () => void; onRemove: () => void; busy: string | null }) {
  const st = STATUS[m.status];
  const c = commercial(m.license);
  const installing = m.status === 'installing' || !!prog;
  return (
    <article className="model">
      <header>
        <div className="grow"><h3>{m.name}</h3><p className="muted small">{title(m.role)}{m.essential ? ' · essential' : ''}{m.experimental ? ' · experimental' : ''}</p></div>
        <Chip tone={installing ? 'info' : st.tone}>{installing ? 'Installing' : st.label}</Chip>
      </header>
      {m.summary && <p>{m.summary}</p>}
      {m.reason && <Notice tone={m.status === 'blocked' ? 'fail' : 'warn'}>{m.reason}</Notice>}
      <dl className="facts">
        {m.sizeMB > 0 && <><dt>Download</dt><dd>{fmtMB(m.sizeMB)}</dd></>}
        {m.requires?.ramMB ? <><dt>Memory</dt><dd>about {fmtMB(m.requires.ramMB)} while running</dd></> : null}
        {m.requires?.gpu ? <><dt>Hardware</dt><dd>{m.requires.note || 'Needs a CUDA GPU'}</dd></> : null}
        <dt>Licence</dt>
        <dd><a href={m.license.url} target="_blank" rel="noreferrer">{m.license.name}</a> <Chip tone={c.tone}>{c.text}</Chip>{m.license.note && <span className="muted small block">{m.license.note}</span>}</dd>
        <dt>Source</dt><dd><a href={m.source.url} target="_blank" rel="noreferrer">{m.source.repo}</a></dd>
        {m.verified && <><dt>Checked</dt><dd>{m.verified.method || 'verified'} on {new Date(m.verified.at).toLocaleDateString()}</dd></>}
      </dl>
      {m.limits && <p className="limits"><strong>Honest limits:</strong> {m.limits}</p>}
      {installing && <div><Progress pct={prog?.pct ?? m.progress?.pct ?? 0} label={`Installing ${m.name}`} /><p className="muted small">{prog?.message || m.progress?.message || 'Starting'}</p></div>}
      {m.integration === 'implemented' && (
        <div className="row wrap tight">
          {m.status === 'not-installed' && <Button small variant="primary" icon="download" busy={busy === `i-${m.id}`} onClick={onInstall}>Install</Button>}
          {installing && <Button small onClick={() => void api.post(`/api/models/${m.id}/cancel`)}>Cancel download</Button>}
          {(m.status === 'installed' || m.status === 'verified') && <Button small icon="shield" busy={busy === `v-${m.id}`} onClick={onVerify}>Verify checksums</Button>}
          {(m.status === 'installed' || m.status === 'verified') && <Button small variant="ghost" icon="trash" busy={busy === `u-${m.id}`} onClick={onRemove}>Uninstall</Button>}
        </div>
      )}
    </article>
  );
}

export default function Models() {
  const { system, refreshSystem, confirm, toast } = useStudio();
  const { busy, run } = useAction();
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [prog, setProg] = useState<Record<string, { pct: number; message: string }>>({});
  const [country, setCountry] = useState(system?.country || '');
  const load = useCallback(async () => { const r = await api.get<{ models: ModelInfo[] }>('/api/models'); setModels(r.models); }, []);
  useEffect(() => { void load().catch(() => {}); }, [load]);
  useBus('models', () => { void load().catch(() => {}); void refreshSystem().catch(() => {}); });
  useBus('install', (e: { id: string; pct?: number; message?: string; done?: boolean; error?: string }) => {
    if (e.error) toast(`Install failed: ${e.error}`, 'error');
    if (e.done) setProg((p) => { const n = { ...p }; delete n[e.id]; return n; });
    else setProg((p) => ({ ...p, [e.id]: { pct: e.pct ?? 0, message: e.message ?? '' } }));
  });

  const groups = useMemo(() => {
    const g = { installed: [] as ModelInfo[], available: [] as ModelInfo[], blocked: [] as ModelInfo[], catalogued: [] as ModelInfo[] };
    for (const m of models || []) {
      if (m.status === 'blocked') g.blocked.push(m);
      else if (m.integration === 'catalogued') g.catalogued.push(m);
      else if (m.status === 'installed' || m.status === 'verified') g.installed.push(m);
      else g.available.push(m);
    }
    return g;
  }, [models]);

  const install = (m: ModelInfo) => run(`i-${m.id}`, async () => { await api.post(`/api/models/${m.id}/install`); setProg((p) => ({ ...p, [m.id]: { pct: 0, message: 'Starting' } })); await load(); });
  const verify = (m: ModelInfo) => run(`v-${m.id}`, async () => { const r = await api.post<{ ok: boolean; files: { path: string; ok: boolean; reason: string }[] }>(`/api/models/${m.id}/verify`); if (!r.ok) throw new Error(`Verification failed: ${r.files.filter((f) => !f.ok).map((f) => `${f.path} (${f.reason})`).join(', ')}`); await load(); }, `${m.name}: every file matches its checksum`);
  const remove = async (m: ModelInfo) => {
    if (!(await confirm({ title: `Uninstall ${m.name}?`, body: `This frees ${fmtMB(m.sizeMB)}. You can install it again later.`, confirmLabel: 'Uninstall', danger: true }))) return;
    await run(`u-${m.id}`, async () => { await api.del(`/api/models/${m.id}`); await load(); }, 'Uninstalled');
  };
  const essentialsMissing = (models || []).filter((m) => m.integration === 'implemented' && m.essential && m.status === 'not-installed');
  const installAll = () => run('all', async () => { for (const m of essentialsMissing) { await api.post(`/api/models/${m.id}/install`); setProg((p) => ({ ...p, [m.id]: { pct: 0, message: 'Queued' } })); } await load(); }, `Started ${essentialsMissing.length} downloads`);
  const saveCountry = () => run('country', async () => { await api.post('/api/system/country', { country: country.trim().toUpperCase().slice(0, 2) }); await refreshSystem(); await load(); }, 'Country saved');

  const section = (heading: string, note: string, list: ModelInfo[]) => list.length > 0 && (
    <section className="mt"><h2>{heading}</h2><p className="muted small">{note}</p>
      <div className="model-grid">{list.map((m) => <ModelCard key={m.id} m={m} prog={prog[m.id]} busy={busy} onInstall={() => void install(m)} onVerify={() => void verify(m)} onRemove={() => void remove(m)} />)}</div></section>
  );

  return (
    <div className="page">
      <PageHead title="Models" sub="Open-source models and tools. Everything downloads once, runs on this machine, and needs no account, API key or payment."
        actions={<Button variant="primary" icon="download" busy={busy === 'all'} disabled={!essentialsMissing.length} reason={!essentialsMissing.length ? 'All essential models are already installed.' : null} onClick={() => void installAll()}>Install all essentials{essentialsMissing.length ? ` (${essentialsMissing.length})` : ''}</Button>} />
      <Card title="Your region">
        <p className="muted small">Some model licences exclude territories. The studio hides and blocks those models for the country below. {system?.countryNote}</p>
        <div className="row end wrap">
          <Field label="Country code (two letters, e.g. GB)"><input value={country} onChange={(e) => setCountry(e.target.value.toUpperCase())} maxLength={2} style={{ width: '7rem' }} /></Field>
          <Button icon="save" busy={busy === 'country'} disabled={country === (system?.country || '')} onClick={() => void saveCountry()}>Save</Button>
        </div>
      </Card>
      {!models ? <p className="muted">Loading…</p> : (
        <>
          {section('Installed', 'Ready to use.', groups.installed)}
          {section('Available to install', 'Integrated and tested in this studio. Install what you need.', groups.available)}
          {section('Blocked in your region', 'Not available to you because the licence excludes your country.', groups.blocked)}
          {section('Researched, not integrated', 'Candidates reviewed for licence and hardware. They are not offered as selectable because no working integration exists here, and the studio never lists a model as available unless it runs.', groups.catalogued)}
        </>
      )}
    </div>
  );
}
