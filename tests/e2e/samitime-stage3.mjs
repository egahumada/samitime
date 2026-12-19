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

async function runStage3DesktopAndAndroid(appUrl, mock) {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const todayStr = toLocalDateString();
  const nightDate = addDays(todayStr, 4); // Day 5 -> Noche 23:00-07:00
  const freeDate = addDays(todayStr, 6); // Day 7 -> Libre
  const exDate = addDays(todayStr, 1);

  try {
    // 1. DESKTOP CHROMIUM
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await page.fill('#login-email', 'camila@samitime.test');
    await page.fill('#login-password', 'ClaveSegura123');
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector('[data-view="inicio"]');

    // Assign shifts month-by-month in Mis turnos (6 Mañanas + Noche on Day+4 + Libre on Day+6)
    await page.click('.sidebar-rail [data-nav="turnos"]');
    await page.waitForSelector('#monthly-shift-planner');
    await page.click('details.manual-quick-6x2 summary');
    await page.selectOption('#quick-start-day', String(Number(todayStr.slice(8, 10))));
    await page.selectOption('#quick-shift-type', 'morning');
    await page.click('#btn-apply-quick-6x2');
    await page.click('[data-shift-brush="night"]');
    if (nightDate.slice(0, 7) === todayStr.slice(0, 7)) {
      await page.click(`[data-manual-day="${nightDate}"]`);
    }
    await page.click('#btn-save-manual-month');
    await page.waitForFunction(() => document.getElementById('planner-unsaved-badge') === null);
    if (nightDate.slice(0, 7) !== todayStr.slice(0, 7) || freeDate.slice(0, 7) !== todayStr.slice(0, 7)) {
      await page.click('#btn-shift-month-next');
      if (nightDate.slice(0, 7) !== todayStr.slice(0, 7)) {
        await page.click('[data-shift-brush="night"]');
        await page.click(`[data-manual-day="${nightDate}"]`);
      }
      if (freeDate.slice(0, 7) !== todayStr.slice(0, 7)) {
        await page.click('[data-shift-brush="off"]');
        await page.click(`[data-manual-day="${freeDate}"]`);
      }
      await page.click('[data-shift-brush="morning"]');
      await page.click(`[data-manual-day="${addDays(freeDate, 2)}"]`);
      await page.click('#btn-save-manual-month');
      await page.waitForFunction(() => document.getElementById('planner-unsaved-badge') === null);
    }

    // Navigate to Calendario
    await page.click('.sidebar-rail [data-nav="calendario"]');
    await page.waitForSelector('.calendar-grid');

    // Check collapsible legend
    assert.equal(await page.locator('#calendar-legend-box').count(), 1);
    await page.click('#btn-toggle-legend');
    assert.equal(await page.locator('#calendar-legend-box').count(), 0);
    await page.click('#btn-toggle-legend');
    assert.equal(await page.locator('#calendar-legend-box').count(), 1);

    // Month navigation forward & back to Hoy
    const initialMonthTitle = await page.textContent('.calendar-month-title');
    await page.click('#btn-cal-next');
    const nextMonthTitle = await page.textContent('.calendar-month-title');
    assert.notEqual(nextMonthTitle, initialMonthTitle);
    await page.click('#btn-cal-today');
    assert.equal(await page.textContent('.calendar-month-title'), initialMonthTitle);

    // Select night shift day & open event detail modal (crossing midnight)
    await page.click(`[data-cal-date="${nightDate}"]`);
    await page.waitForSelector('#calendar-day-detail');
    await page.click('#calendar-day-detail [data-open-event]');
    await page.waitForSelector('#event-detail-backdrop');
    const nightModalText = await page.textContent('#event-detail-backdrop');
    assert.match(nightModalText, /23:00/);
    assert.match(nightModalText, /07:00/);
    assert.match(nightModalText, /día siguiente/i);
    await page.click('#btn-close-event-detail');

    // Select free day & verify next scheduled shift + no auto-created visit
    await page.click(`[data-cal-date="${freeDate}"]`);
    await page.click('#calendar-day-detail [data-open-event]');
    await page.waitForSelector('#event-detail-backdrop');
    const freeModalText = await page.textContent('#event-detail-backdrop');
    assert.match(freeModalText, /no crea visita/i);
    assert.match(freeModalText, /Próximo turno programado/i);
    await page.click('#btn-close-event-detail');

    // Modify shift exception directly from calendar & verify live update + exception marker
    await page.click(`[data-cal-date="${exDate}"]`);
    await page.click('#calendar-day-detail [data-open-exception]');
    await page.waitForSelector('#form-shift-exception');
    await page.selectOption('#ex-kind', 'vacation');
    await page.click('#form-shift-exception button[type="submit"]');
    await page.waitForFunction(
      (d) => document.querySelector(`[data-cal-date="${d}"] .cal-exception-dot`) !== null,
      exDate
    );

    // Switch to Week view & navigate weeks
    await page.click('[data-cal-mode="week"]');
    await page.waitForSelector('[data-calendar-week="true"]');
    const weekCount = await page.locator('.week-day-card').count();
    assert.equal(weekCount, 7);
    const weekTitle1 = await page.textContent('.calendar-month-title');
    await page.click('#btn-cal-next');
    const weekTitle2 = await page.textContent('.calendar-month-title');
    assert.notEqual(weekTitle2, weekTitle1);
    await page.click('#btn-cal-today');

    // Switch to Daily view & verify chronological separation
    await page.click('[data-cal-mode="day"]');
    await page.waitForSelector('[data-calendar-day="true"]');
    const dayText = await page.textContent('[data-calendar-day="true"]');
    assert.match(dayText, /Laboral/i);
    assert.match(dayText, /Visitas y actividades familiares/i);

    // Test category filters & session persistence across navigation
    await page.click('[data-cal-mode="month"]');
    await page.click('[data-cal-filter="shifts"]');
    const shiftFilterPressed = await page.getAttribute('[data-cal-filter="shifts"]', 'aria-pressed');
    assert.equal(shiftFilterPressed, 'false');

    // Navigate away to Inicio and back -> filter selection remembered in session
    await page.click('.sidebar-rail [data-nav="inicio"]');
    await page.waitForSelector('[data-view="inicio"]');
    await page.click('.sidebar-rail [data-nav="calendario"]');
    await page.waitForSelector('.calendar-grid');
    assert.equal(await page.getAttribute('[data-cal-filter="shifts"]', 'aria-pressed'), 'false');

    // Re-enable shifts filter -> zero duplicate events
    await page.click('[data-cal-filter="shifts"]');
    const cellStats = await page.evaluate(() => {
      const cells = [...document.querySelectorAll('.cal-cell')];
      const dates = cells.map((c) => c.getAttribute('data-cal-date'));
      return { total: cells.length, unique: new Set(dates).size };
    });
    assert.equal(cellStats.total, cellStats.unique);

    // Test dark theme in Calendar
    await page.click('#btn-theme-toggle');
    assert.equal(
      await page.evaluate(() => document.documentElement.getAttribute('data-theme')),
      'dark'
    );
    await page.click('#btn-theme-toggle');

    // Confirm Visitas module stays without auto-created visits from free days
    await page.click('.sidebar-rail [data-nav="visitas"]');
    await page.waitForSelector('[data-view="visitas"]');
    const visitsText = await page.textContent('#card-next-confirmed-visit');
    assert.match(visitsText, /Sin confirmar aún/i);

    assert.deepEqual(errors, []);
    await ctx.close();

    // 2. ANDROID MOBILE CHROMIUM (412x915)
    const androidCtx = await browser.newContext({
      viewport: { width: 412, height: 915 },
      hasTouch: true,
      isMobile: true,
    });
    await androidCtx.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const aPage = await androidCtx.newPage();
    await aPage.goto(appUrl, { waitUntil: 'networkidle' });
    await aPage.fill('#login-email', 'camila@samitime.test');
    await aPage.fill('#login-password', 'ClaveSegura123');
    await aPage.click('#form-login button[type="submit"]');
    await aPage.waitForSelector('[data-view="inicio"]');
    await aPage.click('.bottom-nav [data-nav="calendario"]');
    await aPage.waitForSelector('.calendar-grid');

    for (const mode of ['month', 'week', 'day']) {
      await aPage.click(`[data-cal-mode="${mode}"]`);
      const overflowX = await aPage.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      assert.equal(overflowX, false, `Android calendar mode ${mode} must not overflow horizontally`);
    }
    await androidCtx.close();
  } finally {
    await browser.close();
  }
}

async function runStage3Iphone(appUrl, mock) {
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

    await page.click('.bottom-nav [data-nav="calendario"]');
    await page.waitForSelector('.calendar-grid');

    for (const mode of ['month', 'week', 'day']) {
      await page.click(`[data-cal-mode="${mode}"]`);
      const overflowX = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      assert.equal(overflowX, false, `iPhone calendar mode ${mode} must not overflow horizontally`);
    }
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

  const appServer = await createStaticServer({ port: 0 });
  try {
    await runStage3DesktopAndAndroid(appServer.url, mock);
    await runStage3Iphone(appServer.url, mock);
    console.log('E2E STAGE 3 PASS: Month/Week/Day calendar views, filters, legend, event details, Supabase shift sync, and iPhone/Android/Desktop verified.');
  } finally {
    await appServer.close();
    await mock.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
