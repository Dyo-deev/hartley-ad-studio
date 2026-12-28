import type { PresenterRecord, Project, StoredMedia } from './types';
import { friendlyStorageError } from './utils';

const DB_NAME = 'hartley-ad-studio';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_MEDIA = 'media';
const STORE_PRESENTER = 'presenter';

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this browser.'));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        const store = db.createObjectStore(STORE_MEDIA, { keyPath: 'key' });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PRESENTER)) {
        db.createObjectStore(STORE_PRESENTER, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('Could not open local storage.'));
    request.onblocked = () => reject(new Error('Local storage is blocked by another tab. Close other tabs and reload.'));
  });
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Local storage request failed.'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Local storage transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('Local storage transaction was aborted.'));
  });
}

function wrapError(error: unknown): Error {
  const message = friendlyStorageError(error);
  const err = new Error(message);
  (err as Error & { cause?: unknown }).cause = error;
  return err;
}

export async function getAllProjects(): Promise<Project[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const result = await requestToPromise(tx.objectStore(STORE_PROJECTS).getAll() as IDBRequest<Project[]>);
    return Array.isArray(result) ? result : [];
  } catch (error) {
    throw wrapError(error);
  }
}

export async function putProject(project: Project): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(project);
    await transactionDone(tx);
  } catch (error) {
    throw wrapError(error);
  }
}

export async function deleteProject(projectId: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction([STORE_PROJECTS, STORE_MEDIA], 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(projectId);
    const mediaStore = tx.objectStore(STORE_MEDIA);
    const index = mediaStore.index('projectId');
    const request = index.openKeyCursor(IDBKeyRange.only(projectId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor) {
        mediaStore.delete(cursor.primaryKey);
        cursor.continue();
      }
    };
    await transactionDone(tx);
  } catch (error) {
    throw wrapError(error);
  }
}

function mediaKey(projectId: string, assetId: string): string {
  return `${projectId}::${assetId}`;
}

export async function putMedia(
  projectId: string,
  assetId: string,
  blob: Blob,
  name: string,
  mime?: string,
): Promise<StoredMedia> {
  try {
    const db = await openDb();
    const record: StoredMedia = {
      key: mediaKey(projectId, assetId),
      projectId,
      assetId,
      blob,
      name,
      mime: mime || blob.type || 'application/octet-stream',
      size: blob.size,
    };
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    tx.objectStore(STORE_MEDIA).put(record);
    await transactionDone(tx);
    return record;
  } catch (error) {
    throw wrapError(error);
  }
}

export async function getMedia(projectId: string, assetId: string): Promise<StoredMedia | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_MEDIA, 'readonly');
    const result = await requestToPromise(
      tx.objectStore(STORE_MEDIA).get(mediaKey(projectId, assetId)) as IDBRequest<StoredMedia | undefined>,
    );
    return result ?? null;
  } catch (error) {
    throw wrapError(error);
  }
}

export async function getMediaBlob(projectId: string, assetId: string): Promise<Blob | null> {
  const record = await getMedia(projectId, assetId);
  return record?.blob ?? null;
}

export async function deleteMedia(projectId: string, assetId: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    tx.objectStore(STORE_MEDIA).delete(mediaKey(projectId, assetId));
    await transactionDone(tx);
  } catch (error) {
    throw wrapError(error);
  }
}

export async function getAllMediaForProject(projectId: string): Promise<StoredMedia[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_MEDIA, 'readonly');
    const index = tx.objectStore(STORE_MEDIA).index('projectId');
    const result = await requestToPromise(index.getAll(IDBKeyRange.only(projectId)) as IDBRequest<StoredMedia[]>);
    return Array.isArray(result) ? result : [];
  } catch (error) {
    throw wrapError(error);
  }
}

export async function getPresenter(): Promise<PresenterRecord | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PRESENTER, 'readonly');
    const result = await requestToPromise(
      tx.objectStore(STORE_PRESENTER).get('hartley') as IDBRequest<PresenterRecord | undefined>,
    );
    return result ?? null;
  } catch (error) {
    throw wrapError(error);
  }
}

export async function putPresenter(record: PresenterRecord): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_PRESENTER, 'readwrite');
    tx.objectStore(STORE_PRESENTER).put(record);
    await transactionDone(tx);
  } catch (error) {
    throw wrapError(error);
  }
}
