/** Building blocks for the media library: upload, pick, play. */
import { useRef, useState, type ReactNode } from 'react';
import { assetUrl, uploadAsset } from './api';
import { useStudio } from './core';
import { Button, Icon, Modal, approx, fmtSecs } from './ui';
import type { Asset, AssetKind, VisualKind } from './types';

// iPhones convert their own picture format to JPEG when only these types are asked for
export const ACCEPT: Record<AssetKind, string> = { image: 'image/jpeg,image/png,image/webp', video: 'video/mp4,video/quicktime,video/webm,video/*', audio: 'audio/*,.mp3,.m4a,.wav,.ogg,.flac' };
export const KIND_WORD: Record<AssetKind, string> = { image: 'picture', video: 'clip', audio: 'sound' };
/** What a moving picture really is. Used everywhere, so nothing is presented as something it is not. */
export const VISUAL_LABEL: Record<VisualKind, string> = { 'ai-video': 'AI video', 'photo-video': 'AI video from a picture', 'camera-move': 'Still with camera move', upload: 'Own clip' };

export function UploadButton({ kind, onDone, children, variant, small, reason }: { kind: AssetKind; onDone?: (a: Asset) => void; children?: ReactNode; variant?: 'primary' | 'secondary'; small?: boolean; reason?: string | null }) {
  const { toast, system } = useStudio();
  const input = useRef<HTMLInputElement>(null);
  const [sent, setSent] = useState<number | null>(null);
  const start = async (file: File | undefined) => {
    if (!file) return;
    const limit = system?.uploads?.[kind];
    if (limit && file.size > limit * 1048576) { toast(`This file is larger than ${limit} MB.`, 'error'); return; }
    setSent(0);
    try { const a = await uploadAsset<Asset>(kind, file, setSent); onDone?.(a); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSent(null); }
  };
  return (
    <>
      <input ref={input} type="file" accept={ACCEPT[kind]} hidden onChange={(e) => { void start(e.target.files?.[0]); e.target.value = ''; }} />
      <Button type="button" variant={variant} small={small} icon="upload" busy={sent !== null} reason={reason} onClick={() => input.current?.click()}>
        {sent === null ? children || `Upload a ${KIND_WORD[kind]}` : sent < 1 ? `Uploading ${Math.round(sent * 100)}%` : 'Preparing'}
      </Button>
    </>
  );
}

export function Thumb({ asset, className = '' }: { asset: Asset; className?: string }) {
  if (asset.kind === 'audio') return <span className={`thumb-box sound ${className}`}><Icon name="wave" size={22} /></span>;
  const src = asset.thumb ? assetUrl(asset.id, asset.thumb) : '';
  return <span className={`thumb-box ${className}`}>{src ? <img src={src} alt="" loading="lazy" /> : <Icon name={asset.kind === 'image' ? 'image' : 'clip'} size={22} />}</span>;
}

/** Choose something from the library, or upload it on the spot. */
export function AssetPicker({ kinds, title, onPick, onClose, note }: { kinds: AssetKind[]; title: string; onPick: (a: Asset) => void; onClose: () => void; note?: ReactNode }) {
  const { assets } = useStudio();
  const list = assets.filter((a) => a.status === 'ready' && (kinds.includes(a.kind) || (kinds.includes('audio') && a.kind === 'video' && a.sound)));
  return (
    <Modal title={title} onClose={onClose} wide>
      {note && <p className="muted small">{note}</p>}
      <div className="row wrap tight">{kinds.map((k) => <UploadButton key={k} kind={k} variant="primary" onDone={onPick} />)}</div>
      {!list.length ? <p className="muted mt">The library has nothing suitable yet. Upload a file to use it here.</p> : (
        <div className="pick-grid mt">
          {list.map((a) => (
            <button key={a.id} type="button" className="pick" onClick={() => onPick(a)}>
              <Thumb asset={a} />
              <span className="pick-name">{a.name}</span>
              <span className="muted small">{a.kind === 'image' ? 'Picture' : `${a.kind === 'video' ? (a.source === 'generated' ? 'AI video' : 'Clip') : 'Sound'}, ${fmtSecs(a.seconds)}`}</span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

export const estimateText = (s: number | null | undefined) => (s ? `${approx(s)} on this computer` : '');
