import { useEffect, useState } from 'react';
import { getMediaBlob } from './db';

const urlCache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

function cacheKey(projectId: string, assetId: string): string {
  return `${projectId}::${assetId}`;
}

/** Get (or create) an object URL for a stored asset. Cached for the life of the tab. */
export async function getAssetURL(projectId: string, assetId: string): Promise<string> {
  const key = cacheKey(projectId, assetId);
  const existing = urlCache.get(key);
  if (existing) return existing;
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const promise = (async () => {
    const blob = await getMediaBlob(projectId, assetId);
    if (!blob) throw new Error('This media file is missing from local storage.');
    const cached = urlCache.get(key);
    if (cached) return cached;
    const url = URL.createObjectURL(blob);
    urlCache.set(key, url);
    return url;
  })();
  pending.set(key, promise);
  try {
    return await promise;
  } finally {
    pending.delete(key);
  }
}

export function setAssetURLFromBlob(projectId: string, assetId: string, blob: Blob): string {
  const key = cacheKey(projectId, assetId);
  const old = urlCache.get(key);
  if (old) URL.revokeObjectURL(old);
  const url = URL.createObjectURL(blob);
  urlCache.set(key, url);
  return url;
}

export function revokeAssetURL(projectId: string, assetId: string): void {
  const key = cacheKey(projectId, assetId);
  const url = urlCache.get(key);
  if (url) {
    URL.revokeObjectURL(url);
    urlCache.delete(key);
  }
  pending.delete(key);
}

export function revokeProjectURLs(projectId: string): void {
  const prefix = `${projectId}::`;
  for (const [key, url] of Array.from(urlCache.entries())) {
    if (key.startsWith(prefix)) {
      URL.revokeObjectURL(url);
      urlCache.delete(key);
    }
  }
  for (const key of Array.from(pending.keys())) {
    if (key.startsWith(prefix)) pending.delete(key);
  }
}

/** Small hook used by thumbnails and the preview. Returns undefined while loading. */
export function useAssetUrl(projectId: string | undefined, assetId: string | null | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>(() =>
    projectId && assetId ? urlCache.get(cacheKey(projectId, assetId)) : undefined,
  );

  useEffect(() => {
    let cancelled = false;
    if (!projectId || !assetId) {
      setUrl(undefined);
      return;
    }
    const cached = urlCache.get(cacheKey(projectId, assetId));
    if (cached) {
      setUrl(cached);
      return;
    }
    setUrl(undefined);
    getAssetURL(projectId, assetId)
      .then((next) => {
        if (!cancelled) setUrl(next);
      })
      .catch(() => {
        if (!cancelled) setUrl(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, assetId]);

  return url;
}
