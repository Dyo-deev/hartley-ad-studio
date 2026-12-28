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

export const mediaUrl = (projectId: string, path: string | null | undefined) => (path ? `/media/${projectId}/${path}` : '');
