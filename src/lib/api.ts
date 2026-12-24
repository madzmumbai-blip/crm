export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

// Keep session token strictly in memory (never in localStorage or sessionStorage).
let memoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function buildHeaders(init?: HeadersInit, hasJsonBody = false): Headers {
  const headers = new Headers(init);
  if (hasJsonBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  return headers;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const hasJsonBody = typeof options.body === 'string';
  const headers = buildHeaders(options.headers, hasJsonBody);

  const response = await fetch(path, {
    ...options,
    headers,
    cache: 'no-store',
  });

  if (response.status === 401 && path !== '/api/auth/login' && unauthorizedHandler) {
    unauthorizedHandler();
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (!response.ok) {
      throw new ApiError(`Request failed (${response.status})`, response.status);
    }
    throw new ApiError('Server returned a non-JSON response. Make sure Netlify Functions are running for /api/*.', response.status);
  }

  const data = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    const message =
      typeof data.error === 'string' && data.error
        ? data.error
        : `Request failed (${response.status})`;
    throw new ApiError(message, response.status);
  }

  return data as T;
}

export async function downloadAuthenticatedFile(
  path: string,
  fallbackFilename: string
): Promise<void> {
  const headers = buildHeaders(undefined, false);
  const response = await fetch(path, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });

  if (response.status === 401 && unauthorizedHandler) {
    unauthorizedHandler();
  }

  if (!response.ok) {
    const ct = response.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const errData = (await response.json()) as { error?: string };
      throw new ApiError(errData.error || `Export failed (${response.status})`, response.status);
    }
    throw new ApiError(`Export failed (${response.status})`, response.status);
  }

  const contentDisposition = response.headers.get('content-disposition') || '';
  const match = contentDisposition.match(/filename="?([^";]+)"?/i);
  const filename = (match?.[1] || fallbackFilename).replace(/[^a-zA-Z0-9._-]/g, '_');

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
