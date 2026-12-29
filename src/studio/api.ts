export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

async function request<T>(method: string, path: string, body?: unknown, contentType?: string): Promise<T> {
  const headers: Record<string, string> = {};
  let payload: BodyInit | undefined;
  if (body instanceof Blob) { payload = body; headers['content-type'] = contentType || body.type || 'application/octet-stream'; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  let res: Response;
  try { res = await fetch(path, { method, headers, body: payload }); }
  catch { throw new ApiError('Cannot reach the studio engine.', 0); }
  const text = await res.text();
  let json: unknown = {};
  try { json = text ? JSON.parse(text) : {}; } catch { if (res.ok) throw new ApiError('The engine returned something that is not JSON.', res.status); }
  if (!res.ok) throw new ApiError((json as { error?: string }).error || `${res.status} ${res.statusText}`, res.status);
  return json as T;
}

export const api = {
  get: <T,>(path: string) => request<T>('GET', path),
  post: <T = unknown,>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T = unknown,>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T = unknown,>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: <T = unknown,>(path: string) => request<T>('DELETE', path),
  upload: <T = unknown,>(path: string, file: Blob) => request<T>('POST', path, file, file.type),
};

/** Upload a file to the media library and report how much has been sent (0 to 1). */
export function uploadAsset<T>(kind: string, file: File, onSent?: (share: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/assets?kind=${kind}&name=${encodeURIComponent(file.name.slice(0, 120))}`);
    x.setRequestHeader('content-type', file.type || 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onSent?.(e.loaded / e.total); };
    x.onerror = () => reject(new ApiError('The upload was interrupted. Try again.', 0));
    x.onload = () => {
      let body: { error?: string } = {};
      try { body = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status >= 200 && x.status < 300) resolve(body as T);
      else reject(new ApiError(body.error || `Upload failed (${x.status}).`, x.status));
    };
    x.send(file);
  });
}

export const mediaUrl = (projectId: string, path: string | null | undefined) => (path ? `/media/${projectId}/${path}` : '');
export const assetUrl = (id: string, file: string | null | undefined) => (file ? `/assets-media/${id}/${file}` : '');
export const downloadUrl = (url: string, name: string) => `${url}?download=${encodeURIComponent(name.replace(/[^\w. -]/g, '').trim() || 'file')}`;
