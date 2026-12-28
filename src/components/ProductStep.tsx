import { useRef, useState } from 'react';
import { useAssetUrl } from '../assetUrls';
import {
  LIMITS,
  MAX_FEATURES,
  MAX_PHOTOS,
  MAX_REAL_FOOTAGE,
  MIN_FEATURES,
} from '../constants';
import { deleteMedia } from '../db';
import { revokeAssetURL } from '../assetUrls';
import {
  analyzeImage,
  analyzeVideo,
  looksLikeImage,
  looksLikeVideo,
  MAX_PHOTO_BYTES,
  MAX_VIDEO_BYTES,
  storeAssetBlob,
} from '../media';
import { validateProduct } from '../script';
import { CATEGORIES, isSensitiveCategory, type AssetRef, type Product, type ProductIssue, type Project } from '../types';
import { countWords, formatBytes, formatSeconds, roundTo, uid } from '../utils';
import type { ToastKind } from './Toast';
import {
  IconAlert,
  IconCamera,
  IconCheck,
  IconFilm,
  IconImage,
  IconInfo,
  IconPlus,
  IconTrash,
  IconUpload,
  IconX,
} from './Icons';

interface ProductStepProps {
  project: Project;
  updateProject: (updater: (project: Project) => Project) => void;
  notify: (message: string, kind?: ToastKind) => void;
}

