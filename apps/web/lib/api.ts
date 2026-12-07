/** Tiny fetch wrapper. All requests go to /api/* on the same origin (proxied to NestJS). */

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = json?.message;
    throw new ApiError(res.status, Array.isArray(msg) ? msg.join('; ') : msg ?? `Ошибка ${res.status}`);
  }
  return json as T;
}
