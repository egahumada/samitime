import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { createStaticServer } from '../../scripts/dev-server.mjs';
import { addDays, toLocalDateString } from '../../src/domain/shifts.js';
import { createMockSupabaseServer } from '../helpers/mock-supabase.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const playwrightPath = path.resolve(
  __dirname,
  '../../../.twa-toolchain/test-runner/node_modules/playwright'
);
const { chromium, webkit } = require(playwrightPath);

async function runStage2Desktop(appUrl, mock) {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const todayStr = toLocalDateString();
  const targetExDate = addDays(todayStr, 2);

  try {
    // Device 1: Desktop Chromium
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx1.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );

    const page = await ctx1.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await page.fill('#login-email', 'camila@samitime.test');
    await page.fill('#login-password', 'ClaveSegura123');
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector('[data-view="inicio"]');

    // Navigate to Mis turnos (Monthly Manual Planner)
    await page.click('.sidebar-rail [data-nav="turnos"]');
    await page.waitForSelector('#monthly-shift-planner');

    // Configure current month using quick 6x2 helper + manual brush taps (Mañana, Tarde, Noche, Otro, Libre)
    const todayDay = Number(todayStr.slice(8, 10));
    await page.click('details.manual-quick-6x2 summary');
    await page.selectOption('#quick-start-day', String(todayDay));
    await page.selectOption('#quick-shift-type', 'morning');
    await page.click('#btn-apply-quick-6x2');

    // Paint specific days within current month for Tarde, Noche, Otro, and Libre
    const assignManualBrushDay = async (dateStr, brushId) => {
      const targetYm = dateStr.slice(0, 7);
      const curYm = todayStr.slice(0, 7);
      if (targetYm !== curYm) return;
      await page.click(`[data-shift-brush="${brushId}"]`);
      await page.click(`[data-manual-day="${dateStr}"]`);
    };
    await assignManualBrushDay(todayStr, 'morning');
    await assignManualBrushDay(addDays(todayStr, 1), 'afternoon');
    await assignManualBrushDay(addDays(todayStr, 2), 'night');
    await assignManualBrushDay(addDays(todayStr, 5), 'night');
    await page.click('[data-shift-brush="custom"]');
    await page.fill('#brush-custom-label', 'Refuerzo');
    await page.click(`[data-manual-day="${addDays(todayStr, 3)}"]`);
    await assignManualBrushDay(addDays(todayStr, 4), 'off');

    await page.click('#btn-save-manual-month');
    await page.waitForFunction(
      () => document.getElementById('planner-unsaved-badge') === null
    );

    // Verify next month remains completely blank ("Mes en blanco")
    await page.click('#btn-shift-month-next');
    await page.waitForFunction(() =>
      (document.getElementById('planner-month-status')?.innerText || '').includes('Mes en blanco')
    );
    await page.click('#btn-shift-month-today');

    // Verify today shift & summary cards
    const turnosText = await page.textContent('[data-view="turnos"]');
    assert.match(turnosText, /Mañana/);
    assert.match(turnosText, /07:00–15:00/);
    assert.match(turnosText, /Próximo día libre/);
    // Night shift crossing midnight displays (+1 día)
    assert.match(turnosText, /23:00–07:00 \(\+1 día\)/);

    // Add an exception on targetExDate (Day 3 -> normally Noche -> change to Vacaciones / Libre)
    await page.click(`[data-open-exception="${targetExDate}"]`);
    await page.waitForSelector('#form-shift-exception');
    await page.selectOption('#ex-kind', 'vacation');
    await page.fill('#ex-notes', 'Descanso programado');
    await page.click('#form-shift-exception button[type="submit"]');
    await page.waitForFunction(
      (d) => document.querySelector(`[data-shift-date="${d}"]`)?.innerText.includes('Excepción'),
      targetExDate
    );

    // Verify Calendario integration: differentiated colors, no duplicates, exception dot, day selection, and blank next month
    await page.click('.sidebar-rail [data-nav="calendario"]');
    await page.waitForSelector('.calendar-grid');

    const calMetrics = await page.evaluate(() => {
      const cells = [...document.querySelectorAll('.cal-cell')];
      const dates = cells.map((c) => c.getAttribute('data-cal-date'));
      return {
        cellCount: cells.length,
        uniqueDates: new Set(dates).size,
        hasMorning: cells.some((c) => c.classList.contains('event-shift-morning')),
        hasAfternoon: cells.some((c) => c.classList.contains('event-shift-afternoon')),
        hasNight: cells.some((c) => c.classList.contains('event-shift-night')),
        hasOff: cells.some((c) => c.classList.contains('event-free')),
        exceptionDots: document.querySelectorAll('.cal-exception-dot').length,
      };
    });
    assert.equal(calMetrics.cellCount, calMetrics.uniqueDates);
    assert.equal(calMetrics.hasMorning, true);
    assert.equal(calMetrics.hasAfternoon, true);
    assert.equal(calMetrics.hasNight, true);
    assert.equal(calMetrics.hasOff, true);
    assert.equal(calMetrics.exceptionDots, 1);

    // Next month in Calendario must have zero in-month shifts (blank until assigned)
    await page.click('#btn-cal-next');
    const nextMonthShifts = await page.evaluate(() =>
      [...document.querySelectorAll('.cal-cell:not(.outside-month)')].filter(
        (c) =>
          c.classList.contains('event-shift-morning') ||
          c.classList.contains('event-shift-afternoon') ||
          c.classList.contains('event-shift-night') ||
          c.classList.contains('event-free')
      ).length
    );
    assert.equal(nextMonthShifts, 0, 'Future months must remain completely blank until designated');
    await page.click('#btn-cal-today');

    // Select modified date in calendar -> verify detail & event modal show original vs exception
    await page.click(`[data-cal-date="${targetExDate}"]`);
    const detailText = await page.textContent('#calendar-day-detail');
    assert.match(detailText, /Vacaciones/);
    await page.click('#calendar-day-detail [data-open-event]');
    await page.waitForSelector('#event-detail-backdrop');
    const modalText = await page.textContent('#event-detail-backdrop');
    assert.match(modalText, /original: Noche/i);
    await page.click('#btn-close-event-detail');

    // Navigate previous & next month without duplicating events
    await page.click('#btn-cal-next');
    await page.click('#btn-cal-prev');
    await page.click('#btn-cal-today');
    const afterNavDots = await page.locator('.cal-exception-dot').count();
    assert.equal(afterNavDots, 1);

    // Verify Visitas remains clean (no auto-created visits)
    await page.click('.sidebar-rail [data-nav="visitas"]');
    await page.waitForSelector('[data-view="visitas"]');
    const visitsText = await page.textContent('[data-view="visitas"]');
    assert.match(visitsText, /no crean visitas automáticamente/i);

    await ctx1.close();

    // Device 2: Fresh browser context -> sign in as Camila -> verify persistence from Supabase
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx2.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const page2 = await ctx2.newPage();
    await page2.goto(appUrl, { waitUntil: 'networkidle' });
    await page2.fill('#login-email', 'camila@samitime.test');
    await page2.fill('#login-password', 'ClaveSegura123');
    await page2.click('#form-login button[type="submit"]');
    await page2.waitForSelector('[data-view="inicio"]');

    await page2.click('.sidebar-rail [data-nav="turnos"]');
    await page2.waitForSelector('#monthly-shift-planner');
    const persistedText = await page2.textContent(`[data-shift-date="${targetExDate}"]`);
    assert.match(persistedText, /Excepción/);
    assert.match(persistedText, /Vacaciones/);

    // Delete exception and verify original Noche shift is restored
    await page2.click(`[data-open-exception="${targetExDate}"]`);
    await page2.waitForSelector('#btn-delete-exception');
    await page2.click('#btn-delete-exception');
    await page2.waitForFunction(
      (d) => !document.querySelector(`[data-shift-date="${d}"]`)?.innerText.includes('Excepción'),
      targetExDate
    );
    const restoredText = await page2.textContent(`[data-shift-date="${targetExDate}"]`);
    assert.match(restoredText, /Noche/);
    await ctx2.close();

    // Device 3: User B signs in -> must NOT see User A's cycle
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxB.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pageB = await ctxB.newPage();
    await pageB.goto(appUrl, { waitUntil: 'networkidle' });
    await pageB.fill('#login-email', 'otro@samitime.test');
    await pageB.fill('#login-password', 'ClaveSegura123');
    await pageB.click('#form-login button[type="submit"]');
    await pageB.waitForSelector('[data-view="inicio"]');
    await pageB.click('.sidebar-rail [data-nav="turnos"]');
    await pageB.waitForSelector('#monthly-shift-planner'); // Blank planner, zero leak of Camila's shifts
    assert.match(await pageB.textContent('#planner-month-status'), /Mes en blanco/);
    await ctxB.close();

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

async function runStage2Iphone(appUrl, mock) {
  const browser = await webkit.launch({ headless: true });
  try {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await ctx.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const page = await ctx.newPage();
    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await page.fill('#login-email', 'camila@samitime.test');
    await page.fill('#login-password', 'ClaveSegura123');
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector('[data-view="inicio"]');

    // Check Mis turnos & Calendario on iPhone 390px without horizontal overflow
    await page.click('.bottom-nav [data-nav="turnos"]');
    await page.waitForSelector('[data-view="turnos"]');
    const overflowTurnos = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(overflowTurnos, false, 'Mis turnos must fit cleanly on iPhone 390px');

    await page.click('.bottom-nav [data-nav="calendario"]');
    await page.waitForSelector('.calendar-grid');
    const overflowCal = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(overflowCal, false, 'Calendario must fit cleanly on iPhone 390px');

    await ctx.close();
  } finally {
    await browser.close();
  }
}

async function main() {
  const mock = await createMockSupabaseServer();
  mock.seedUser({
    email: 'camila@samitime.test',
    password: 'ClaveSegura123',
    fullName: 'Camila Soto',
  });
  mock.seedUser({
    email: 'otro@samitime.test',
    password: 'ClaveSegura123',
    fullName: 'Otro Usuario',
  });

  const appServer = await createStaticServer({ port: 0 });
  try {
    await runStage2Desktop(appServer.url, mock);
    await runStage2Iphone(appServer.url, mock);
    console.log('E2E STAGE 2 PASS: 6x2 shifts, exceptions, calendar, RLS isolation, cross-device persistence, and iPhone layout verified.');
  } finally {
    await appServer.close();
    await mock.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
