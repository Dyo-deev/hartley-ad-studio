/** Media library: AI clips, own clips, pictures, sounds and saved characters. */
import { useEffect, useState } from 'react';
import { api, assetUrl, downloadUrl } from './api';
import { navigate, useAction, useStudio } from './core';
import { ClipCard } from './ClipStudio';
import { Thumb, UploadButton } from './media';
import { Button, Chip, Empty, Field, Icon, Modal, PageHead, fmtDate, fmtSecs } from './ui';
import type { Asset, AssetKind, LibraryCharacter } from './types';

const TABS = [['clips', 'Clips'], ['pictures', 'Pictures'], ['sounds', 'Sounds'], ['characters', 'Characters']] as const;
const KIND: Record<string, AssetKind> = { clips: 'video', pictures: 'image', sounds: 'audio' };

function Detail({ asset: a, onClose }: { asset: Asset; onClose: () => void }) {
  const { confirm } = useStudio();
  const { busy, run } = useAction();
  const [name, setName] = useState(a.name);
  const file = assetUrl(a.id, a.file);
  const ext = a.kind === 'image' ? 'png' : a.kind === 'video' ? 'mp4' : 'wav';
  const remove = async () => {
    if (!(await confirm({ title: `Delete "${a.name}"?`, body: 'Videos that already use it keep their own copy.', confirmLabel: 'Delete', danger: true }))) return;
    await run('del', () => api.del(`/api/assets/${a.id}`)); onClose();
  };
  const project = () => run('proj', async () => { const p = await api.post<{ id: string }>(`/api/assets/${a.id}/project`); navigate(`/p/${p.id}/scenes`); });
  return (
    <Modal title={a.name} onClose={onClose}>
      {a.kind === 'image' && <img className="detail-media" src={file} alt={a.name} />}
      {a.kind === 'video' && <video className="detail-media" src={file} poster={assetUrl(a.id, a.thumb)} controls playsInline />}
      {a.kind === 'audio' && <audio className="audio-el" src={file} controls />}
      <Field label="Name"><input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name.trim() && name !== a.name) void run('name', () => api.patch(`/api/assets/${a.id}`, { name })); }} /></Field>
      <p className="muted small">{a.source === 'generated' ? 'Made here' : 'Uploaded'} {fmtDate(a.createdAt)}{a.width ? `, ${a.width}x${a.height}` : ''}{a.seconds ? `, ${fmtSecs(a.seconds)}` : ''}</p>
      <div className="row wrap tight">
        {a.kind === 'image' && <Button small variant="primary" icon="clip" onClick={() => navigate(`/image-to-video?picture=${a.id}`)}>Turn into video</Button>}
        {a.kind === 'video' && <Button small variant="primary" icon="film" busy={busy === 'proj'} onClick={() => void project()}>Use in a new video</Button>}
        <a className="btn sm" href={downloadUrl(file, `${a.name}.${ext}`)}><Icon name="download" size={15} /><span>Download</span></a>
        <Button small variant="danger" icon="trash" busy={busy === 'del'} onClick={() => void remove()}>Delete</Button>
      </div>
    </Modal>
  );
}

function Characters() {
  const { options, confirm } = useStudio();
  const { busy, run } = useAction();
  const [list, setList] = useState<LibraryCharacter[] | null>(null);
  const load = () => api.get<{ characters: LibraryCharacter[] }>('/api/library/characters').then((r) => setList(r.characters)).catch(() => setList([]));
  useEffect(() => { void load(); }, []);
  const remove = async (c: LibraryCharacter) => {
    if (!(await confirm({ title: `Delete ${c.name}?`, body: 'Videos that already use this character keep their own copy.', confirmLabel: 'Delete', danger: true }))) return;
    await run(c.id, async () => { await api.del(`/api/library/characters/${c.id}`); await load(); });
  };
  if (!list) return <p className="muted">Loading</p>;
  if (!list.length) return <Empty title="No saved characters">Open a project, go to Characters and choose "Save for other videos". The same face can then appear in every video you make.</Empty>;
  return (
    <div className="tile-grid">{list.map((c) => (
      <article key={c.id} className="tile">
        <img src={`/libmedia/${c.id}/ref.png`} alt={c.name} loading="lazy" />
        <div className="tile-body"><strong>{c.name}</strong><span className="muted small clamp2">{c.appearance}</span><span className="muted small">Voice: {options?.voices.find((v) => v.id === c.voice)?.name || c.voice}</span>
          <Button small variant="ghost" icon="trash" busy={busy === c.id} onClick={() => void remove(c)}>Delete</Button></div>
      </article>
    ))}</div>
  );
}

export default function LibraryPage({ tab }: { tab: string }) {
  const { assets } = useStudio();
  const [open, setOpen] = useState<string | null>(null);
  const cur = TABS.some(([id]) => id === tab) ? tab : 'clips';
  const kind = KIND[cur];
  const list = assets.filter((a) => a.kind === kind);
  const made = list.filter((a) => a.source === 'generated' && a.request);
  const own = list.filter((a) => !(a.source === 'generated' && a.request));
  const detail = open ? assets.find((a) => a.id === open) : null;
  return (
    <div className="page wide">
      <PageHead title="Library" sub="Everything you can use in any video. It stays on this computer." actions={kind && <UploadButton kind={kind} variant="primary" onDone={(a) => setOpen(a.id)} />} />
      <nav className="tabs" aria-label="Library">{TABS.map(([id, label]) => <a key={id} href={`#/library/${id}`} className={cur === id ? 'on' : ''} aria-current={cur === id ? 'page' : undefined}>{label}</a>)}</nav>
      {cur === 'characters' ? <Characters /> : (
        <div className="stack gap">
          {cur === 'clips' && made.length > 0 && <section><h2>AI clips</h2><div className="clip-grid mt-s">{made.map((a) => <ClipCard key={a.id} asset={a} />)}</div></section>}
          {own.length > 0 && (
            <section>{cur === 'clips' && <h2>Your clips</h2>}
              <div className="tile-grid mt-s">{own.map((a) => (
                <button key={a.id} type="button" className="tile" onClick={() => setOpen(a.id)} disabled={a.status !== 'ready'}>
                  <Thumb asset={a} />
                  <span className="tile-body"><strong className="clamp2">{a.name}</strong><span className="muted small">{a.status === 'ready' ? (a.seconds ? fmtSecs(a.seconds) : `${a.width}x${a.height}`) : 'Preparing'}</span>{a.visualKind && a.visualKind !== 'upload' && a.visualKind !== 'camera-move' && <Chip tone="info">AI video</Chip>}</span>
                </button>
              ))}</div>
            </section>
          )}
          {!list.length && <Empty title={cur === 'clips' ? 'No clips yet' : cur === 'pictures' ? 'No pictures yet' : 'No sounds yet'} action={cur === 'clips' ? <a className="btn primary" href="#/text-to-video">Make a clip from text</a> : undefined}>
            {cur === 'clips' ? 'Clips you generate and clips you upload appear here.' : cur === 'pictures' ? 'Upload a photo or drawing to turn it into video or use it in a scene.' : 'Upload your own voice recordings, or music you are allowed to use.'}</Empty>}
        </div>
      )}
      {detail && detail.status === 'ready' && <Detail key={detail.id} asset={detail} onClose={() => setOpen(null)} />}
    </div>
  );
}
