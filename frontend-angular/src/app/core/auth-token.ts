const AUTH_TOKEN_KEY = 'auth_token';

export interface StoredAuthIdentity {
  username: string;
  role: string;
  exp: number;
}

export function getStoredAuthToken(): string {
  const localToken = localStorage.getItem(AUTH_TOKEN_KEY) || '';
  if (localToken) return localToken;

  const legacySessionToken = sessionStorage.getItem(AUTH_TOKEN_KEY) || '';
  if (legacySessionToken) {
    localStorage.setItem(AUTH_TOKEN_KEY, legacySessionToken);
    sessionStorage.removeItem(AUTH_TOKEN_KEY);
  }
  return legacySessionToken;
}

export function setStoredAuthToken(token: string): void {
  const value = String(token || '').trim();
  if (!value) return;
  localStorage.setItem(AUTH_TOKEN_KEY, value);
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
}

export function clearStoredAuthToken(): void {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
}

export function hasStoredAuthToken(): boolean {
  return !!getStoredAuthToken();
}

export function readStoredAuthIdentity(): StoredAuthIdentity | null {
  const token = getStoredAuthToken();
  if (!token) return null;

  try {
    const payload = token.split('.')[0] || '';
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const json = atob(padded);
    const data = JSON.parse(json) as { sub?: unknown; role?: unknown; exp?: unknown };
    const username = String(data.sub || '').trim();
    const role = String(data.role || '').trim();
    const exp = Number(data.exp || 0);
    if (!username || !role || !Number.isFinite(exp) || exp <= 0) {
      return null;
    }
    return { username, role, exp };
  } catch {
    return null;
  }
}
