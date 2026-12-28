import type { ExportInfo, Project } from './types';

export function uid(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {
    // Fall through to the random-bytes fallback.
  }
  let random = '';
  try {
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    random = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    random = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
  return `${prefix}_${random}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Spoken words are counted as whitespace-separated tokens. */
export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function formatMMSS(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatSeconds(seconds: number, decimals = 1): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0.0s';
  return `${seconds.toFixed(decimals)}s`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes > 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Not saved yet';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin} min ago`;
  if (diffMin < 24 * 60 && now.toDateString() === date.toDateString()) {
    return `Today, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (yesterday.toDateString() === date.toDateString()) {
    return `Yesterday, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  }
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

export function sortProjects(projects: Project[]): Project[] {
  return [...projects].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export function projectTitle(project: Pick<Project, 'product'> | null | undefined): string {
  const name = project?.product.name?.trim();
  return name || 'Untitled ad';
}

/** Everything that changes the exported video. Prompts and saved metadata do not affect it. */
export function computeExportSignature(project: Project): string {
  const payload = {
    product: {
      name: project.product.name.trim(),
      category: project.product.category,
      price: project.product.price.trim(),
      offer: project.product.offer.trim(),
      photoId: project.product.photos[0]?.id ?? null,
    },
    scenes: project.scenes.map((s) => ({ id: s.id, text: s.text.trim(), visualMode: s.visualMode })),
    timeline: project.timeline.map((t) => ({
      id: t.id,
      assetId: t.assetId,
      sceneId: t.sceneId,
      source: t.source,
      duration: roundTo(t.duration, 2),
      trimStart: roundTo(t.trimStart, 2),
      trimEnd: roundTo(t.trimEnd, 2),
    })),
    music: project.music
      ? { assetId: project.music.assetId, volume: roundTo(project.music.volume, 2) }
      : null,
    design: project.design,
  };
  return JSON.stringify(payload);
}

export function getCurrentExportInfo(project: Project | null | undefined): ExportInfo | null {
  if (!project?.exported) return null;
  return project.exported.signature === computeExportSignature(project) ? project.exported : null;
}

export function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { name?: string; code?: number; message?: string };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014 ||
    /quota/i.test(e.message || '')
  );
}

export function friendlyStorageError(error: unknown): string {
  if (isQuotaError(error)) {
    return 'This device is out of local storage space. Delete an old project or use shorter clips, then try again.';
  }
  if (error && typeof error === 'object') {
    const e = error as { name?: string; message?: string };
    if (e.name === 'InvalidStateError' || /indexeddb|database/i.test(e.message || '')) {
      return 'Local storage is blocked or unavailable. Turn off private browsing for this site, then reload.';
    }
  }
  return 'Your project could not be saved on this device. Check your browser storage, then try again.';
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 42) || 'hartley-ad'
  );
}

/** Resolve a file in /public against the deployed base URL (works at a GitHub Pages subpath). */
export function publicUrl(path: string): string {
  const base = document.baseURI.endsWith('/') ? document.baseURI : `${document.baseURI}/`;
  return new URL(path.replace(/^\/+/, ''), base).href;
}
