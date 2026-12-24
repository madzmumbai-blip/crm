// Auth token is kept strictly in JS memory (never stored in localStorage/sessionStorage).
let memoryToken: string | null = null;

declare const __IS_VERCEL_BUILD__: boolean;

const isVercelBuild =
  typeof __IS_VERCEL_BUILD__ !== 'undefined' && __IS_VERCEL_BUILD__;

// Use VITE_API_URL only in Vercel builds. In AI Studio preview (dev/shared)
// and local development, always call relative /api paths on the same server.
const rawApiBaseUrl = isVercelBuild
  ? (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '')
  : '';

export const API_BASE_URL =
  rawApiBaseUrl &&
  typeof window !== 'undefined' &&
  rawApiBaseUrl === window.location.origin
    ? ''
    : rawApiBaseUrl;

export function resolveApiUrl(path: string): string {
  if (!API_BASE_URL || /^https?:\/\//i.test(path)) {
    return path;
  }
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  needsActivation?: boolean;

  constructor(message: string, status: number, needsActivation?: boolean) {
    super(message);
    this.status = status;
    this.needsActivation = needsActivation;
  }
}

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  onUnauthorized = handler;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const response = await fetch(resolveApiUrl(path), {
    ...options,
    headers,
  });

  let data: unknown = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const errBody = (data && typeof data === 'object' ? data : {}) as {
      error?: string;
      needsActivation?: boolean;
    };
    const msg = errBody.error || `Request failed (${response.status})`;
    if (response.status === 401 && path !== '/api/auth/login' && onUnauthorized) {
      onUnauthorized();
    }
    throw new ApiError(msg, response.status, errBody.needsActivation);
  }

  return data as T;
}

export async function downloadAuthenticatedFile(
  path: string,
  fallbackFilename: string
): Promise<void> {
  const headers = new Headers();
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const response = await fetch(resolveApiUrl(path), { method: 'GET', headers });

  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    let message = `Export failed (${response.status})`;
    if (contentType.includes('application/json')) {
      const errBody = (await response.json().catch(() => null)) as { error?: string } | null;
      if (errBody?.error) message = errBody.error;
    }
    if (response.status === 401 && onUnauthorized) {
      onUnauthorized();
    }
    throw new ApiError(message, response.status);
  }

  const disposition = response.headers.get('content-disposition') || '';
  const filenameMatch = disposition.match(/filename="?([^";]+)"?/i);
  const filename = filenameMatch?.[1]?.trim() || fallbackFilename;

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

