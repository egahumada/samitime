import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  getPatternLockStatus,
  markAppLocked,
  markAppUnlocked,
  removePatternLock,
  savePatternLock,
  setPatternAutoLock,
  shouldLockOnBootstrap,
  validatePatternPoints,
  verifyPatternLock,
} from '../../src/services/pattern-lock.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function installMockStorage() {
  const localMap = new Map();
  const sessionMap = new Map();

  globalThis.localStorage = {
    getItem: (k) => (localMap.has(k) ? localMap.get(k) : null),
    setItem: (k, v) => localMap.set(k, String(v)),
    removeItem: (k) => localMap.delete(k),
  };

  globalThis.sessionStorage = {
    getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
    setItem: (k, v) => sessionMap.set(k, String(v)),
    removeItem: (k) => sessionMap.delete(k),
  };

  return { localMap, sessionMap };
}

test('validatePatternPoints requiere al menos 4 nodos únicos entre 0 y 8', () => {
  assert.equal(validatePatternPoints(null).valid, false);
  assert.equal(validatePatternPoints([0, 1, 2]).valid, false);
  assert.equal(validatePatternPoints([0, 1, 1, 2]).valid, false);
  assert.equal(validatePatternPoints([0, 1, 2, 9]).valid, false);

  const ok = validatePatternPoints([0, 1, 2, 5, 8]);
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.points, [0, 1, 2, 5, 8]);
});

test('Pattern lock guarda hash SHA-256 con salt (nunca patrón plano) y aplica bloqueo tras 5 fallos', async () => {
  const { localMap, sessionMap } = installMockStorage();
  const userId = 'user-owner-123';

  const saved = await savePatternLock({
    userId,
    points: [0, 1, 2, 5, 8],
    autoLockOnStart: true,
  });
  assert.equal(saved.configured, true);
  assert.equal(saved.autoLockOnStart, true);

  // Never stores plaintext points array or sequence
  const rawStored = localMap.get(`samitime.pattern_lock.${userId}`);
  assert.ok(rawStored);
  assert.equal(rawStored.includes('0-1-2-5-8'), false);
  const parsed = JSON.parse(rawStored);
  assert.equal(typeof parsed.salt, 'string');
  assert.equal(parsed.salt.length, 32);
  assert.equal(typeof parsed.hash, 'string');
  assert.equal(parsed.hash.length, 64);

  // Fresh browser session (cleared sessionStorage) with autoLockOnStart -> locks on bootstrap
  sessionMap.clear();
  assert.equal(shouldLockOnBootstrap(userId), true);

  // Wrong attempts decrement counter and lock at 5
  for (let i = 1; i <= 4; i += 1) {
    const res = await verifyPatternLock({ userId, points: [0, 4, 8, 6], nowMs: 1000 });
    assert.equal(res.ok, false);
    assert.equal(res.remainingAttempts, 5 - i);
    assert.equal(res.cooldownSeconds, 0);
  }

  const fifth = await verifyPatternLock({ userId, points: [0, 4, 8, 6], nowMs: 1000 });
  assert.equal(fifth.ok, false);
  assert.equal(fifth.remainingAttempts, 0);
  assert.equal(fifth.cooldownSeconds, 30);

  // Even correct pattern during cooldown must be rejected
  const duringCooldown = await verifyPatternLock({ userId, points: [0, 1, 2, 5, 8], nowMs: 5000 });
  assert.equal(duringCooldown.ok, false);
  assert.ok(duringCooldown.cooldownSeconds > 0);

  // After cooldown expires, correct pattern unlocks cleanly
  const afterCooldown = await verifyPatternLock({ userId, points: [0, 1, 2, 5, 8], nowMs: 32000 });
  assert.equal(afterCooldown.ok, true);
  assert.equal(shouldLockOnBootstrap(userId), false);

  // Manual lock persists across page reload until unlocked or logged out
  markAppLocked(userId);
  assert.equal(shouldLockOnBootstrap(userId), true);
  markAppUnlocked(userId);
  assert.equal(shouldLockOnBootstrap(userId), false);

  // Disable autoLockOnStart & remove pattern
  const toggled = setPatternAutoLock({ userId, autoLockOnStart: false });
  assert.equal(toggled.autoLockOnStart, false);
  removePatternLock(userId);
  assert.equal(getPatternLockStatus(userId).configured, false);
});

test('Auditoría de seguridad Etapa 8: bloqueo renderizado antes de app-shell y todos los sprites Sami presentes', () => {
  const appSource = fs.readFileSync(path.join(ROOT_DIR, 'src/app.js'), 'utf8');
  const calendarSource = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/views/calendar-view.js'), 'utf8');
  const swSource = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');

  // Lock screen gate occurs before app-shell render
  const lockGatePos = appSource.indexOf('renderLockView(');
  const appShellPos = appSource.indexOf('<div class="app-shell">');
  assert.ok(lockGatePos > 0 && appShellPos > lockGatePos, 'renderLockView must gate app-shell rendering');

  // Owner guards in UI handlers
  assert.ok(appSource.includes('function openExceptionModalForDate(dateStr) {\n  if (!isCurrentUserOwner())'));
  assert.ok(appSource.includes('refreshAvailabilityForVisibleRange()'));
  assert.ok(calendarSource.includes('cycle && isOwner'));

  // All 8 Sami character assets exist on disk and are cached in SW
  const poses = [
    'pose-ready.png',
    'pose-celebrating.png',
    'pose-thumbsup.png',
    'pose-pointing.png',
    'pose-cheering.png',
    'pose-diving.png',
    'pose-kicking.png',
    'pose-running.png',
  ];
  for (const pose of poses) {
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'assets/character', pose)), `Missing sprite ${pose}`);
    assert.ok(swSource.includes(`/assets/character/${pose}`), `SW must cache ${pose}`);
  }
});
