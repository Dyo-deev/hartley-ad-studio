import { useRef, useState } from 'react';
import { PRESENTER_DESCRIPTION, PRESENTER_TRAITS } from '../constants';
import type { PresenterRecord } from '../types';
import { formatBytes, formatRelativeTime } from '../utils';
import { IconAlert, IconCamera, IconCheck, IconDownload, IconInfo, IconLock, IconUser } from './Icons';

export function PresenterStep({
  presenter,
  presenterUrl,
  onReplace,
}: {
  presenter: PresenterRecord | null;
  presenterUrl: string | undefined;
  onReplace: (file: File) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      await onReplace(file);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The reference image could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="presenter-layout">
      <section className="panel presenter-photo-panel">
        {presenterUrl ? (
          <div className="presenter-photo">
            <img src={presenterUrl} alt="Hartley, your recurring AI presenter" />
            <span className="presenter-saved">
              <IconCheck size={13} /> Saved on device
            </span>
          </div>
        ) : (
          <div className="presenter-photo presenter-photo-empty">
            <IconUser size={52} />
            <strong>No reference saved yet</strong>
            <span>Upload a clear portrait of Hartley.</span>
          </div>
        )}

        <input
          ref={inputRef}
          className="visually-hidden"
          type="file"
          accept="image/*"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            void handleFile(file);
            event.currentTarget.value = '';
          }}
        />

        <div className="presenter-photo-actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={() => inputRef.current?.click()} disabled={busy}>
            {busy ? <span className="spinner" aria-hidden="true" /> : <IconCamera size={19} />}
            {busy ? 'Saving reference…' : presenter ? 'Replace reference image' : 'Upload reference image'}
          </button>
          {presenterUrl ? (
            <a className="btn btn-secondary btn-lg" href={presenterUrl} download={presenter?.name || 'hartley-reference.jpg'}>
              <IconDownload size={18} /> Download image
            </a>
          ) : null}
        </div>

        <p className="muted small presenter-meta">
          {presenter
            ? `${presenter.source === 'starter' ? 'Starter portrait' : 'Your uploaded portrait'} · ${formatBytes(presenter.size)} · saved ${formatRelativeTime(presenter.updatedAt)}`
            : 'JPG, PNG or WebP · up to 15 MB'}
        </p>

        {error ? (
          <div className="callout danger inline-callout" role="alert">
            <IconAlert size={18} />
            <div>{error}</div>
          </div>
        ) : null}

        {presenter?.source === 'starter' ? (
          <div className="callout info inline-callout">
            <IconInfo size={18} />
            <div>
              A starter portrait is saved as Hartley's reference so you can try every step now. Upload your own image once to replace it.
            </div>
          </div>
        ) : null}
      </section>

      <div className="stack-md">
        <section className="panel">
          <span className="eyebrow">Locked in every prompt</span>
          <h2 className="section-heading">The same Hartley in every scene.</h2>
          <blockquote className="locked-quote">
            <IconLock size={20} />
            <span>{PRESENTER_DESCRIPTION}</span>
          </blockquote>
          <p className="muted small">
            This exact description is inserted into every Flow prompt. Use it together with the saved reference image so her face, hair,
            outfit and warm manner stay consistent across all clips.
          </p>
          <div className="trait-chips" aria-label="Locked presenter traits">
            {PRESENTER_TRAITS.map((trait) => (
              <span className="chip" key={trait}>
                {trait}
              </span>
            ))}
          </div>
        </section>

        <section className="panel">
          <h3 className="panel-subtitle">How to keep her consistent in Google Flow</h3>
          <ol className="tip-list">
            <li>
              <span className="tip-num">1</span>
              <div>
                <strong>Save her once.</strong>
                <p className="muted small">Your reference image is stored in this browser (IndexedDB) and reused in every project.</p>
              </div>
            </li>
            <li>
              <span className="tip-num">2</span>
              <div>
                <strong>Attach the same image every time.</strong>
                <p className="muted small">Use the saved reference for every scene you generate in Google Flow. Download it here if you need it on another device.</p>
              </div>
            </li>
            <li>
              <span className="tip-num">3</span>
              <div>
                <strong>Keep the brown ribbed top.</strong>
                <p className="muted small">The outfit is part of the locked description. A front-facing portrait gives Flow the clearest reference.</p>
              </div>
            </li>
          </ol>
        </section>
      </div>
    </div>
  );
}
