const configuredApiUrl = (import.meta.env.VITE_API_URL ?? '').trim();
const apiBase = (configuredApiUrl || '/api/v1').replace(/\/+$/, '');

export const API_BASE = apiBase.endsWith('/api/v1')
  ? apiBase
  : apiBase.endsWith('/api')
    ? `${apiBase}/v1`
    : `${apiBase}/api/v1`;

async function requestJson<T>(path: string, method: 'GET' | 'POST' | 'PATCH', init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, init);
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : '';
    throw new Error(
      `Could not connect to the backend at ${API_BASE}.${detail} Verify the backend deployment and the dashboard's VITE_API_URL setting.`
    );
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error(
      `The backend returned a non-JSON response (HTTP ${res.status}) for ${method} ${path}. This usually means VITE_API_URL is missing or points to the dashboard instead of the backend. Set it to the backend URL ending in /api/v1, then redeploy the dashboard.`
    );
  }

  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    throw new Error(`The backend returned invalid JSON (HTTP ${res.status}) for ${method} ${path}.`);
  }

  if (!res.ok) {
    const body = payload && typeof payload === 'object' ? (payload as { error?: unknown; reasons?: unknown }) : {};
    const message = typeof body.error === 'string'
      ? body.error
      : Array.isArray(body.reasons)
        ? body.reasons.filter((reason): reason is string => typeof reason === 'string').join(' ')
        : '';
    throw new Error(message || `${method} ${path} failed with HTTP ${res.status}.`);
  }

  return payload as T;
}

export async function apiGet<T>(path: string): Promise<T> {
  const token = localStorage.getItem('bh_md_token');
  return requestJson<T>(path, 'GET', {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

export async function apiPost<T>(path: string, body?: unknown, method: 'POST' | 'PATCH' = 'POST'): Promise<T> {
  const token = localStorage.getItem('bh_md_token');
  return requestJson<T>(path, method, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export function formatINR(amount: number, compact = false): string {
  if (!Number.isFinite(amount)) return '₹0';
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (compact) {
    if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
    if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  }
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}
