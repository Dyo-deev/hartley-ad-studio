import { useRef, useState, type ChangeEvent } from 'react';
import { deleteMedia, getMediaBlob, putMedia } from '../db';
import { revokeAssetURL, setAssetURLFromBlob, useAssetUrl } from '../assetUrls';
import {
  CAPTION_BACKGROUNDS,
  CAPTION_COLORS,
  CAPTION_POSITIONS,
  DEFAULT_CTA,
  LIMITS,
  MAX_TIMELINE_CLIPS,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
} from '../constants';
import {
  analyzeAudio,
  analyzeVideo,
  looksLikeAudio,
  looksLikeVideo,
  MAX_AUDIO_BYTES,
  MAX_VIDEO_BYTES,
  storeAssetBlob,
} from '../media';
import type {
  AssetRef,
  CaptionBg,
  CaptionPos,
  DesignOptions,
  FootageSource,
  MusicState,
  Project,
  Scene,
  StepId,
  TimelineItem,
} from '../types';
import { isSensitiveCategory } from '../types';
import { clamp, formatBytes, formatMMSS, formatSeconds, roundTo, uid } from '../utils';
import { AdPreview } from './AdPreview';
import { Modal } from './Modal';
import type { ToastKind } from './Toast';
import {
  IconAlert,
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconFilm,
  IconInfo,
  IconLock,
  IconMusic,
  IconPlus,
  IconTrash,
  IconUpload,
  IconVolume,
} from './Icons';

interface EditStepProps {
  project: Project;
  updateProject: (updater: (project: Project) => Project) => void;
  notify: (message: string, kind?: ToastKind) => void;
  goTo: (step: StepId) => void;
}

function ClipPoster({ projectId, posterId }: { projectId: string; posterId?: string | null }) {
  const url = useAssetUrl(projectId, posterId);
  return url ? <img src={url} alt="" /> : <IconFilm size={22} />;
}

function FootageTrayCard({
  projectId,
  asset,
  alreadyAdded,
  timelineFull,
  onAdd,
}: {
  projectId: string;
  asset: AssetRef;
  alreadyAdded: boolean;
  timelineFull: boolean;
  onAdd: () => void;
}) {
  const poster = useAssetUrl(projectId, asset.posterId);
  return (
    <div className="tray-card">
      <div className="tray-thumb">
        {poster ? <img src={poster} alt="" /> : <IconFilm size={22} />}
        <span>{formatSeconds(asset.duration || 0)}</span>
      </div>
      <div className="tray-copy">
        <strong title={asset.name}>{asset.name}</strong>
        <span className="muted small">{formatBytes(asset.size)} · real footage</span>
      </div>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={onAdd}
        disabled={alreadyAdded || (timelineFull && !alreadyAdded)}
        title={timelineFull && !alreadyAdded ? 'Timeline is full. Remove a clip first.' : undefined}
      >
        {alreadyAdded ? (
          <>
            <IconCheck size={15} /> In timeline
          </>
        ) : (
          <>
            <IconPlus size={15} /> Add to timeline
          </>
        )}
      </button>
    </div>
  );
}

function pickSceneId(existing: TimelineItem[], scenes: Scene[], source: FootageSource): string | null {
  if (scenes.length === 0) return null;
  if (source === 'real') {
    const needed = scenes.find(
      (scene) => scene.visualMode === 'use-real' && !existing.some((item) => item.sceneId === scene.id && item.source === 'real'),
    );
    if (needed) return needed.id;
  }
  const withoutClip = scenes.find((scene) => !existing.some((item) => item.sceneId === scene.id));
  if (withoutClip) return withoutClip.id;
  let best: Scene = scenes[0];
  let bestCount = Number.POSITIVE_INFINITY;
  for (const scene of scenes) {
    const count = existing.filter((item) => item.sceneId === scene.id).length;
    if (count < bestCount) {
      best = scene;
      bestCount = count;
    }
  }
  return best.id;
}

