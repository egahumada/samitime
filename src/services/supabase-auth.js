import { getSupabaseConfig } from '../config.js';

const SESSION_KEY = 'samitime.auth.session';
const REFRESH_BUFFER_SECONDS = 120;

export function translateAuthError(message = '') {
  const msg = String(message || '').toLowerCase();
  if (msg.includes('invalid login credentials')) {
    return 'Correo o contraseña incorrectos.';
  }
  if (msg.includes('email not confirmed')) {
    return 'Debes confirmar tu correo electrónico antes de iniciar sesión.';
  }
  if (msg.includes('user already registered')) {
    return 'Ya existe una cuenta registrada con ese correo.';
  }
  if (msg.includes('password should be at least')) {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'Demasiados intentos en poco tiempo. Espera unos minutos e inténtalo nuevamente.';
  }
  if (msg.includes('invalid refresh token') || msg.includes('refresh_token_not_found')) {
    return 'Tu sesión expiró. Vuelve a iniciar sesión.';
  }
  return message || 'No se pudo completar la operación de autenticación.';
}

function getStorage(type) {
  if (type === 'session' && typeof sessionStorage !== 'undefined') return sessionStorage;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function clearStoredSession() {
  if (typeof localStorage !== 'undefined') localStorage.removeItem(SESSION_KEY);
  if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(SESSION_KEY);
}

export function saveSession(session, { remember = true, supabaseUrl } = {}) {
  if (!session?.access_token) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt =
    session.expires_at ||
    nowSec + Number(session.expires_in || 3600);

  const normalized = {
    access_token: session.access_token,
    refresh_token: session.refresh_token || '',
    token_type: session.token_type || 'bearer',
    expires_in: Number(session.expires_in || 3600),
    expires_at: expiresAt,
    user: session.user || null,
    origin_url: supabaseUrl || getSupabaseConfig().supabaseUrl,
    remember: Boolean(remember),
  };

  clearStoredSession();
  const target = getStorage(remember ? 'local' : 'session');
  target?.setItem(SESSION_KEY, JSON.stringify(normalized));
  return normalized;
}

export function readStoredSession() {
  const candidates = [];
  if (typeof sessionStorage !== 'undefined') {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw) candidates.push({ raw, remember: false });
  }
  if (typeof localStorage !== 'undefined') {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) candidates.push({ raw, remember: true });
  }

  const currentUrl = getSupabaseConfig().supabaseUrl;
  for (const item of candidates) {
    try {
      const parsed = JSON.parse(item.raw);
      if (!parsed?.access_token || typeof parsed.access_token !== 'string') continue;
      if (currentUrl && parsed.origin_url && parsed.origin_url !== currentUrl) {
        clearStoredSession();
        return null;
      }
      return { ...parsed, remember: item.remember };
    } catch {
      clearStoredSession();
    }
  }
  return null;
}

