const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const TOKEN_STORAGE_KEY = 'krikbuzz_auth_token';

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

export async function apiFetch(path, options = {}) {
  const token = options.token ?? getStoredToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  const data = await response.json().catch(() => null);
  return {
    ok: response.ok,
    status: response.status,
    data,
    retryAfter: response.headers.get('retry-after'),
  };
}

export function getWsUrl(matchId = 'demo', afterSeq = null) {
  const envWs = (import.meta.env.VITE_WS_URL || '').trim().replace(/\/$/, '');
  let base;

  if (envWs) {
    base = envWs.endsWith('/ws') ? envWs : `${envWs}/ws`;
  } else if (API_BASE_URL) {
    base = API_BASE_URL.replace(/^http/i, 'ws') + '/ws';
  } else {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    base = `${protocol}//${window.location.host}/ws`;
  }

  const params = new URLSearchParams({ matchId });
  if (Number.isInteger(afterSeq) && afterSeq >= 0) {
    params.set('afterSeq', String(afterSeq));
  }
  return `${base}?${params.toString()}`;
}

export const fetchHealth = () => apiFetch('/api/health');

export const loginUser = (credentials) =>
  apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
    token: '',
  });

export const signupUser = (payload) =>
  apiFetch('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(payload),
    token: '',
  });

export const fetchCurrentUser = (token) => apiFetch('/api/auth/me', { token });

export const fetchMatchScoreboard = (matchId = 'demo') =>
  apiFetch(`/api/matches/${encodeURIComponent(matchId)}`);

export const fetchMatchBalls = (matchId = 'demo', { afterSeq = 0, limit = 100 } = {}) =>
  apiFetch(
    `/api/matches/${encodeURIComponent(matchId)}/balls?afterSeq=${afterSeq}&limit=${limit}`
  );

export const fetchMatchPredictions = (matchId = 'demo') =>
  apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`);

export const fetchMyPredictions = (matchId = 'demo') =>
  apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`);

export const submitPrediction = (matchId = 'demo', payload) =>
  apiFetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const fetchLeaderboard = (matchId = 'demo') =>
  apiFetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);

export const fetchChatMessages = (matchId = 'demo', limit = 50) =>
  apiFetch(`/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`);

export const sendChatMessage = (matchId = 'demo', text) =>
  apiFetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });

export const askMatch = (matchId = 'demo', question) =>
  apiFetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
    method: 'POST',
    body: JSON.stringify({ question }),
  });