export function EditStep({ project, updateProject, notify, goTo }: EditStepProps) {
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [musicBusy, setMusicBusy] = useState(false);
  const [musicError, setMusicError] = useState<string | null>(null);
  const [musicStatus, setMusicStatus] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const clipInputRef = useRef<HTMLInputElement>(null);
  const musicInputRef = useRef<HTMLInputElement>(null);

  const product = project.product;
  const design = project.design;
  const scenes = project.scenes;
  const items = project.timeline;
  const sensitive = isSensitiveCategory(product.category);
  const mainPhoto = product.photos[0];
  const totalKept = items.reduce((sum, item) => sum + Math.max(0, item.trimEnd - item.trimStart), 0);
  const timelineFull = items.length >= MAX_TIMELINE_CLIPS;

  const patchDesign = (changes: Partial<DesignOptions>) => {
    updateProject((current) => ({ ...current, design: { ...current.design, ...changes } }));
  };

  const patchItem = (itemId: string, changes: Partial<TimelineItem>) => {
    updateProject((current) => ({
      ...current,
      timeline: current.timeline.map((item) => (item.id === itemId ? { ...item, ...changes } : item)),
    }));
  };

  const patchMusic = (changes: Partial<MusicState>) => {
    updateProject((current) => (current.music ? { ...current, music: { ...current.music, ...changes } } : current));
  };

  async function handleClipFiles(fileList: FileList | File[] | null) {
    const files = Array.from(fileList || []);
    if (files.length === 0 || uploading) return;
    setUploadError(null);
    const remaining = MAX_TIMELINE_CLIPS - project.timeline.length;
    if (remaining <= 0) {
      const message = `Your timeline is full (${MAX_TIMELINE_CLIPS} clips). Remove a clip before adding another.`;
      setUploadError(message);
      notify(message, 'error');
      return;
    }
    const errors: string[] = [];
    const chosen = files.slice(0, remaining);
    if (files.length > remaining) errors.push(`Only ${remaining} more clip${remaining === 1 ? '' : 's'} can be added (${MAX_TIMELINE_CLIPS} max).`);

    setUploading(true);
    let working = [...project.timeline];
    const added: TimelineItem[] = [];

    for (let index = 0; index < chosen.length; index += 1) {
      const file = chosen[index];
      const label = file.name || `Flow clip ${index + 1}`;
      if (!looksLikeVideo(file)) {
        errors.push(`${label}: not a video. Use MP4, MOV or WebM.`);
        continue;
      }
      if (file.size > MAX_VIDEO_BYTES) {
        errors.push(`${label} is ${formatBytes(file.size)}. Keep each clip under 250 MB.`);
        continue;
      }
      setUploadStatus(`Checking clip ${index + 1} of ${chosen.length}: ${label.length > 30 ? `${label.slice(0, 27)}…` : label}`);
      try {
        const meta = await analyzeVideo(file, label);
        if (meta.duration < 0.5) {
          errors.push(`${label} is ${formatSeconds(meta.duration)}. Use a clip of at least 0.5 seconds.`);
          continue;
        }
        const assetId = uid('clip');
        const mime = file.type || 'video/mp4';
        await storeAssetBlob(project.id, assetId, file, label, mime);
        let posterId: string | null = null;
        if (meta.posterBlob) {
          posterId = `${assetId}_poster`;
          await storeAssetBlob(project.id, posterId, meta.posterBlob, `${label} poster.jpg`, 'image/jpeg');
        }
        const duration = roundTo(meta.duration, 2);
        const sceneId = pickSceneId(working, scenes, 'ai');
        const item: TimelineItem = {
          id: uid('item'),
          assetId,
          name: label,
          mime,
          size: file.size,
          duration,
          trimStart: 0,
          trimEnd: duration,
          source: 'ai',
          sceneId,
          posterId,
          width: meta.width,
          height: meta.height,
        };
        added.push(item);
        working = [...working, item];
      } catch (error) {
        errors.push(error instanceof Error ? error.message : `${label} could not be opened.`);
      }
    }

    if (added.length > 0) {
      updateProject((current) => ({ ...current, timeline: [...current.timeline, ...added].slice(0, MAX_TIMELINE_CLIPS) }));
      notify(`${added.length} Flow clip${added.length === 1 ? '' : 's'} added to the timeline.`, 'success');
    }
    if (errors.length > 0) {
      setUploadError(errors.join(' '));
      notify(errors[0], 'error');
    }
    setUploading(false);
    setUploadStatus('');
  }

  function addFootageToTimeline(asset: AssetRef) {
    if (project.timeline.length >= MAX_TIMELINE_CLIPS) {
      notify(`Your timeline is full (${MAX_TIMELINE_CLIPS} clips). Remove a clip first.`, 'error');
      return;
    }
    if (project.timeline.some((item) => item.assetId === asset.id)) {
      notify('This real footage is already in your timeline.', 'info');
      return;
    }
    const duration = roundTo(asset.duration || 0, 2);
    if (duration < 0.5) {
      notify('This real footage is too short. Use a clip of at least 0.5 seconds.', 'error');
      return;
    }
    const item: TimelineItem = {
      id: uid('item'),
      assetId: asset.id,
      name: asset.name,
      mime: asset.mime,
      size: asset.size,
      duration,
      trimStart: 0,
      trimEnd: duration,
      source: 'real',
      sceneId: pickSceneId(project.timeline, scenes, 'real'),
      posterId: asset.posterId ?? null,
      width: asset.width,
      height: asset.height,
    };
    updateProject((current) => ({ ...current, timeline: [...current.timeline, item].slice(0, MAX_TIMELINE_CLIPS) }));
    notify('Real footage added to your timeline.', 'success');
  }

  function moveItem(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= project.timeline.length) return;
    updateProject((current) => {
      const next = [...current.timeline];
      const [moved] = next.splice(index, 1);
      if (!moved) return current;
      next.splice(target, 0, moved);
      return { ...current, timeline: next };
    });
  }

  function removeItem(itemId: string) {
    const item = project.timeline.find((entry) => entry.id === itemId);
    if (!item) return;
    const remaining = project.timeline.filter((entry) => entry.id !== itemId);
    updateProject((current) => ({ ...current, timeline: current.timeline.filter((entry) => entry.id !== itemId) }));

    const clipStillUsed =
      remaining.some((entry) => entry.assetId === item.assetId) ||
      project.product.realFootage.some((asset) => asset.id === item.assetId);
    if (!clipStillUsed) {
      revokeAssetURL(project.id, item.assetId);
      deleteMedia(project.id, item.assetId).catch(() => undefined);
    }
    if (item.posterId) {
      const posterStillUsed =
        remaining.some((entry) => entry.posterId === item.posterId) ||
        project.product.realFootage.some((asset) => asset.posterId === item.posterId);
      if (!posterStillUsed) {
        revokeAssetURL(project.id, item.posterId);
        deleteMedia(project.id, item.posterId).catch(() => undefined);
      }
    }
    notify('Clip removed from the timeline.', 'info');
  }

  async function handleMusicFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setMusicError(null);
    if (!looksLikeAudio(file)) {
      const message = 'That file is not audio. Use an MP3, M4A or WAV file.';
      setMusicError(message);
      notify(message, 'error');
      return;
    }
    if (file.size > MAX_AUDIO_BYTES) {
      const message = `${file.name || 'That track'} is ${formatBytes(file.size)}. Music must be 25 MB or smaller.`;
      setMusicError(message);
      notify(message, 'error');
      return;
    }
    setMusicBusy(true);
    setMusicStatus('Checking audio…');
    const previousMusicId = project.music?.assetId ?? null;
    try {
      const meta = await analyzeAudio(file);
      const assetId = uid('music');
      const name = file.name || 'music.mp3';
      const mime = file.type || 'audio/mpeg';
      await storeAssetBlob(project.id, assetId, file, name, mime);
      updateProject((current) => ({
        ...current,
        music: {
          assetId,
          name,
          mime,
          size: file.size,
          duration: roundTo(meta.duration, 2),
          volume: current.music?.volume ?? 0.25,
        },
      }));
      if (previousMusicId && previousMusicId !== assetId) {
        revokeAssetURL(project.id, previousMusicId);
        deleteMedia(project.id, previousMusicId).catch(() => undefined);
      }
      notify('Music added. It loops under your clips and fades out at the end.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The music file could not be opened.';
      setMusicError(message);
      notify(message, 'error');
    } finally {
      setMusicBusy(false);
      setMusicStatus('');
    }
  }

  function removeMusic() {
    const current = project.music;
    updateProject((p) => ({ ...p, music: null }));
    if (current) {
      revokeAssetURL(project.id, current.assetId);
      deleteMedia(project.id, current.assetId).catch(() => undefined);
    }
    notify('Music removed.', 'info');
  }

  return (
    <div className="edit-layout">
      <aside className="preview-col" aria-label="Live preview">
        <div className="panel preview-panel">
          <div className="preview-head">
            <div>
              <span className="eyebrow">Live preview</span>
              <h2>Your ad</h2>
            </div>
            <span className="chip">9:16</span>
          </div>
          {previewOpen ? (
            <div className="preview-paused-placeholder">
              <IconFilm size={28} />
              <span>Preview is open in the large window.</span>
            </div>
          ) : (
            <AdPreview project={project} onExpand={() => setPreviewOpen(true)} />
          )}
          <div className="preview-meta">
            <span>
              <IconLock size={13} /> AI label on every frame
            </span>
            <span>{formatMMSS(totalKept)}</span>
          </div>
        </div>
      </aside>

      <div className="edit-main">
        <div className="stack-lg">
          {sensitive ? (
            <div className="callout warning" role="note">
              <IconAlert size={20} />
              <div>
                <strong>{product.category} rules apply.</strong> Any scene marked as showing product use or effects must use your real footage
                here. Flow/AI clips are blocked for those scenes. Check each clip's footage type below.
              </div>
            </div>
          ) : null}

          {/* Upload Flow clips */}
          <section className="panel" aria-labelledby="flow-clips-title">
            <div className="panel-head">
              <div>
                <h2 id="flow-clips-title">Add your Flow clips</h2>
                <p className="muted small">
                  Upload the clips you generated in Google Flow. Each clip is trimmed, captioned with its linked scene and fitted to 9:16.
                </p>
              </div>
              <span className="chip">{items.length} / {MAX_TIMELINE_CLIPS} clips</span>
            </div>

            <div
              className={`upload-zone ${dragOver ? 'is-over' : ''} ${uploading ? 'is-busy' : ''}`}
              onDragOver={(event) => {
                event.preventDefault();
                if (!uploading && !timelineFull) setDragOver(true);
              }}
              onDragLeave={(event) => {
                if (event.currentTarget === event.target || !event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDragOver(false);
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragOver(false);
                if (!uploading && !timelineFull) void handleClipFiles(event.dataTransfer.files);
              }}
            >
              <span className="upload-icon">
                {uploading ? <span className="spinner" aria-hidden="true" /> : <IconUpload size={24} />}
              </span>
              <div className="upload-copy">
                <strong>{uploading ? uploadStatus || 'Checking clips…' : dragOver ? 'Drop your clips here' : 'Drop Flow clips here, or choose files'}</strong>
                <span className="muted small">
                  MP4, MOV or WebM · up to 250 MB each · multiple files supported{timelineFull ? ' · Timeline full' : ''}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => clipInputRef.current?.click()}
                disabled={uploading || timelineFull}
              >
                {uploading ? 'Checking clips…' : 'Upload Flow clips'}
              </button>
            </div>
            <input
              ref={clipInputRef}
              className="visually-hidden"
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/*"
              multiple
              onChange={(event) => {
                const files = event.currentTarget.files;
                void handleClipFiles(files);
                event.currentTarget.value = '';
              }}
            />
            <p className="hint upload-tip">
              Clips are centre-cropped to vertical 9:16. The first uploads link to Scene 1, Scene 2, and so on. Change any caption link or
              footage type in the timeline below.
            </p>
            {uploadError ? (
              <div className="callout danger inline-callout" role="alert">
                <IconAlert size={18} />
                <div>{uploadError}</div>
              </div>
            ) : null}
          </section>

          {/* Timeline */}
          <section aria-labelledby="timeline-title">
            <div className="section-title-row">
              <div>
                <h2 id="timeline-title" className="section-heading">Timeline</h2>
                <p className="muted small">
                  {items.length === 0
                    ? 'Your clips will appear here.'
                    : `${items.length} clip${items.length === 1 ? '' : 's'} · ${formatMMSS(totalKept)} total · reorder with the arrows, trim with the sliders`}
                </p>
              </div>
              {items.length > 0 ? <span className="chip chip-accent">{items.length} clip{items.length === 1 ? '' : 's'}</span> : null}
            </div>

            {items.length === 0 ? (
              <div className="empty-state panel">
                <span className="empty-icon">
                  <IconFilm size={26} />
                </span>
                <h3>No clips yet</h3>
                <p className="muted">
                  Generate your scenes in Google Flow, download the clips, then upload them above. You can upload up to {MAX_TIMELINE_CLIPS}{' '}
                  clips.
                </p>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => clipInputRef.current?.click()}
                  disabled={uploading}
                >
                  <IconUpload size={18} /> Choose clips
                </button>
              </div>
            ) : (
              <div className="timeline-list">
                {items.map((item, index) => {
                  const linkedScene = item.sceneId ? scenes.find((scene) => scene.id === item.sceneId) ?? null : null;
                  const needsReal = sensitive && linkedScene?.visualMode === 'use-real';
                  const violation = needsReal && item.source !== 'real';
                  const kept = Math.max(0, item.trimEnd - item.trimStart);
                  const maxStart = Math.max(0, roundTo(item.duration - 0.5, 2));
                  const minEnd = Math.min(item.duration, roundTo(item.trimStart + 0.5, 2));
                  const endValue = clamp(item.trimEnd, minEnd, item.duration);
                  const trimmed = item.trimStart > 0.001 || item.trimEnd < item.duration - 0.001;
                  const startPct = item.duration > 0 ? (item.trimStart / item.duration) * 100 : 0;
                  const widthPct = item.duration > 0 ? (kept / item.duration) * 100 : 0;
                  const sceneIndex = linkedScene ? scenes.findIndex((scene) => scene.id === linkedScene.id) : -1;

                  return (
                    <article className={`clip-card ${violation ? 'needs-real' : ''}`} key={item.id}>
                      <div className="clip-top">
                        <div className="clip-identity">
                          <span className="clip-index">{String(index + 1).padStart(2, '0')}</span>
                          <div className="clip-thumb">
                            <ClipPoster projectId={project.id} posterId={item.posterId} />
                          </div>
                          <div className="clip-title">
                            <strong title={item.name}>{item.name}</strong>
                            <span className="muted small">
                              {formatSeconds(kept)} of {formatSeconds(item.duration)} kept
                              {item.width && item.height ? ` · ${item.width}×${item.height}` : ''} · {formatBytes(item.size)}
                            </span>
                          </div>
                        </div>
                        <div className="clip-move">
                          <button
                            type="button"
                            className="btn btn-secondary btn-icon"
                            onClick={() => moveItem(index, -1)}
                            disabled={index === 0}
                            aria-label={`Move clip ${index + 1} up`}
                            title="Move earlier"
                          >
                            <IconArrowUp size={18} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-icon"
                            onClick={() => moveItem(index, 1)}
                            disabled={index === items.length - 1}
                            aria-label={`Move clip ${index + 1} down`}
                            title="Move later"
                          >
                            <IconArrowDown size={18} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon danger-hover"
                            onClick={() => removeItem(item.id)}
                            aria-label={`Remove clip ${index + 1}`}
                            title="Remove clip"
                          >
                            <IconTrash size={17} />
                          </button>
                        </div>
                      </div>

                      <div className="clip-grid">
                        <div className="field clip-field">
                          <label htmlFor={`scene-link-${item.id}`}>Caption from</label>
                          <select
                            id={`scene-link-${item.id}`}
                            className="select select-sm"
                            value={item.sceneId ?? ''}
                            onChange={(event) => patchItem(item.id, { sceneId: event.target.value || null })}
                            disabled={scenes.length === 0}
                          >
                            <option value="">No caption</option>
                            {scenes.map((scene, sceneIdx) => (
                              <option key={scene.id} value={scene.id}>
                                Scene {sceneIdx + 1}
                                {sensitive && scene.visualMode === 'use-real' ? ' (real footage only)' : ''} ·{' '}
                                {scene.text.length > 38 ? `${scene.text.slice(0, 35)}…` : scene.text || '(empty line)'}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="field clip-field">
                          <span className="control-label">Footage type</span>
                          <div className="seg seg-full" role="group" aria-label={`Footage type for clip ${index + 1}`}>
                            <button
                              type="button"
                              className={item.source === 'ai' ? 'is-active' : ''}
                              aria-pressed={item.source === 'ai'}
                              onClick={() => patchItem(item.id, { source: 'ai' })}
                            >
                              Flow / AI clip
                            </button>
                            <button
                              type="button"
                              className={item.source === 'real' ? 'is-active' : ''}
                              aria-pressed={item.source === 'real'}
                              onClick={() => patchItem(item.id, { source: 'real' })}
                            >
                              My real footage
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="trim-control">
                        <div className="trim-head">
                          <span className="control-label">Trim clip</span>
                          <span className="trim-readout">Keeps {formatSeconds(kept)} of {formatSeconds(item.duration)}</span>
                          {trimmed ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => patchItem(item.id, { trimStart: 0, trimEnd: item.duration })}
                            >
                              Use full clip
                            </button>
                          ) : null}
                        </div>
                        <div className="trim-bar" aria-hidden="true">
                          <span style={{ left: `${startPct}%`, width: `${widthPct}%` }} />
                        </div>
                        <div className="trim-sliders">
                          <label>
                            <span>
                              Start <strong>{formatSeconds(item.trimStart)}</strong>
                            </span>
                            <input
                              type="range"
                              min={0}
                              max={maxStart}
                              step={0.1}
                              value={clamp(item.trimStart, 0, maxStart)}
                              disabled={maxStart <= 0}
                              aria-label={`Trim start for clip ${index + 1}`}
                              onChange={(event) => {
                                const nextStart = clamp(roundTo(Number(event.target.value), 2), 0, maxStart);
                                const nextEnd = clamp(Math.max(item.trimEnd, roundTo(nextStart + 0.5, 2)), 0, item.duration);
                                patchItem(item.id, { trimStart: nextStart, trimEnd: nextEnd });
                              }}
                            />
                          </label>
                          <label>
                            <span>
                              End <strong>{formatSeconds(endValue)}</strong>
                            </span>
                            <input
                              type="range"
                              min={minEnd}
                              max={item.duration}
                              step={0.1}
                              value={endValue}
                              disabled={item.duration <= minEnd + 0.001}
                              aria-label={`Trim end for clip ${index + 1}`}
                              onChange={(event) => {
                                const nextEnd = clamp(roundTo(Number(event.target.value), 2), minEnd, item.duration);
                                patchItem(item.id, { trimEnd: nextEnd });
                              }}
                            />
                          </label>
                        </div>
                      </div>

                      <div className="clip-caption-preview">
                        <span className="control-label">On-screen caption</span>
                        <p className={linkedScene?.text ? '' : 'muted'}>
                          {linkedScene ? (linkedScene.text || 'This scene has no spoken line yet.') : 'No caption linked to this clip.'}
                        </p>
                      </div>

                      {violation ? (
                        <div className="callout danger inline-callout clip-warning" role="alert">
                          <IconAlert size={18} />
                          <div>
                            <strong>Scene {sceneIndex + 1} needs your real footage.</strong> This scene is marked as showing product use or
                            effects, so this Flow/AI clip cannot be used for it. Change the caption link, upload real footage and add it, or
                            mark this clip as “My real footage” if you filmed it yourself.
                          </div>
                        </div>
                      ) : needsReal ? (
                        <div className="callout success inline-callout clip-warning">
                          <IconCheck size={18} />
                          <div>Scene {sceneIndex + 1} uses real footage, as required for {product.category}.</div>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Real footage tray */}
          {product.realFootage.length > 0 ? (
            <section className="panel" aria-labelledby="real-footage-title">
              <div className="panel-head">
                <div>
                  <h2 id="real-footage-title">Your real footage</h2>
                  <p className="muted small">Add real clips to the timeline. They are marked as real footage automatically.</p>
                </div>
                <span className="chip">{product.realFootage.length}</span>
              </div>
              <div className="tray-list">
                {product.realFootage.map((asset) => (
                  <FootageTrayCard
                    key={asset.id}
                    projectId={project.id}
                    asset={asset}
                    alreadyAdded={items.some((item) => item.assetId === asset.id)}
                    timelineFull={timelineFull}
                    onAdd={() => addFootageToTimeline(asset)}
                  />
                ))}
              </div>
            </section>
          ) : sensitive ? (
            <div className="callout warning">
              <IconAlert size={20} />
              <div>
                <strong>No real footage uploaded yet.</strong> If any scene shows product use or effects, add your own footage in Product, then
                add it to the timeline here.
                <button type="button" className="btn btn-secondary btn-sm callout-action" onClick={() => goTo('product')}>
                  Add real footage in Product
                </button>
              </div>
            </div>
          ) : null}

          {/* Captions & product card */}
          <section className="panel" aria-labelledby="design-title">
            <div className="panel-head">
              <div>
                <h2 id="design-title">Captions & product card</h2>
                <p className="muted small">Captions come from each clip's linked scene. The product card always uses your main real photo, price and CTA.</p>
              </div>
            </div>

            <div className="design-grid">
              <div className="design-block">
                <div className="switch-row">
                  <div>
                    <strong>Show captions</strong>
                    <span className="muted small">Burn the spoken line onto each clip.</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={design.captionsEnabled}
                    aria-label="Show captions"
                    className={`switch ${design.captionsEnabled ? 'is-on' : ''}`}
                    onClick={() => patchDesign({ captionsEnabled: !design.captionsEnabled })}
                  >
                    <span />
                  </button>
                </div>

                <div className={`design-controls ${!design.captionsEnabled ? 'is-disabled' : ''}`}>
                  <div className="field">
                    <div className="label-row">
                      <label htmlFor="caption-size">Caption text size</label>
                      <span className="counter">{design.captionSize} px</span>
                    </div>
                    <input
                      id="caption-size"
                      type="range"
                      min={40}
                      max={72}
                      step={2}
                      value={design.captionSize}
                      disabled={!design.captionsEnabled}
                      onChange={(event) => patchDesign({ captionSize: Number(event.target.value) })}
                    />
                  </div>

                  <div className="field">
                    <span className="control-label">Caption text colour</span>
                    <div className="swatches" role="group" aria-label="Caption text colour">
                      {CAPTION_COLORS.map((colour) => {
                        const active = design.captionBg !== 'orange' && design.captionColor === colour.value;
                        return (
                          <button
                            key={colour.value}
                            type="button"
                            className={`swatch ${active ? 'is-active' : ''}`}
                            aria-label={`Caption colour ${colour.name}`}
                            aria-pressed={active}
                            disabled={!design.captionsEnabled || design.captionBg === 'orange'}
                            onClick={() => patchDesign({ captionColor: colour.value })}
                          >
                            <span style={{ background: colour.value }} />
                            {colour.name}
                          </button>
                        );
                      })}
                    </div>
                    {design.captionBg === 'orange' ? (
                      <p className="hint">Orange backgrounds use dark ink so captions stay readable.</p>
                    ) : null}
                  </div>

                  <div className="field">
                    <span className="control-label">Caption background</span>
                    <div className="seg seg-wrap" role="group" aria-label="Caption background">
                      {CAPTION_BACKGROUNDS.map((bg) => (
                        <button
                          key={bg.id}
                          type="button"
                          className={design.captionBg === bg.id ? 'is-active' : ''}
                          aria-pressed={design.captionBg === bg.id}
                          disabled={!design.captionsEnabled}
                          onClick={() => patchDesign({ captionBg: bg.id as CaptionBg })}
                        >
                          {bg.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field">
                    <span className="control-label">Caption position</span>
                    <div className="seg" role="group" aria-label="Caption position">
                      {CAPTION_POSITIONS.map((pos) => (
                        <button
                          key={pos.id}
                          type="button"
                          className={design.captionPos === pos.id ? 'is-active' : ''}
                          aria-pressed={design.captionPos === pos.id}
                          disabled={!design.captionsEnabled}
                          onClick={() => patchDesign({ captionPos: pos.id as CaptionPos })}
                        >
                          {pos.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="design-block">
                <div className="field">
                  <div className="label-row">
                    <label htmlFor="cta-text">Call-to-action button</label>
                    <span className="counter">{design.ctaText.length} / {LIMITS.ctaChars}</span>
                  </div>
                  <input
                    id="cta-text"
                    className="input"
                    type="text"
                    maxLength={LIMITS.ctaChars}
                    value={design.ctaText}
                    placeholder={DEFAULT_CTA}
                    onChange={(event) => patchDesign({ ctaText: event.target.value })}
                  />
                  <p className="hint">Shown on the orange button in every frame. Keep it short and clear.</p>
                </div>

                <div className="locked-note">
                  <IconLock size={18} />
                  <div>
                    <strong>AI-generated label is always on.</strong>
                    <span className="muted small">The small “AI-generated” label sits at the top-left of every frame. It cannot be turned off or edited.</span>
                  </div>
                </div>

                <div className="card-facts">
                  <div>
                    <span>Photo</span>
                    <strong>{mainPhoto ? 'Main real product photo' : 'Missing — add a photo in Product'}</strong>
                  </div>
                  <div>
                    <span>Price</span>
                    <strong>{product.price.trim() || 'Missing'}</strong>
                  </div>
                  <div>
                    <span>Offer</span>
                    <strong>{product.offer.trim() || 'None'}</strong>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Music */}
          <section className="panel" aria-labelledby="music-title">
            <div className="panel-head">
              <div>
                <h2 id="music-title">
                  Music <span className="optional">optional</span>
                </h2>
                <p className="muted small">Upload an MP3, M4A or WAV. It loops under your clips' speech and fades out at the end.</p>
              </div>
              {project.music ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={removeMusic}>
                  <IconTrash size={15} /> Remove music
                </button>
              ) : null}
            </div>

            <input
              ref={musicInputRef}
              className="visually-hidden"
              type="file"
              accept="audio/mpeg,audio/mp4,audio/wav,audio/x-wav,audio/aac,audio/ogg,audio/*,.mp3,.m4a,.wav,.aac,.ogg"
              onChange={(event) => void handleMusicFile(event)}
            />

            {project.music ? (
              <div className="music-card">
                <span className="music-icon">
                  <IconMusic size={22} />
                </span>
                <div className="music-info">
                  <strong title={project.music.name}>{project.music.name}</strong>
                  <span className="muted small">
                    {formatSeconds(project.music.duration)} · loops as needed · {formatBytes(project.music.size)}
                  </span>
                </div>
                <div className="music-volume">
                  <label htmlFor="music-volume">
                    <IconVolume size={16} /> Volume <strong>{Math.round(project.music.volume * 100)}%</strong>
                  </label>
                  <input
                    id="music-volume"
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(project.music.volume * 100)}
                    onChange={(event) => patchMusic({ volume: clamp(Number(event.target.value) / 100, 0, 1) })}
                  />
                </div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => musicInputRef.current?.click()} disabled={musicBusy}>
                  {musicBusy ? <span className="spinner" aria-hidden="true" /> : <IconMusic size={16} />} Replace
                </button>
              </div>
            ) : (
              <div className="upload-helper-row">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => musicInputRef.current?.click()}
                  disabled={musicBusy}
                >
                  {musicBusy ? <span className="spinner" aria-hidden="true" /> : <IconMusic size={18} />}
                  {musicBusy ? musicStatus || 'Checking audio…' : 'Add music file'}
                </button>
                <p className="muted small">No music? No problem. Flow clip dialogue stays at full volume.</p>
              </div>
            )}

            {musicError ? (
              <div className="callout danger inline-callout" role="alert">
                <IconAlert size={18} />
                <div>{musicError}</div>
              </div>
            ) : null}
            <p className="hint music-hint">
              <IconInfo size={14} /> Flow dialogue stays at full volume. Music volume {project.music ? `is set to ${Math.round(project.music.volume * 100)}%.` : 'defaults to 25%.'}
            </p>
          </section>

          <div className="callout info export-next-callout">
            <IconInfo size={19} />
            <div>
              <strong>Output: {OUTPUT_WIDTH} × {OUTPUT_HEIGHT} MP4 (H.264/AAC).</strong> Reorder, trim and caption here. When you are happy with the
              preview, move to the final check to confirm the claims and TikTok disclosures, then export.
              <button type="button" className="btn btn-primary btn-sm callout-action" onClick={() => goTo('check')}>
                Continue to final check
              </button>
            </div>
          </div>
        </div>
      </div>

      {previewOpen ? (
        <Modal
          title="Ad preview"
          subtitle="Plays your uploaded clips with the same overlays used in the export."
          onClose={() => setPreviewOpen(false)}
        >
          <AdPreview project={project} />
        </Modal>
      ) : null}
    </div>
  );
}