async function authRequest(path, { method = 'POST', body = null, accessToken = null, config = null, fetchImpl = fetch } = {}) {
  const cfg = config || getSupabaseConfig();
  if (!cfg.configured) {
    throw new Error(cfg.validationError || 'Configura Supabase antes de continuar.');
  }

  const headers = {
    apikey: cfg.supabaseAnonKey,
    'Content-Type': 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetchImpl(`${cfg.supabaseUrl}/auth/v1${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }

  if (!res.ok) {
    const rawMsg = data.msg || data.error_description || data.error || data.message || `HTTP ${res.status}`;
    throw new Error(translateAuthError(rawMsg));
  }

  return data;
}

export async function signInWithPassword({ email, password, remember = true, config = null, fetchImpl = fetch }) {
  const cfg = config || getSupabaseConfig();
  const data = await authRequest('/token?grant_type=password', {
    method: 'POST',
    body: { email: String(email || '').trim(), password: String(password || '') },
    config: cfg,
    fetchImpl,
  });
  return saveSession(data, { remember, supabaseUrl: cfg.supabaseUrl });
}

export async function signUp({ email, password, fullName = '', config = null, fetchImpl = fetch }) {
  const cfg = config || getSupabaseConfig();
  const cleanName = String(fullName || '').trim();
  const data = await authRequest('/signup', {
    method: 'POST',
    body: {
      email: String(email || '').trim(),
      password: String(password || ''),
      data: {
        full_name: cleanName,
        display_name: cleanName ? cleanName.split(/\s+/)[0] : '',
      },
    },
    config: cfg,
    fetchImpl,
  });

  const session = data.access_token ? saveSession(data, { remember: true, supabaseUrl: cfg.supabaseUrl }) : null;
  return {
    session,
    user: data.user || session?.user || null,
    needsEmailConfirmation: !session,
  };
}

export async function sendPasswordRecovery({ email, redirectTo = '', config = null, fetchImpl = fetch }) {
  const cfg = config || getSupabaseConfig();
  const targetRedirect =
    redirectTo || (typeof window !== 'undefined' ? window.location.origin : undefined);

  const query = targetRedirect ? `?redirect_to=${encodeURIComponent(targetRedirect)}` : '';
  await authRequest(`/recover${query}`, {
    method: 'POST',
    body: { email: String(email || '').trim() },
    config: cfg,
    fetchImpl,
  });
  return true;
}

export async function updatePassword({ accessToken, newPassword, config = null, fetchImpl = fetch }) {
  const cfg = config || getSupabaseConfig();
  return authRequest('/user', {
    method: 'PUT',
    accessToken,
    body: { password: String(newPassword || '') },
    config: cfg,
    fetchImpl,
  });
}

export async function fetchAuthUser({ accessToken, config = null, fetchImpl = fetch }) {
  const cfg = config || getSupabaseConfig();
  return authRequest('/user', {
    method: 'GET',
    accessToken,
    config: cfg,
    fetchImpl,
  });
}

export async function refreshSession({ session, config = null, fetchImpl = fetch }) {
  const cfg = config || getSupabaseConfig();
  if (!session?.refresh_token) {
    clearStoredSession();
    return null;
  }

  try {
    const data = await authRequest('/token?grant_type=refresh_token', {
      method: 'POST',
      body: { refresh_token: session.refresh_token },
      config: cfg,
      fetchImpl,
    });
    return saveSession(data, {
      remember: session.remember !== false,
      supabaseUrl: cfg.supabaseUrl,
    });
  } catch {
    clearStoredSession();
    return null;
  }
}

export async function restoreValidSession({ config = null, fetchImpl = fetch } = {}) {
  const cfg = config || getSupabaseConfig();
  if (!cfg.configured) return null;

  const stored = readStoredSession();
  if (!stored) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (stored.expires_at && stored.expires_at - nowSec > REFRESH_BUFFER_SECONDS) {
    return stored;
  }

  return refreshSession({ session: stored, config: cfg, fetchImpl });
}

export async function signOut({ session = null, config = null, fetchImpl = fetch } = {}) {
  const active = session || readStoredSession();
  const cfg = config || getSupabaseConfig();
  try {
    if (active?.access_token && cfg.configured) {
      await authRequest('/logout', {
        method: 'POST',
        accessToken: active.access_token,
        config: cfg,
        fetchImpl,
      });
    }
  } catch {
    // Always clear local session even if remote revocation fails (e.g., offline or expired token)
  } finally {
    clearStoredSession();
  }
}

export async function consumeAuthCallbackFromUrl({ config = null, fetchImpl = fetch } = {}) {
  if (typeof window === 'undefined') return null;

  const hash = window.location.hash || '';
  if (!hash.includes('access_token=')) return null;

  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token') || '';
  const expiresIn = Number(params.get('expires_in') || 3600);
  const type = params.get('type') || '';

  // Remove sensitive tokens from URL immediately
  window.history.replaceState({}, document.title, window.location.pathname + window.location.search);

  if (!accessToken) return null;

  const cfg = config || getSupabaseConfig();
  let user = null;
  try {
    user = await fetchAuthUser({ accessToken, config: cfg, fetchImpl });
  } catch {
    user = null;
  }

  const saved = saveSession(
    {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: expiresIn,
      token_type: 'bearer',
      user,
    },
    { remember: true, supabaseUrl: cfg.supabaseUrl }
  );

  return { session: saved, type };
}
