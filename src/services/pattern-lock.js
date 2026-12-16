const STORAGE_PREFIX = 'samitime.pattern_lock.';
const SESSION_STATE_PREFIX = 'samitime.pattern_session.';
const MIN_PATTERN_NODES = 4;
const MAX_FAILED_ATTEMPTS = 5;
const COOLDOWN_MS = 30 * 1000;

function readStorage(userId) {
  if (!userId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.hash !== 'string' || typeof parsed.salt !== 'string') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStorage(userId, record) {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(record));
  } catch {
    // Ignore storage quota error
  }
}

function readSessionLockState(userId) {
  if (!userId || typeof sessionStorage === 'undefined') return null;
  try {
    return sessionStorage.getItem(`${SESSION_STATE_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

function writeSessionLockState(userId, value) {
  if (!userId || typeof sessionStorage === 'undefined') return;
  try {
    if (value == null) {
      sessionStorage.removeItem(`${SESSION_STATE_PREFIX}${userId}`);
    } else {
      sessionStorage.setItem(`${SESSION_STATE_PREFIX}${userId}`, value);
    }
  } catch {
    // Ignore sessionStorage error
  }
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomSaltHex(byteLength = 16) {
  const buf = new Uint8Array(byteLength);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(buf);
}

// Pure-JS SHA-256 fallback only when WebCrypto SubtleCrypto is unavailable (e.g. plain HTTP LAN)
function sha256FallbackHex(input) {
  const utf8 = new TextEncoder().encode(input);
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const hash = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const msg = new Uint8Array(paddedLen);
  msg.set(utf8);
  msg[utf8.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + k[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }
  return hash.map((v) => v.toString(16).padStart(8, '0')).join('');
}

export function validatePatternPoints(points) {
  if (!Array.isArray(points)) {
    return { valid: false, reason: 'Dibuja un patrón conectando puntos.' };
  }
  const clean = [];
  const seen = new Set();
  for (const raw of points) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > 8) {
      return { valid: false, reason: 'El patrón contiene nodos inválidos.' };
    }
    if (!seen.has(n)) {
      seen.add(n);
      clean.push(n);
    }
  }
  if (clean.length < MIN_PATTERN_NODES) {
    return {
      valid: false,
      reason: `Conecta al menos ${MIN_PATTERN_NODES} puntos en la cuadrícula.`,
    };
  }
  return { valid: true, points: clean };
}

export async function hashPattern(userId, saltHex, points) {
  const validation = validatePatternPoints(points);
  if (!validation.valid) {
    throw new Error(validation.reason);
  }
  const payload = `samitime:pattern:v1:${userId}:${saltHex}:${validation.points.join('-')}`;
  if (globalThis.crypto?.subtle?.digest) {
    const encoded = new TextEncoder().encode(payload);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return bytesToHex(new Uint8Array(digest));
  }
  return sha256FallbackHex(payload);
}

export function getPatternLockStatus(userId) {
  const record = readStorage(userId);
  if (!record) {
    return {
      configured: false,
      userId: userId || null,
      autoLockOnStart: false,
      inactivityMinutes: 0,
      failedAttempts: 0,
      lockedUntilMs: 0,
    };
  }
  return {
    configured: true,
    userId,
    autoLockOnStart: Boolean(record.autoLockOnStart),
    inactivityMinutes: Number.isFinite(Number(record.inactivityMinutes)) ? Number(record.inactivityMinutes) : 5,
    failedAttempts: Number(record.failedAttempts || 0),
    lockedUntilMs: Number(record.lockedUntilMs || 0),
  };
}

export async function savePatternLock({ userId, points, autoLockOnStart = true, inactivityMinutes = 5 }) {
  if (!userId) throw new Error('Usuario requerido para configurar el patrón.');
  const check = validatePatternPoints(points);
  if (!check.valid) throw new Error(check.reason);

  const salt = randomSaltHex(16);
  const hash = await hashPattern(userId, salt, check.points);
  const safeMinutes = Math.max(0, Math.min(60, Number(inactivityMinutes ?? 5) || 0));
  const record = {
    v: 1,
    salt,
    hash,
    autoLockOnStart: Boolean(autoLockOnStart),
    inactivityMinutes: safeMinutes,
    failedAttempts: 0,
    lockedUntilMs: 0,
    updatedAt: new Date().toISOString(),
  };
  writeStorage(userId, record);
  writeSessionLockState(userId, 'unlocked');
  return getPatternLockStatus(userId);
}

export function setPatternAutoLock({ userId, autoLockOnStart }) {
  const record = readStorage(userId);
  if (!record) return getPatternLockStatus(userId);
  writeStorage(userId, {
    ...record,
    autoLockOnStart: Boolean(autoLockOnStart),
    updatedAt: new Date().toISOString(),
  });
  return getPatternLockStatus(userId);
}

export function setPatternInactivityMinutes({ userId, inactivityMinutes }) {
  const record = readStorage(userId);
  if (!record) return getPatternLockStatus(userId);
  const safeMinutes = Math.max(0, Math.min(60, Number(inactivityMinutes || 0)));
  writeStorage(userId, {
    ...record,
    inactivityMinutes: safeMinutes,
    updatedAt: new Date().toISOString(),
  });
  return getPatternLockStatus(userId);
}

export function markAppLocked(userId) {
  if (!userId) return;
  writeSessionLockState(userId, 'locked');
}

export function markAppUnlocked(userId) {
  if (!userId) return;
  writeSessionLockState(userId, 'unlocked');
}

export function shouldLockOnBootstrap(userId) {
  const status = getPatternLockStatus(userId);
  if (!status.configured) return false;
  const sessionFlag = readSessionLockState(userId);
  if (sessionFlag === 'locked') return true;
  if (sessionFlag === 'unlocked') return false;
  return Boolean(status.autoLockOnStart);
}

export async function verifyPatternLock({ userId, points, nowMs = Date.now() }) {
  const record = readStorage(userId);
  if (!record) {
    return {
      ok: true,
      remainingAttempts: MAX_FAILED_ATTEMPTS,
      cooldownSeconds: 0,
      reason: 'Sin patrón configurado.',
    };
  }

  if (Number(record.lockedUntilMs || 0) > nowMs) {
    const cooldownSeconds = Math.max(1, Math.ceil((record.lockedUntilMs - nowMs) / 1000));
    return {
      ok: false,
      remainingAttempts: 0,
      cooldownSeconds,
      reason: `Demasiados intentos incorrectos. Espera ${cooldownSeconds} segundos o inicia sesión con tu correo.`,
    };
  }

  const check = validatePatternPoints(points);
  if (!check.valid) {
    return {
      ok: false,
      remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - Number(record.failedAttempts || 0)),
      cooldownSeconds: 0,
      reason: check.reason,
    };
  }

  const candidateHash = await hashPattern(userId, record.salt, check.points);
  if (candidateHash === record.hash) {
    writeStorage(userId, {
      ...record,
      failedAttempts: 0,
      lockedUntilMs: 0,
    });
    markAppUnlocked(userId);
    return {
      ok: true,
      remainingAttempts: MAX_FAILED_ATTEMPTS,
      cooldownSeconds: 0,
      reason: 'Patrón verificado.',
    };
  }

  const nextFails = Number(record.failedAttempts || 0) + 1;
  const hitCooldown = nextFails >= MAX_FAILED_ATTEMPTS;
  const lockedUntilMs = hitCooldown ? nowMs + COOLDOWN_MS : 0;
  writeStorage(userId, {
    ...record,
    failedAttempts: nextFails,
    lockedUntilMs,
  });

  if (hitCooldown) {
    return {
      ok: false,
      remainingAttempts: 0,
      cooldownSeconds: Math.ceil(COOLDOWN_MS / 1000),
      reason: `Patrón incorrecto. Bloqueado por ${Math.ceil(COOLDOWN_MS / 1000)} segundos o cierra sesión para ingresar con correo.`,
    };
  }

  const remainingAttempts = MAX_FAILED_ATTEMPTS - nextFails;
  return {
    ok: false,
    remainingAttempts,
    cooldownSeconds: 0,
    reason: `Patrón incorrecto. Te ${remainingAttempts === 1 ? 'queda 1 intento' : `quedan ${remainingAttempts} intentos`}.`,
  };
}

export function removePatternLock(userId) {
  if (!userId) return;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(`${STORAGE_PREFIX}${userId}`);
    } catch {
      // Ignore
    }
  }
  writeSessionLockState(userId, null);
}
