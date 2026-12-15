const STORAGE_KEY = 'samitime.supabase.config';

/**
 * Valores predeterminados para despliegue estático.
 * Completa `supabaseUrl` y `supabaseAnonKey` con los datos públicos de tu proyecto
 * o configúralos directamente desde la pantalla de acceso / ajustes de SamiTime.
 * Nunca coloques aquí una clave `service_role`.
 */
export const DEFAULT_CONFIG = {
  supabaseUrl: 'https://dlvcyjrkhzvfgwntxmky.supabase.co',
  supabaseAnonKey: 'sb_publishable_WWzrvwVHvqCYN5AWHM2bvw_ycuzHAdr',
};

function decodeJwtPayload(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function validateSupabaseConfig({ supabaseUrl, supabaseAnonKey }) {
  const cleanUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
  const cleanKey = String(supabaseAnonKey || '').trim();

  if (!cleanUrl || !cleanKey) {
    return { valid: false, reason: 'Falta completar la URL del proyecto y la clave pública anon.' };
  }

  let parsed;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    return { valid: false, reason: 'La URL de Supabase no tiene un formato válido.' };
  }

  const isLocal = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
    return { valid: false, reason: 'La URL de Supabase debe usar HTTPS.' };
  }

  if (cleanKey.startsWith('sb_secret_')) {
    return {
      valid: false,
      reason: 'Por seguridad, nunca uses una clave secreta (sb_secret_) en el navegador. Usa únicamente la clave pública publishable / anon.',
    };
  }

  const jwt = decodeJwtPayload(cleanKey);
  if (jwt && jwt.role === 'service_role') {
    return {
      valid: false,
      reason: 'Por seguridad, nunca uses una clave service_role en el navegador. Usa únicamente la clave pública anon / publishable.',
    };
  }

  return { valid: true, supabaseUrl: cleanUrl, supabaseAnonKey: cleanKey };
}

export function getSupabaseConfig() {
  const runtimeOverride =
    typeof window !== 'undefined' && window.__SAMITIME_CONFIG__
      ? window.__SAMITIME_CONFIG__
      : null;

  let stored = null;
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) stored = JSON.parse(raw);
    } catch {
      stored = null;
    }
  }

  const merged = {
    supabaseUrl:
      runtimeOverride?.supabaseUrl || stored?.supabaseUrl || DEFAULT_CONFIG.supabaseUrl || '',
    supabaseAnonKey:
      runtimeOverride?.supabaseAnonKey ||
      stored?.supabaseAnonKey ||
      DEFAULT_CONFIG.supabaseAnonKey ||
      '',
  };

  const validation = validateSupabaseConfig(merged);
  return {
    supabaseUrl: validation.valid ? validation.supabaseUrl : merged.supabaseUrl.trim().replace(/\/+$/, ''),
    supabaseAnonKey: validation.valid ? validation.supabaseAnonKey : merged.supabaseAnonKey.trim(),
    configured: validation.valid,
    validationError: validation.valid ? '' : validation.reason,
  };
}

export function saveSupabaseConfig({ supabaseUrl, supabaseAnonKey }) {
  const validation = validateSupabaseConfig({ supabaseUrl, supabaseAnonKey });
  if (!validation.valid) {
    throw new Error(validation.reason);
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        supabaseUrl: validation.supabaseUrl,
        supabaseAnonKey: validation.supabaseAnonKey,
      })
    );
  }
  return getSupabaseConfig();
}

export function clearSupabaseConfig() {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(STORAGE_KEY);
  }
}
