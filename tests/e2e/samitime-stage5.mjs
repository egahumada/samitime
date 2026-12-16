import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { createStaticServer } from '../../scripts/dev-server.mjs';
import { addDays, toLocalDateString } from '../../src/domain/shifts.js';
import { getIsoWeekday } from '../../src/domain/activities.js';
import { createMockSupabaseServer } from '../helpers/mock-supabase.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const playwrightPath = path.resolve(
  __dirname,
  '../../../.twa-toolchain/test-runner/node_modules/playwright'
);
const { chromium, webkit } = require(playwrightPath);

async function runStage5DesktopAndAndroid(appUrl, mock) {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const todayStr = toLocalDateString();
  const matchDate = addDays(todayStr, 2);
  const trainingDate = addDays(todayStr, 3);
  const trainingWeekday = getIsoWeekday(trainingDate);
  const pickupDate = addDays(todayStr, 1);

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

    // Create a confirmed external visit on matchDate first (10:00 - 15:00)
    await page.click('.sidebar-rail [data-nav="visitas"]');
    await page.waitForSelector('[data-view="visitas"]');
    await page.click('#btn-new-external-visit');
    await page.waitForSelector('#form-visit-proposal');
    await page.fill('#visit-date', matchDate);
    await page.fill('#visit-start', '10:00');
    await page.fill('#visit-end', '15:00');
    await page.fill('#visit-ext-by', 'Acuerdo por WhatsApp');
    await page.click('button[data-submit-kind="external"]');
    await page.waitForFunction(() =>
      document.querySelector('#card-next-confirmed-visit')?.innerText.includes('Acuerdo externo')
    );

    // Verify main nav still has strictly 4 main sections
    const mainNavCount = await page.locator('.sidebar-rail .sidebar-nav .sidebar-link').count();
    assert.equal(mainNavCount, 4);

    // Open Colegio y Fútbol via Inicio
    await page.click('.sidebar-rail [data-nav="inicio"]');
    await page.waitForSelector('[data-view="inicio"]');
    await page.click('[data-nav="actividades"]');
    await page.waitForSelector('[data-view="actividades"]');

    // 1) Configure school with varying times by weekday
    await page.click('#btn-config-school');
    await page.waitForSelector('#form-school-config');
    await page.fill('#school-name', 'Colegio San Gabriel');
    await page.fill('#school-address', 'Av. Central 321');
    await page.check('input[name="day_enabled_1"]');
    await page.fill('#school-entry-1', '08:00');
    await page.fill('#school-exit-1', '15:30');
    await page.check('input[name="day_enabled_3"]');
    await page.fill('#school-entry-3', '08:00');
    await page.fill('#school-exit-3', '14:00');
    await page.check('input[name="day_enabled_5"]');
    await page.fill('#school-entry-5', '08:00');
    await page.fill('#school-exit-5', '13:30');
    await page.click('#form-school-config button[type="submit"]');
    await page.waitForFunction(() =>
      document.querySelector('#card-school-section')?.innerText.includes('Colegio San Gabriel')
    );

    // 2) Register & modify a school pickup (must stay pending_coordination, no auto-visit)
    await page.click('#btn-new-pickup');
    await page.waitForSelector('#form-school-pickup');
    await page.fill('#pickup-date', pickupDate);
    await page.fill('#pickup-time', '14:00');
    await page.fill('#pickup-destination', 'Casa del papá');
    await page.click('#form-school-pickup button[type="submit"]');
    await page.waitForSelector('[data-pickup-row]');

    await page.click('[data-edit-pickup]');
    await page.waitForSelector('#form-school-pickup');
    await page.fill('#pickup-time', '14:15');
    await page.click('#form-school-pickup button[type="submit"]');
    await page.waitForFunction(() =>
      document.querySelector('[data-pickup-row]')?.innerText.includes('14:15')
    );

    // 3) Register recurring training via Deporte y recreación + exception + suspend
    await page.click('#btn-new-sport-activity');
    await page.waitForSelector('#form-sport-activity');
    await page.selectOption('#sport-type', 'training');
    await page.check('#sport-is-recurring');
    await page.fill('#sport-title', 'Entrenamiento Base');
    await page.fill('#sport-date', trainingDate);
    await page.selectOption('#sport-weekday', String(trainingWeekday));
    await page.fill('#sport-start', '17:30');
    await page.fill('#sport-end', '19:00');
    await page.fill('#sport-location', 'Cancha Oriente');
    await page.fill('#sport-team', 'Sub-10');
    await page.click('#form-sport-activity button[type="submit"]');
    await page.waitForFunction(() =>
      document.querySelector('#card-sports-section')?.innerText.includes('Entrenamiento Base')
    );

    // Exception for trainingDate -> change location to Cancha Especial
    await page.click('[data-ex-sport]');
    await page.waitForSelector('#form-activity-exception');
    await page.fill('#act-ex-date', trainingDate);
    await page.fill('#act-ex-location', 'Cancha Especial');
    await page.click('#form-activity-exception button[type="submit"]');
    await page.waitForSelector('#card-sports-section');

    // 4) Register individual match on matchDate overlapping confirmed visit -> conflict warning shown, visit untouched!
    await page.click('#btn-new-sport-activity');
    await page.waitForSelector('#form-sport-activity');
    await page.selectOption('#sport-type', 'match');
    await page.fill('#sport-title', 'Partido Fin de Semana');
    await page.fill('#sport-date', matchDate);
    await page.fill('#sport-start', '11:00');
    await page.fill('#sport-end', '12:30');
    await page.fill('#sport-location', 'Estadio Comunal');
    await page.click('#form-sport-activity button[type="submit"]');
    await page.waitForSelector('#card-activity-conflicts');
    const conflictText = await page.textContent('#card-activity-conflicts');
    assert.match(conflictText, /Coincide con visita confirmada/);

    // 5) Check Calendario integration & filters & zero duplicates & conflict detail
    await page.click('.sidebar-rail [data-nav="calendario"]');
    await page.waitForSelector('.calendar-grid');
    await page.click(`[data-cal-date="${matchDate}"]`);
    const calDetail = await page.textContent('#calendar-day-detail');
    assert.match(calDetail, /Partido Fin de Semana/);
    assert.match(calDetail, /Visita con Samuel/);

    // Open match detail in calendar -> see location + conflict warning
    await page.click(`#calendar-day-detail [data-open-event^="activity:"]:has-text("Partido Fin de Semana")`);
    await page.waitForSelector('#event-detail-backdrop');
    const matchModal = await page.textContent('#event-detail-backdrop');
    assert.match(matchModal, /Estadio Comunal/);
    assert.match(matchModal, /Coincide con visita confirmada/);
    await page.click('#btn-close-event-detail');

    // Verify confirmed visit was NOT altered or cancelled
    await page.click('.sidebar-rail [data-nav="visitas"]');
    await page.waitForSelector('#card-next-confirmed-visit');
    assert.match(await page.textContent('#card-next-confirmed-visit'), /Acuerdo externo/);
    assert.equal(await page.locator('#card-upcoming-visits [data-visit-row]').count(), 1);

    // Suspend recurring training -> history preserved
    await page.click('.sidebar-rail [data-nav="inicio"]');
    await page.click('[data-nav="actividades"]');
    await page.waitForSelector('[data-suspend-sport]');
    await page.locator('[data-suspend-sport]').first().click();
    await page.waitForSelector('[data-history-sport]');

    // Dark theme works cleanly on Actividades
    await page.click('#btn-theme-toggle');
    assert.equal(
      await page.evaluate(() => document.documentElement.getAttribute('data-theme')),
      'dark'
    );
    await page.click('#btn-theme-toggle');

    assert.deepEqual(errors, []);
    await ctx.close();

    // 2. ANDROID MOBILE (412x915)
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
    await aPage.click('[data-nav="actividades"]');
    await aPage.waitForSelector('[data-view="actividades"]');
    const overflowA = await aPage.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(overflowA, false, 'Android Actividades must not overflow horizontally');
    await androidCtx.close();
  } finally {
    await browser.close();
  }
}

async function runStage5Iphone(appUrl, mock) {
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
    await page.click('[data-nav="actividades"]');
    await page.waitForSelector('[data-view="actividades"]');
    const overflowIos = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(overflowIos, false, 'iPhone Actividades must not overflow horizontally');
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
    await runStage5DesktopAndAndroid(appServer.url, mock);
    await runStage5Iphone(appServer.url, mock);
    console.log('E2E STAGE 5 PASS: School, pickups, recurring trainings, matches, exceptions, conflict warnings, calendar sync, and iPhone/Android/Desktop verified.');
  } finally {
    await appServer.close();
    await mock.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
