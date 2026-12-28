import { useEffect, useMemo, useRef, useState } from 'react';
import { getMediaBlob, putMedia } from '../db';
import {
  LIMITS,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  STEP_META,
  TIKTOK_AI_STEPS,
  TIKTOK_COMMERCIAL_STEPS,
} from '../constants';
import { ExportCancelledError, ExportError, exportProjectVideo, type ExportProgress } from '../exportVideo';
import { validateProduct, validateScript } from '../script';
import type { ExportInfo, PresenterRecord, Project, StepId } from '../types';
import { isSensitiveCategory } from '../types';
import { computeExportSignature, formatBytes, formatMMSS, formatRelativeTime, slugify } from '../utils';
import type { ToastKind } from './Toast';
import {
  IconAlert,
  IconArrowRight,
  IconCheck,
  IconClock,
  IconDownload,
  IconInfo,
  IconLock,
  IconShield,
  IconSparkle,
  IconX,
} from './Icons';

interface ExportStepProps {
  project: Project;
  presenter: PresenterRecord | null;
  updateProject: (updater: (project: Project) => Project) => void;
  notify: (message: string, kind?: ToastKind) => void;
  goTo: (step: StepId) => void;
  onExportingChange: (exporting: boolean) => void;
}

type CheckKey = 'product' | 'claims' | 'aiToggle' | 'commercial';
type CheckState = Record<CheckKey, boolean>;
type IssueGroup = 'product' | 'presenter' | 'script' | 'timeline';

interface PreflightIssue {
  group: IssueGroup;
  message: string;
  step: StepId;
}

interface ExportResultState {
  url: string;
  info: ExportInfo;
  bytes: number;
  signature: string;
  fromExisting: boolean;
}

const EMPTY_CHECKS: CheckState = { product: false, claims: false, aiToggle: false, commercial: false };

const CHECKS: Array<{ key: CheckKey; title: string; text: string; icon: 'eye' | 'shield' | 'spark' | 'bag' }> = [
  {
    key: 'product',
    title: 'Product looks identical to the real one',
    text: 'Check every clip: same product, packaging, colour and size as your real photos.',
    icon: 'eye',
  },
  {
    key: 'claims',
    title: 'Every claim is true and comes from my facts',
    text: 'Re-read the captions. No invented results, reviews, before/after claims or personal stories.',
    icon: 'shield',
  },
  {
    key: 'aiToggle',
    title: "I will switch on TikTok's AI-generated content setting",
    text: 'On the TikTok post screen, open More options (or Post settings) and turn on AI-generated content.',
    icon: 'spark',
  },
  {
    key: 'commercial',
    title: "I will switch on TikTok's commercial disclosure",
    text: 'Open Content disclosure and ads, turn on Disclose commercial content, then choose Your brand or Branded content.',
    icon: 'bag',
  },
];

const FIX_LABELS: Partial<Record<StepId, string>> = {
  product: 'Product',
  presenter: 'Presenter',
  script: 'Script',
  edit: 'Edit & export',
};