function PhotoCard({
  projectId,
  photo,
  index,
  onMakeMain,
  onRemove,
}: {
  projectId: string;
  photo: AssetRef;
  index: number;
  onMakeMain: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const url = useAssetUrl(projectId, photo.id);
  return (
    <div className={`photo-card ${index === 0 ? 'is-main' : ''}`}>
      {url ? <img src={url} alt={`Product photo ${index + 1}`} /> : <div className="photo-skeleton" aria-hidden="true" />}
      <span className={`photo-label ${index === 0 ? 'main' : ''}`}>{index === 0 ? 'Main photo' : `Photo ${index + 1}`}</span>
      <button
        type="button"
        className="photo-remove"
        aria-label={`Remove product photo ${index + 1}`}
        onClick={() => onRemove(photo.id)}
      >
        <IconX size={16} />
      </button>
      {index > 0 ? (
        <button type="button" className="photo-main-btn" onClick={() => onMakeMain(photo.id)}>
          Make main
        </button>
      ) : null}
    </div>
  );
}

function FootageCard({
  projectId,
  asset,
  onRemove,
  removing,
}: {
  projectId: string;
  asset: AssetRef;
  onRemove: (asset: AssetRef) => void;
  removing: boolean;
}) {
  const url = useAssetUrl(projectId, asset.posterId);
  return (
    <div className="footage-card">
      <div className="footage-thumb">
        {url ? <img src={url} alt="" /> : <IconFilm size={24} />}
        <span className="footage-duration">{formatSeconds(asset.duration || 0)}</span>
      </div>
      <div className="footage-info">
        <strong title={asset.name}>{asset.name}</strong>
        <span className="muted small">{formatBytes(asset.size)} · real footage</span>
      </div>
      <button
        type="button"
        className="btn btn-ghost btn-icon"
        onClick={() => onRemove(asset)}
        disabled={removing}
        aria-label={`Remove real footage ${asset.name}`}
      >
        <IconTrash size={17} />
      </button>
    </div>
  );
}

export function ProductStep({ project, updateProject, notify }: ProductStepProps) {
  const product = project.product;
  const issues = validateProduct(product);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [footageBusy, setFootageBusy] = useState(false);
  const [footageStatus, setFootageStatus] = useState('');
  const [footageError, setFootageError] = useState<string | null>(null);
  const [removingFootageId, setRemovingFootageId] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const footageInputRef = useRef<HTMLInputElement>(null);

  const patch = (changes: Partial<Product>) => {
    updateProject((current) => ({ ...current, product: { ...current.product, ...changes } }));
  };

  const touch = (key: string) => setTouched((current) => (current[key] ? current : { ...current, [key]: true }));

  const issuesFor = (field: ProductIssue['field']) => issues.filter((issue) => issue.field === field);
  const showFieldError = (key: string, field: ProductIssue['field']) => {
    if (!touched[key] && !touched[field]) return null;
    const list = issuesFor(field);
    if (list.length === 0) return null;
    return (
      <p className="field-error" role="alert">
        <IconAlert size={14} /> {list[0].message}
      </p>
    );
  };

  const setFeatures = (next: string[]) => patch({ features: next.slice(0, MAX_FEATURES) });

  async function handlePhotoFiles(fileList: FileList | null) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    setPhotoError(null);
    const remaining = MAX_PHOTOS - product.photos.length;
    if (remaining <= 0) {
      setPhotoError(`You already have ${MAX_PHOTOS} photos. Remove one before adding another.`);
      return;
    }
    const errors: string[] = [];
    const chosen = files.slice(0, remaining);
    if (files.length > remaining) errors.push(`Only ${remaining} more photo${remaining === 1 ? '' : 's'} can be added.`);
    setPhotoBusy(true);
    const added: AssetRef[] = [];
    for (const file of chosen) {
      if (!looksLikeImage(file)) {
        errors.push(`${file.name || 'That file'} is not an image. Use JPG, PNG or WebP.`);
        continue;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        errors.push(`${file.name || 'That image'} is ${formatBytes(file.size)}. Photos must be 15 MB or smaller.`);
        continue;
      }
      try {
        const meta = await analyzeImage(file);
        const assetId = uid('photo');
        const name = file.name || `product-photo-${product.photos.length + added.length + 1}.jpg`;
        const mime = file.type || 'image/jpeg';
        await storeAssetBlob(project.id, assetId, file, name, mime);
        added.push({ id: assetId, name, mime, size: file.size, width: meta.width, height: meta.height });
      } catch (error) {
        errors.push(error instanceof Error ? error.message : `${file.name || 'That image'} could not be opened.`);
      }
    }
    if (added.length > 0) {
      updateProject((current) => ({
        ...current,
        product: { ...current.product, photos: [...current.product.photos, ...added].slice(0, MAX_PHOTOS) },
      }));
      notify(
        `${added.length} product photo${added.length === 1 ? '' : 's'} added.${
          project.product.photos.length === 0 ? ' The first photo is your main photo.' : ''
        }`,
        'success',
      );
    }
    if (errors.length > 0) {
      setPhotoError(errors.join(' '));
      notify(errors[0], 'error');
    }
    setPhotoBusy(false);
  }

  function makeMainPhoto(photoId: string) {
    updateProject((current) => {
      const selected = current.product.photos.find((photo) => photo.id === photoId);
      if (!selected) return current;
      return {
        ...current,
        product: {
          ...current.product,
          photos: [selected, ...current.product.photos.filter((photo) => photo.id !== photoId)],
        },
      };
    });
    notify('Main photo updated. The product card and Flow prompts now use this photo.', 'success');
  }

  function removePhoto(photoId: string) {
    updateProject((current) => ({
      ...current,
      product: { ...current.product, photos: current.product.photos.filter((photo) => photo.id !== photoId) },
    }));
    revokeAssetURL(project.id, photoId);
    deleteMedia(project.id, photoId).catch(() => undefined);
  }

  async function handleFootageFiles(fileList: FileList | null) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    setFootageError(null);
    const remaining = MAX_REAL_FOOTAGE - product.realFootage.length;
    if (remaining <= 0) {
      setFootageError(`You already have ${MAX_REAL_FOOTAGE} real footage files. Remove one before adding another.`);
      return;
    }
    const errors: string[] = [];
    const chosen = files.slice(0, remaining);
    if (files.length > remaining) errors.push(`Only ${remaining} more real footage file${remaining === 1 ? '' : 's'} can be added.`);
    setFootageBusy(true);
    const added: AssetRef[] = [];
    for (let index = 0; index < chosen.length; index += 1) {
      const file = chosen[index];
      const label = file.name || `video ${index + 1}`;
      if (!looksLikeVideo(file)) {
        errors.push(`${label} is not a video. Use MP4, MOV or WebM.`);
        continue;
      }
      if (file.size > MAX_VIDEO_BYTES) {
        errors.push(`${label} is ${formatBytes(file.size)}. Keep each video under 250 MB.`);
        continue;
      }
      setFootageStatus(`Checking real footage ${index + 1} of ${chosen.length}…`);
      try {
        const meta = await analyzeVideo(file, label);
        const assetId = uid('footage');
        const mime = file.type || 'video/mp4';
        await storeAssetBlob(project.id, assetId, file, label, mime);
        let posterId: string | null = null;
        if (meta.posterBlob) {
          posterId = `${assetId}_poster`;
          await storeAssetBlob(project.id, posterId, meta.posterBlob, `${label} poster.jpg`, 'image/jpeg');
        }
        added.push({
          id: assetId,
          name: label,
          mime,
          size: file.size,
          width: meta.width,
          height: meta.height,
          duration: roundTo(meta.duration, 2),
          posterId,
        });
      } catch (error) {
        errors.push(error instanceof Error ? error.message : `${label} could not be opened.`);
      }
    }
    if (added.length > 0) {
      updateProject((current) => ({
        ...current,
        product: { ...current.product, realFootage: [...current.product.realFootage, ...added].slice(0, MAX_REAL_FOOTAGE) },
      }));
      notify(`${added.length} real footage file${added.length === 1 ? '' : 's'} added. Find it in Edit & export.`, 'success');
    }
    if (errors.length > 0) {
      setFootageError(errors.join(' '));
      notify(errors[0], 'error');
    }
    setFootageBusy(false);
    setFootageStatus('');
  }

  async function removeFootage(asset: AssetRef) {
    setRemovingFootageId(asset.id);
    const inTimeline = project.timeline.some((item) => item.assetId === asset.id);
    updateProject((current) => ({
      ...current,
      product: {
        ...current.product,
        realFootage: current.product.realFootage.filter((item) => item.id !== asset.id),
      },
    }));
    if (inTimeline) {
      notify('Removed from the footage list. It is still in your timeline.', 'info');
    } else {
      try {
        await deleteMedia(project.id, asset.id);
        if (asset.posterId) await deleteMedia(project.id, asset.posterId);
      } catch {
        // The file is no longer referenced by the project.
      }
      revokeAssetURL(project.id, asset.id);
      if (asset.posterId) revokeAssetURL(project.id, asset.posterId);
      notify('Real footage removed.', 'info');
    }
    setRemovingFootageId(null);
  }

  const sensitive = isSensitiveCategory(product.category);

  return (
    <div className="stack-lg">
      {/* Photos */}
      <section className="panel" aria-labelledby="photos-title">
        <div className="panel-head">
          <div>
            <h2 id="photos-title">Real product photos</h2>
            <p className="muted small">Add 1 to 5 clear photos. The first is the main photo used on the product card and as your Flow reference.</p>
          </div>
          <span className="chip">{product.photos.length} / {MAX_PHOTOS}</span>
        </div>

        <div className="photo-grid">
          {product.photos.map((photo, index) => (
            <PhotoCard
              key={photo.id}
              projectId={project.id}
              photo={photo}
              index={index}
              onMakeMain={makeMainPhoto}
              onRemove={removePhoto}
            />
          ))}
          {product.photos.length < MAX_PHOTOS ? (
            <button
              type="button"
              className="photo-add-tile"
              onClick={() => photoInputRef.current?.click()}
              disabled={photoBusy}
              aria-label="Add product photos"
            >
              {photoBusy ? <span className="spinner" aria-hidden="true" /> : <IconPlus size={24} />}
              <span>{photoBusy ? 'Checking photos…' : 'Add photo'}</span>
              <small>{MAX_PHOTOS - product.photos.length} slot{MAX_PHOTOS - product.photos.length === 1 ? '' : 's'} left</small>
            </button>
          ) : null}
        </div>

        <input
          ref={photoInputRef}
          id="product-photo-input"
          className="visually-hidden"
          type="file"
          accept="image/*"
          multiple
          onChange={(event) => {
            const files = event.currentTarget.files;
            void handlePhotoFiles(files);
            event.currentTarget.value = '';
          }}
        />

        <div className="upload-helper-row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => photoInputRef.current?.click()}
            disabled={photoBusy || product.photos.length >= MAX_PHOTOS}
          >
            <IconImage size={18} /> {product.photos.length === 0 ? 'Add product photos' : 'Add more photos'}
          </button>
          <p className="muted small">JPG, PNG or WebP · up to 15 MB each. Use your own photos of the real item.</p>
        </div>

        {photoError ? (
          <div className="callout danger inline-callout" role="alert">
            <IconAlert size={18} />
            <div>{photoError}</div>
          </div>
        ) : null}
        {showFieldError('photos', 'photos')}
      </section>

      {/* Details */}
      <section className="panel" aria-labelledby="details-title">
        <div className="panel-head">
          <div>
            <h2 id="details-title">Product details</h2>
            <p className="muted small">Hartley only says what you type here. Keep every fact true and simple.</p>
          </div>
        </div>

        <div className="form-grid cols-2">
          <div className="field">
            <div className="label-row">
              <label htmlFor="product-name">Product name</label>
              <span className={`counter ${countWords(product.name) > LIMITS.nameWords ? 'over' : ''}`}>
                {countWords(product.name)} / {LIMITS.nameWords} words
              </span>
            </div>
            <input
              id="product-name"
              className="input"
              type="text"
              value={product.name}
              maxLength={LIMITS.nameChars}
              placeholder="e.g. Terra Ribbed Stoneware Mug"
              autoComplete="off"
              onChange={(event) => patch({ name: event.target.value })}
              onBlur={() => touch('name')}
            />
            {showFieldError('name', 'name')}
          </div>

          <div className="field">
            <label htmlFor="product-category">Category</label>
            <select
              id="product-category"
              className="select"
              value={product.category}
              onChange={(event) => patch({ category: event.target.value as Product['category'] })}
              onBlur={() => touch('category')}
            >
              <option value="">Choose a category</option>
              {CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category}
                  {isSensitiveCategory(category) ? ' — use/effect scenes need real footage' : ''}
                </option>
              ))}
            </select>
            {showFieldError('category', 'category')}
          </div>

          <div className="field">
            <div className="label-row">
              <label htmlFor="product-price">Price</label>
              <span className="counter">Shown in script and product card</span>
            </div>
            <input
              id="product-price"
              className="input"
              type="text"
              value={product.price}
              maxLength={LIMITS.priceChars}
              placeholder="e.g. £18"
              autoComplete="off"
              onChange={(event) => patch({ price: event.target.value })}
              onBlur={() => touch('price')}
            />
            {showFieldError('price', 'price')}
          </div>

          <div className="field">
            <div className="label-row">
              <label htmlFor="product-offer">Offer <span className="optional">optional</span></label>
              <span className={`counter ${countWords(product.offer) > LIMITS.offerWords ? 'over' : ''}`}>
                {countWords(product.offer)} / {LIMITS.offerWords} words
              </span>
            </div>
            <input
              id="product-offer"
              className="input"
              type="text"
              value={product.offer}
              maxLength={LIMITS.offerChars}
              placeholder="e.g. 2 for £30"
              autoComplete="off"
              onChange={(event) => patch({ offer: event.target.value })}
              onBlur={() => touch('offer')}
            />
            {showFieldError('offer', 'offer')}
          </div>
        </div>

        {sensitive ? (
          <div className="callout warning inner-callout">
            <IconAlert size={19} />
            <div>
              <strong>Extra rules for {product.category}.</strong> AI scenes may not show product use or effects. Any scene showing use or an
              effect must use your real footage. You can mark those scenes in the Script step.
            </div>
          </div>
        ) : null}
      </section>

      {/* Features */}
      <section className="panel" aria-labelledby="features-title">
        <div className="panel-head">
          <div>
            <h2 id="features-title">Factual features</h2>
            <p className="muted small">
              Add {MIN_FEATURES} to {MAX_FEATURES} facts. Up to {LIMITS.featureWords} words each so every scene stays within 18 spoken words.
            </p>
          </div>
          <span className="chip">{product.features.filter((feature) => feature.trim()).length} / {MAX_FEATURES}</span>
        </div>

        <div className="features-list">
          {product.features.map((feature, index) => {
            const words = countWords(feature);
            const rowKey = `feature-${index}`;
            return (
              <div className="feature-row" key={index}>
                <span className="feature-num" aria-hidden="true">{index + 1}</span>
                <div className="feature-field">
                  <div className="label-row">
                    <label htmlFor={`feature-${index}`} className="sr-only">
                      Feature {index + 1}
                    </label>
                    <span className={`counter ${words > LIMITS.featureWords ? 'over' : ''}`}>
                      {words} / {LIMITS.featureWords} words
                    </span>
                  </div>
                  <input
                    id={`feature-${index}`}
                    className="input"
                    type="text"
                    value={feature}
                    maxLength={LIMITS.featureChars}
                    placeholder={
                      index === 0
                        ? 'e.g. 350 ml stoneware mug'
                        : index === 1
                          ? 'e.g. Microwave and dishwasher safe'
                          : index === 2
                            ? 'e.g. Ribbed glaze with warm terracotta finish'
                            : 'Add another true fact'
                    }
                    autoComplete="off"
                    onChange={(event) => {
                      const next = [...product.features];
                      next[index] = event.target.value;
                      setFeatures(next);
                    }}
                    onBlur={() => touch(rowKey)}
                  />
                  {(touched[rowKey] || touched.features) && featureErrorText(issues, index) ? (
                    <p className="field-error" role="alert">
                      <IconAlert size={14} /> {featureErrorText(issues, index)}
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon feature-remove"
                  onClick={() => setFeatures(product.features.filter((_, i) => i !== index))}
                  disabled={product.features.length <= MIN_FEATURES}
                  aria-label={`Remove feature ${index + 1}`}
                  title={product.features.length <= MIN_FEATURES ? `Keep at least ${MIN_FEATURES} features` : 'Remove feature'}
                >
                  <IconTrash size={17} />
                </button>
              </div>
            );
          })}
        </div>

        {product.features.length < MAX_FEATURES ? (
          <button type="button" className="btn btn-secondary add-feature-btn" onClick={() => setFeatures([...product.features, ''])}>
            <IconPlus size={17} /> Add feature ({product.features.length} of {MAX_FEATURES})
          </button>
        ) : null}

        {touched.features || touched.feature_0 ? showFieldError('features', 'features') : null}
      </section>

      {/* Claims to avoid */}
      <section className="panel" aria-labelledby="avoid-title">
        <div className="panel-head">
          <div>
            <h2 id="avoid-title">Claims to avoid</h2>
            <p className="muted small">
              List words or phrases you must not say. We check your script for them and add them to every Flow prompt.
            </p>
          </div>
        </div>
        <div className="field">
          <div className="label-row">
            <label htmlFor="product-avoid">Words or claims to avoid <span className="optional">optional, but recommended</span></label>
            <span className="counter">{product.avoidClaims.length} / {LIMITS.avoidChars}</span>
          </div>
          <textarea
            id="product-avoid"
            className="textarea"
            rows={3}
            value={product.avoidClaims}
            maxLength={LIMITS.avoidChars}
            placeholder="e.g. handmade, leak-proof, keeps drinks hot for hours, cures acne"
            onChange={(event) => patch({ avoidClaims: event.target.value })}
            onBlur={() => touch('avoidClaims')}
          />
          <p className="hint">Separate phrases with commas or line breaks. If a phrase appears in your script, prompts and export are blocked until you fix it.</p>
          {showFieldError('avoidClaims', 'avoidClaims')}
        </div>
      </section>

      {/* Optional real footage */}
      <section className="panel" aria-labelledby="footage-title">
        <div className="panel-head">
          <div>
            <h2 id="footage-title">
              Optional real footage <span className="optional">for use or effect scenes</span>
            </h2>
            <p className="muted small">
              Add real clips of the product in use or showing its effect. Beauty, Personal Care and Health scenes marked for use or effects
              can only use real footage here.
            </p>
          </div>
          <span className="chip">{product.realFootage.length} / {MAX_REAL_FOOTAGE}</span>
        </div>

        {product.realFootage.length > 0 ? (
          <div className="footage-list">
            {product.realFootage.map((asset) => (
              <FootageCard
                key={asset.id}
                projectId={project.id}
                asset={asset}
                onRemove={(item) => void removeFootage(item)}
                removing={removingFootageId === asset.id}
              />
            ))}
          </div>
        ) : null}

        <input
          ref={footageInputRef}
          className="visually-hidden"
          type="file"
          accept="video/mp4,video/quicktime,video/webm,video/*"
          multiple
          onChange={(event) => {
            const files = event.currentTarget.files;
            void handleFootageFiles(files);
            event.currentTarget.value = '';
          }}
        />

        <div className="upload-helper-row">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => footageInputRef.current?.click()}
            disabled={footageBusy || product.realFootage.length >= MAX_REAL_FOOTAGE}
          >
            {footageBusy ? <span className="spinner" aria-hidden="true" /> : <IconCamera size={18} />}
            {footageBusy ? 'Checking footage…' : 'Add real footage'}
          </button>
          <p className="muted small">
            {footageStatus || 'MP4, MOV or WebM · up to 250 MB each · 5 files max. You can also add it in Edit & export.'}
          </p>
        </div>
        {footageError ? (
          <div className="callout danger inline-callout" role="alert">
            <IconAlert size={18} />
            <div>{footageError}</div>
          </div>
        ) : null}
      </section>

      {/* Readiness */}
      {issues.length === 0 ? (
        <div className="callout success">
          <IconCheck size={20} />
          <div>
            <strong>Product details look ready.</strong> Next, check Hartley's saved reference image.
          </div>
        </div>
      ) : (
        <div className="callout warning" aria-live="polite">
          <IconInfo size={20} />
          <div>
            <strong>Still needed before prompts and export</strong>
            <ul className="issue-list-compact">
              {issues.map((issue, index) => (
                <li key={`${issue.field}-${index}`}>{issue.message}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

function featureErrorText(issues: ProductIssue[], index: number): string | null {
  return issues.find((issue) => issue.field === 'features' && issue.message.startsWith(`Feature ${index + 1}:`))?.message ?? null;
}