export function ExportStep({ project, presenter, updateProject, notify, goTo, onExportingChange }: ExportStepProps) {
  const [checks, setChecks] = useState<CheckState>(EMPTY_CHECKS);
  const [exporting, setExporting] = useState(false);
  const [cancelRequested, setCancelRequested] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [error, setError] = useState<{ message: string; technical?: string } | null>(null);
  const [result, setResult] = useState<ExportResultState | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const resultSectionRef = useRef<HTMLElement | null>(null);
  const scrollToResultRef = useRef(false);

  const signature = computeExportSignature(project);
  const currentExport = project.exported && project.exported.signature === signature ? project.exported : null;
  const product = project.product;
  const design = project.design;
  const items = project.timeline;
  const scenes = project.scenes;
  const sensitive = isSensitiveCategory(product.category);

  const productIssues = useMemo(() => validateProduct(product), [product]);
  const scriptIssues = useMemo(
    () => (project.scenes.length > 0 ? validateScript(project) : []),
    [project],
  );

  const issues: PreflightIssue[] = useMemo(() => {
    const list: PreflightIssue[] = [];
    productIssues.forEach((issue) => list.push({ group: 'product', message: issue.message, step: 'product' }));
    if (!presenter) {
      list.push({ group: 'presenter', message: "Add Hartley's reference image in Presenter.", step: 'presenter' });
    }
    if (scenes.length === 0) {
      list.push({ group: 'script', message: 'Build your four-scene script in the Script step.', step: 'script' });
    }
    scriptIssues.forEach((issue) => list.push({ group: 'script', message: issue.message, step: 'script' }));
    if (!design.ctaText.trim()) {
      list.push({
        group: 'timeline',
        message: 'Add a call-to-action label on the product card in Edit & export.',
        step: 'edit',
      });
    }
    if (items.length === 0) {
      list.push({ group: 'timeline', message: 'Upload at least one Flow clip in Edit & export.', step: 'edit' });
    }
    items.forEach((item, index) => {
      const kept = item.trimEnd - item.trimStart;
      if (!(kept >= 0.4) || item.trimStart < -0.001 || item.trimEnd > item.duration + 0.05) {
        list.push({
          group: 'timeline',
          message: `Clip ${index + 1} has an invalid trim. Keep at least 0.4 seconds inside the clip.`,
          step: 'edit',
        });
      }
    });
    if (sensitive) {
      scenes.forEach((scene, index) => {
        if (scene.visualMode !== 'use-real') return;
        const linked = items.filter((item) => item.sceneId === scene.id);
        if (linked.length === 0) {
          list.push({
            group: 'timeline',
            message: `Scene ${index + 1} shows product use or effects. Add your real footage for it in Edit & export.`,
            step: 'edit',
          });
        } else if (linked.some((item) => item.source !== 'real')) {
          list.push({
            group: 'timeline',
            message: `Scene ${index + 1} shows product use or effects. Replace its Flow/AI clip with real footage before exporting.`,
            step: 'edit',
          });
        }
      });
    }
    return list;
  }, [productIssues, scriptIssues, presenter, scenes, design.ctaText, items, sensitive]);

  const preflightOk = issues.length === 0;
  const allChecked = checks.product && checks.claims && checks.aiToggle && checks.commercial;
  const productOk = !issues.some((issue) => issue.group === 'product');
  const presenterScriptOk = !issues.some((issue) => issue.group === 'presenter' || issue.group === 'script');
  const timelineOk = !issues.some((issue) => issue.group === 'timeline');
  const useRealScenes = sensitive ? scenes.filter((scene) => scene.visualMode === 'use-real').length : 0;

  // Load the saved export for this exact project version (if it exists).
  useEffect(() => {
    let cancelled = false;
    if (!currentExport) {
      setResult((previous) => (previous && previous.signature !== signature ? null : previous));
      return;
    }
    (async () => {
      try {
        const blob = await getMediaBlob(project.id, 'export-last');
        if (cancelled || !blob) return;
        const url = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        const old = resultUrlRef.current;
        resultUrlRef.current = url;
        setResult({ url, info: currentExport, bytes: blob.size, signature, fromExisting: true });
        if (old) URL.revokeObjectURL(old);
      } catch {
        // The saved copy could not be read; the user can export again.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [project.id, signature, currentExport]);

  useEffect(() => {
    if (result && result.signature === signature && scrollToResultRef.current) {
      scrollToResultRef.current = false;
      window.setTimeout(() => {
        resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    }
  }, [result, signature]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
        resultUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!exporting) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [exporting]);

  function toggleCheck(key: CheckKey) {
    if (exporting) return;
    setChecks((current) => ({ ...current, [key]: !current[key] }));
  }

  async function handleExport() {
    if (!preflightOk || !allChecked || exporting) return;
    setError(null);
    setStorageWarning(null);
    setCancelRequested(false);
    setExporting(true);
    onExportingChange(true);
    setProgress({ percent: 0, message: 'Preparing your ad…' });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await exportProjectVideo(project, {
        signal: controller.signal,
        onProgress: (next) => {
          if (!controller.signal.aborted) setProgress(next);
        },
      });

      const info: ExportInfo = {
        signature: res.signature,
        filename: res.filename,
        bytes: res.bytes,
        duration: res.duration,
        createdAt: new Date().toISOString(),
        width: OUTPUT_WIDTH,
        height: OUTPUT_HEIGHT,
        mime: 'video/mp4',
      };

      let stored = true;
      try {
        await putMedia(project.id, 'export-last', res.blob, res.filename, 'video/mp4');
      } catch {
        stored = false;
      }

      const url = URL.createObjectURL(res.blob);
      const old = resultUrlRef.current;
      resultUrlRef.current = url;
      scrollToResultRef.current = true;
      setResult({ url, info, bytes: res.bytes, signature: res.signature, fromExisting: false });
      if (old) URL.revokeObjectURL(old);

      if (stored) {
        updateProject((current) => ({ ...current, exported: info }));
        notify('Your 1080 × 1920 MP4 is ready. Download it below.', 'success');
      } else {
        const warning = 'This device has no local space to keep a copy of the export. Download it now before leaving this page.';
        setStorageWarning(warning);
        notify('Export ready, but this device could not store a copy. Download it now.', 'error');
      }
      setChecks(EMPTY_CHECKS);
      setProgress({ percent: 100, message: 'Export complete.' });
    } catch (caught) {
      if (caught instanceof ExportCancelledError) {
        setProgress(null);
        notify('Export cancelled. No file was created.', 'info');
      } else {
        const message = caught instanceof ExportError ? caught.message : 'The export failed. Try again with fewer clips or shorter trims.';
        const technical =
          caught instanceof ExportError
            ? caught.technical
            : caught instanceof Error
              ? caught.message
              : String(caught);
        setError({ message, technical });
        setProgress(null);
        notify(message, 'error');
      }
    } finally {
      abortRef.current = null;
      setExporting(false);
      setCancelRequested(false);
      onExportingChange(false);
    }
  }

  function cancelExport() {
    if (!abortRef.current) return;
    setCancelRequested(true);
    setProgress((current) => (current ? { ...current, message: 'Cancelling export…' } : current));
    abortRef.current.abort();
  }

  const hasCurrentResult = Boolean(result && result.signature === signature);
  const helperText = exporting
    ? 'Exporting in your browser. Keep this tab open and the screen awake.'
    : !preflightOk
      ? 'Fix the issues above to enable export.'
      : !allChecked
        ? 'Tick all four checks to enable export.'
        : 'Ready. The MP4 is encoded on this device with ffmpeg.wasm.';
  const defaultFilename = `${slugify(product.name || 'hartley')}-tiktok-ad-1080x1920.mp4`;

  return (
    <div className="stack-lg">
      {/* Export result */}
      {hasCurrentResult && result ? (
        <section className="panel export-result-panel" ref={resultSectionRef} aria-live="polite">
          <div className="export-result-head">
            <span className="success-orb">
              <IconCheck size={24} />
            </span>
            <div>
              <span className="eyebrow">Export complete</span>
              <h2>Your ad is ready.</h2>
              <p className="muted small">
                {result.info.filename} · {formatBytes(result.bytes)} · {formatMMSS(result.info.duration)} · {result.info.width} ×{' '}
                {result.info.height} MP4
              </p>
            </div>
          </div>
          <div className="export-result-body">
            <video className="export-video" src={result.url} controls playsInline preload="metadata" />
            <div className="export-result-actions">
              <a className="btn btn-primary btn-lg btn-download" href={result.url} download={result.info.filename}>
                <IconDownload size={20} /> Download MP4
              </a>
              <div className="callout info inline-callout">
                <IconInfo size={18} />
                <div>
                  <strong>Saved {formatRelativeTime(result.info.createdAt)}.</strong>{' '}
                  {storageWarning || 'Kept in this project so you can re-download it.'} On iPhone, if the file opens instead of saving, tap
                  Share → Save Video, then pick it from Photos in TikTok.
                </div>
              </div>
              <p className="muted small">
                Share this file to TikTok. Before posting, switch on TikTok's AI-generated content setting and commercial disclosure — reminders
                are below.
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {/* Preflight */}
      <section className="panel" aria-labelledby="preflight-title">
        <div className="panel-head">
          <div>
            <h2 id="preflight-title">Preflight check</h2>
            <p className="muted small">Everything that blocks the download is listed here with a shortcut to fix it.</p>
          </div>
          <span className={`chip ${preflightOk ? 'chip-success' : 'chip-danger'}`}>
            {preflightOk ? (
              <>
                <IconCheck size={13} /> Ready
              </>
            ) : (
              <>
                <IconAlert size={13} /> {issues.length} to fix
              </>
            )}
          </span>
        </div>

        <div className="status-list">
          <div className="status-row">
            <span className={`status-icon ${productOk ? 'ok' : 'bad'}`}>{productOk ? <IconCheck size={16} /> : <IconX size={16} />}</span>
            <div>
              <strong>Product & facts</strong>
              <p className="muted small">
                {productOk
                  ? `${product.photos.length} real photo${product.photos.length === 1 ? '' : 's'} · ${product.features.filter((f) => f.trim()).length} facts · ${product.price.trim()}${product.offer.trim() ? ` · ${product.offer.trim()}` : ''}`
                  : 'Add the missing photos or product facts in the Product step.'}
              </p>
            </div>
          </div>
          <div className="status-row">
            <span className={`status-icon ${presenterScriptOk ? 'ok' : 'bad'}`}>{presenterScriptOk ? <IconCheck size={16} /> : <IconX size={16} />}</span>
            <div>
              <strong>Presenter & script</strong>
              <p className="muted small">
                {presenterScriptOk
                  ? `Hartley saved · ${scenes.length} scenes · all ${scenes.reduce((sum, scene) => sum + scene.text.trim().split(/\s+/).filter(Boolean).length, 0)} spoken words, every scene within 18`
                  : !presenter
                    ? "Hartley's reference image is not saved yet."
                    : 'Fix the script issues listed below.'}
              </p>
            </div>
          </div>
          <div className="status-row">
            <span className={`status-icon ${timelineOk ? 'ok' : 'bad'}`}>{timelineOk ? <IconCheck size={16} /> : <IconX size={16} />}</span>
            <div>
              <strong>Timeline & design</strong>
              <p className="muted small">
                {timelineOk
                  ? `${items.length} clip${items.length === 1 ? '' : 's'} · ${formatMMSS(items.reduce((sum, item) => sum + Math.max(0, item.trimEnd - item.trimStart), 0))} total · CTA “${design.ctaText.trim()}”`
                  : 'Fix the clip, trim, CTA or real-footage issues listed below.'}
              </p>
            </div>
          </div>
          <div className="status-row">
            <span className={`status-icon ${sensitive ? (timelineOk ? 'ok' : 'bad') : 'neutral'}`}>
              {sensitive ? timelineOk ? <IconCheck size={16} /> : <IconAlert size={16} /> : <IconLock size={16} />}
            </span>
            <div>
              <strong>Category rules</strong>
              <p className="muted small">
                {sensitive
                  ? timelineOk
                    ? `${product.category}: ${useRealScenes} use/effect scene${useRealScenes === 1 ? '' : 's'} fully covered by real footage. No AI use/effect scenes.`
                    : `${product.category}: every scene marked as showing product use or effects must use your real footage.`
                  : `${product.category || 'This category'} has no extra use/effect block. AI clips are allowed for all scenes.`}
              </p>
            </div>
          </div>
        </div>

        {!preflightOk ? (
          <div className="preflight-issues" role="alert">
            <h3>Fix before downloading</h3>
            <div className="issue-list">
              {issues.map((issue, index) => (
                <div className="preflight-issue" key={`${issue.group}-${index}`}>
                  <span>{issue.message}</span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => goTo(issue.step)}>
                    Fix in {FIX_LABELS[issue.step] || 'Edit & export'} <IconArrowRight size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {project.exported && !currentExport && !hasCurrentResult ? (
          <div className="callout info inline-callout">
            <IconInfo size={18} />
            <div>This project changed since its last export. Export again to get a fresh MP4.</div>
          </div>
        ) : null}
      </section>

      {/* Checklist */}
      <section className="panel" aria-labelledby="checklist-title">
        <div className="panel-head">
          <div>
            <span className="eyebrow">Check before download</span>
            <h2 id="checklist-title">Tick all four before you export</h2>
            <p className="muted small">These checks reset after every export so each download gets a fresh review.</p>
          </div>
          <span className="chip">{Object.values(checks).filter(Boolean).length} / 4</span>
        </div>

        <div className="check-list">
          {CHECKS.map((item) => {
            const checked = checks[item.key];
            return (
              <label className={`check-row ${checked ? 'is-checked' : ''}`} key={item.key}>
                <input
                  type="checkbox"
                  className="visually-hidden"
                  checked={checked}
                  disabled={exporting}
                  onChange={() => toggleCheck(item.key)}
                />
                <span className="check-box" aria-hidden="true">
                  {checked ? <IconCheck size={16} /> : null}
                </span>
                <span className="check-copy">
                  <strong>{item.title}</strong>
                  <span className="muted small">{item.text}</span>
                </span>
              </label>
            );
          })}
        </div>

        <div className="callout warning inline-callout checklist-warning">
          <IconAlert size={19} />
          <div>
            <strong>TikTok disclosures are required.</strong> Turn on TikTok's AI-generated content setting and commercial disclosure before you
            post. The “AI-generated” label burned into this video does not replace TikTok's own settings.
          </div>
        </div>
      </section>

      {/* Export action */}
      <section className="panel export-action-panel" aria-labelledby="export-title">
        <div className="export-action-head">
          <div>
            <h2 id="export-title">Export your MP4</h2>
            <p className="muted small">
              {OUTPUT_WIDTH} × {OUTPUT_HEIGHT} · {OUTPUT_HEIGHT === 1920 ? '9:16' : ''} vertical · H.264 video + AAC audio · MP4 · single-thread
              ffmpeg.wasm in your browser
            </p>
          </div>
          <span className="chip">
            <IconLock size={12} /> AI label burned in
          </span>
        </div>

        <div className="export-specs">
          <div>
            <span>File</span>
            <strong>{hasCurrentResult && result ? result.info.filename : defaultFilename}</strong>
          </div>
          <div>
            <span>Length</span>
            <strong>{formatMMSS(items.reduce((sum, item) => sum + Math.max(0, item.trimEnd - item.trimStart), 0))}</strong>
          </div>
          <div>
            <span>Music</span>
            <strong>
              {project.music && project.music.volume > 0
                ? `${Math.round(project.music.volume * 100)}% · loops and fades`
                : 'None'}
            </strong>
          </div>
        </div>

        {exporting ? (
          <div className="export-progress" aria-live="polite">
            <div className="export-progress-top">
              <span>{progress?.message || 'Exporting…'}</span>
              <strong>{progress?.percent ?? 0}%</strong>
            </div>
            <div
              className="progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress?.percent ?? 0}
              aria-label="Export progress"
            >
              <span style={{ width: `${progress?.percent ?? 0}%` }} />
            </div>
            <p className="muted small">
              <IconClock size={14} /> Video encoding runs on this device and can take a few minutes for 30 seconds of 1080p video. Keep this
              tab open and the screen awake.
            </p>
          </div>
        ) : null}

        {error ? (
          <div className="callout danger inline-callout export-error" role="alert">
            <IconAlert size={19} />
            <div>
              <strong>The export did not finish.</strong>
              <p>{error.message}</p>
              {error.technical ? (
                <details>
                  <summary>Technical details</summary>
                  <pre>{error.technical}</pre>
                </details>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="export-buttons">
          <button
            type="button"
            className="btn btn-primary btn-xl"
            onClick={() => void handleExport()}
            disabled={exporting || !preflightOk || !allChecked}
          >
            {exporting ? <span className="spinner" aria-hidden="true" /> : <IconDownload size={21} />}
            {exporting ? `Exporting… ${progress?.percent ?? 0}%` : hasCurrentResult ? 'Export again (1080 × 1920 MP4)' : 'Export 1080 × 1920 MP4'}
          </button>
          {exporting ? (
            <button type="button" className="btn btn-secondary btn-xl" onClick={cancelExport} disabled={cancelRequested}>
              {cancelRequested ? 'Cancelling…' : 'Cancel export'}
            </button>
          ) : null}
        </div>
        <p className={`export-helper small ${!preflightOk || (!allChecked && !exporting) ? 'muted' : ''}`}>{helperText}</p>
      </section>

      {/* TikTok reminders */}
      <section className="panel tiktok-panel" aria-labelledby="tiktok-title">
        <div className="panel-head">
          <div>
            <span className="eyebrow">Before you post</span>
            <h2 id="tiktok-title">Switch on both TikTok settings</h2>
            <p className="muted small">TikTok changes menu names by region and app version. Look for these setting names on the post screen.</p>
          </div>
        </div>
        <div className="tiktok-grid">
          <div className="tiktok-card">
            <span className="tiktok-icon">
              <IconSparkle size={20} />
            </span>
            <h3>AI-generated content</h3>
            <ol>
              {TIKTOK_AI_STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
          <div className="tiktok-card">
            <span className="tiktok-icon">
              <IconShield size={20} />
            </span>
            <h3>Commercial disclosure</h3>
            <ol>
              {TIKTOK_COMMERCIAL_STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
        </div>
        <div className="tiktok-foot">
          <IconAlert size={17} />
          <span>
            Keep the burned-in “AI-generated” label on the video. It stays on every frame and cannot be turned off in Hartley Ad Studio.
          </span>
        </div>
      </section>
    </div>
  );
}
