import assert from 'node:assert/strict';
import fs from 'node:fs';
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

async function readDownloadBytes(download) {
  const tmpPath = await download.path();
  return fs.readFileSync(tmpPath);
}

async function runStage7DesktopE2E(appUrl, mock) {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const todayStr = toLocalDateString();
  const visitTomorrow = addDays(todayStr, 1);
  const visitLater = addDays(todayStr, 3);

  try {
    // 1. PAPÁ logs in -> configures private 6x2 shifts -> creates school/match + visit proposals
    const ctxPapa = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    });
    await ctxPapa.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
        window.__notifPermRequestedOnBoot = false;
        if (window.Notification) {
          window.Notification.requestPermission = async () => {
            window.__notifPermRequestedOnBoot = true;
            return 'granted';
          };
        }
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pagePapa = await ctxPapa.newPage();
    const papaErrors = [];
    pagePapa.on('pageerror', (e) => papaErrors.push(e.message));
    pagePapa.on('dialog', (d) => d.accept());

    await pagePapa.goto(appUrl, { waitUntil: 'networkidle' });
    await pagePapa.fill('#login-email', 'papa@samitime.test');
    await pagePapa.fill('#login-password', 'ClaveSegura123');
    await pagePapa.click('#form-login button[type="submit"]');
    await pagePapa.waitForSelector('[data-view="inicio"]');

    // Verify notification permission was NOT requested on app boot
    const requestedOnBoot = await pagePapa.evaluate(() => window.__notifPermRequestedOnBoot);
    assert.equal(requestedOnBoot, false, 'Must NEVER auto-request notification permission on open');

    // Configure private shifts (07:00-15:00 / 23:00-07:00)
    await pagePapa.click('.sidebar-rail [data-nav="turnos"]');
    await pagePapa.waitForSelector('#monthly-shift-planner');
    await pagePapa.click('details.manual-quick-6x2 summary');
    await pagePapa.selectOption('#quick-start-day', String(Number(todayStr.slice(8, 10))));
    await pagePapa.click('#btn-apply-quick-6x2');
    await pagePapa.click('#btn-save-manual-month');
    await pagePapa.waitForFunction(() => document.getElementById('planner-unsaved-badge') === null);

    // Add a football match so exported calendar has sports + visits
    await pagePapa.click('.sidebar-rail [data-nav="calendario"]');
    await pagePapa.waitForSelector('.calendar-grid');
    await pagePapa.click('[data-nav="actividades"]');
    await pagePapa.waitForSelector('#btn-new-sport-activity');
    await pagePapa.click('#btn-new-sport-activity');
    await pagePapa.selectOption('#sport-type', 'match');
    await pagePapa.fill('#sport-title', 'Partido Liga Infantil');
    await pagePapa.fill('#sport-date', visitTomorrow);
    await pagePapa.fill('#sport-start', '11:00');
    await pagePapa.fill('#sport-end', '12:30');
    await pagePapa.fill('#sport-location', 'Cancha Central');
    await pagePapa.click('#form-sport-activity button[type="submit"]');
    await pagePapa.waitForSelector('[data-match-date]');

    // Create Proposal 1 (to be accepted & later modified) and Proposal 2 (to be rejected) and Proposal 3 (to be cancelled)
    await pagePapa.click('.sidebar-rail [data-nav="visitas"]');
    await pagePapa.waitForSelector('#btn-new-proposal');

    const createProp = async (dateStr, start, end) => {
      await pagePapa.click('#btn-new-proposal');
      await pagePapa.fill('#visit-date', dateStr);
      await pagePapa.fill('#visit-start', start);
      await pagePapa.fill('#visit-end', end);
      await pagePapa.click('button[data-submit-kind="send"]');
      await pagePapa.waitForSelector('#visit-form-backdrop', { state: 'detached' });
    };

    await createProp(visitTomorrow, '10:00', '18:00');
    await createProp(visitLater, '09:30', '17:00');
    await createProp(addDays(todayStr, 5), '12:00', '19:00');

    // Test 1, 2, 3 & 4: Export weekly PDF, monthly PDF, PNG, and WhatsApp share from Calendar!
    await pagePapa.click('.sidebar-rail [data-nav="calendario"]');
    await pagePapa.waitForSelector('#btn-open-calendar-export');
    await pagePapa.click('#btn-open-calendar-export');
    await pagePapa.waitForSelector('#export-modal-backdrop');

    // Verify default audience is family and excludes private shifts
    assert.equal(await pagePapa.inputValue('#export-audience-select'), 'family');
    const waHref = await pagePapa.getAttribute('#btn-open-wa-calendar-text', 'href');
    const decodedWa = decodeURIComponent(waHref || '');
    assert.match(decodedWa, /Partido Liga Infantil/);
    assert.equal(decodedWa.includes('07:00–15:00'), false, 'WhatsApp summary must NEVER expose private shifts');
    assert.equal(decodedWa.includes('23:00–07:00'), false, 'WhatsApp summary must NEVER expose private shifts');

    // Test 1: Weekly PDF export
    const [weekPdfDl] = await Promise.all([
      pagePapa.waitForEvent('download'),
      pagePapa.click('#btn-export-pdf'),
    ]);
    const weekPdfBytes = await readDownloadBytes(weekPdfDl);
    assert.ok(weekPdfBytes.subarray(0, 8).toString('latin1').startsWith('%PDF-1.4'), 'Weekly PDF must be valid PDF-1.4');
    assert.ok(weekPdfBytes.length > 5000);

    // Test 2: Monthly PDF export
    await pagePapa.selectOption('#export-period-select', 'month');
    const [monthPdfDl] = await Promise.all([
      pagePapa.waitForEvent('download'),
      pagePapa.click('#btn-export-pdf'),
    ]);
    const monthPdfBytes = await readDownloadBytes(monthPdfDl);
    assert.ok(monthPdfBytes.subarray(0, 8).toString('latin1').startsWith('%PDF-1.4'), 'Monthly PDF must be valid PDF-1.4');

    // Test 3: PNG export
    const [pngDl] = await Promise.all([
      pagePapa.waitForEvent('download'),
      pagePapa.click('#btn-export-png'),
    ]);
    const pngBytes = await readDownloadBytes(pngDl);
    assert.deepEqual([...pngBytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'PNG export must have valid PNG signature');

    // Test 4a: Share calendar via Web Share API when supported (verifying PNG file + zero private shifts)
    await pagePapa.evaluate(() => {
      window.__nativeSharedPayload = null;
      window.__origShare = navigator.share;
      window.__origCanShare = navigator.canShare;
      navigator.canShare = () => true;
      navigator.share = async (payload) => {
        window.__nativeSharedPayload = {
          title: payload.title,
          text: payload.text,
          fileCount: payload.files?.length || 0,
          fileType: payload.files?.[0]?.type || '',
          fileName: payload.files?.[0]?.name || '',
        };
      };
    });
    await pagePapa.click('#btn-share-calendar-wa');
    await pagePapa.waitForFunction(() => Boolean(window.__nativeSharedPayload));
    const nativePayload = await pagePapa.evaluate(() => window.__nativeSharedPayload);
    assert.equal(nativePayload.fileCount, 1);
    assert.equal(nativePayload.fileType, 'image/png');
    assert.equal(nativePayload.text.includes('07:00–15:00'), false);

    // Test 4b: Share calendar via WhatsApp fallback when file Web Share is unavailable
    await pagePapa.evaluate(() => {
      navigator.canShare = () => false;
    });
    const [shareFallbackDl] = await Promise.all([
      pagePapa.waitForEvent('download'),
      pagePapa.click('#btn-share-calendar-wa'),
    ]);
    const sharePngBytes = await readDownloadBytes(shareFallbackDl);
    assert.deepEqual([...sharePngBytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    await pagePapa.waitForSelector('#export-fallback-notice');
    await pagePapa.click('#btn-close-export-modal');

    // 2. MAMÁ logs in -> sees notifications for new proposals + relevant match, opens related section, accepts 1, rejects 1, cancels 1
    const ctxMama = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    });
    await ctxMama.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pageMama = await ctxMama.newPage();
    const mamaErrors = [];
    pageMama.on('pageerror', (e) => mamaErrors.push(e.message));

    await pageMama.goto(appUrl, { waitUntil: 'networkidle' });
    await pageMama.fill('#login-email', 'mama@samitime.test');
    await pageMama.fill('#login-password', 'ClaveSegura123');
    await pageMama.click('#form-login button[type="submit"]');
    await pageMama.waitForSelector('[data-view="inicio"]');

    // Mamá (member) must NEVER see Mis turnos navigation or shift editor
    assert.equal(await pageMama.locator('.sidebar-rail [data-nav="turnos"]').count(), 0);
    assert.equal(await pageMama.locator('.bottom-nav [data-nav="turnos"]').count(), 0);

    // Test 5 & 9: Mamá sees unread notification badge for new proposals and zero private shifts
    await pageMama.waitForSelector('#notif-unread-badge');
    await pageMama.click('#btn-open-notifications');
    await pageMama.waitForSelector('#notifications-list');
    const mamaNotifText = await pageMama.textContent('#notifications-list');
    assert.match(mamaNotifText, /Nueva propuesta de visita/);
    assert.equal(mamaNotifText.includes('07:00–15:00'), false, 'Mother must NEVER see father shift hours in notifications');

    // Open related section from a proposal notification
    await pageMama.click('.notif-item:has-text("Nueva propuesta de visita") [data-open-notif]');
    await pageMama.waitForSelector('#visit-detail-backdrop');

    // Test 6a: Mamá digitally accepts Proposal 1
    await pageMama.click('[data-accept-digital]');
    await pageMama.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Confirmación digital')
    );
    await pageMama.click('#btn-close-visit-detail');

    // Test 4b: Share confirmed visits summary via WhatsApp from Visits view
    await pageMama.click('#btn-share-confirmed-visits');
    await pageMama.waitForSelector('#confirmed-share-backdrop');
    const confirmedText = await pageMama.inputValue('#confirmed-share-textarea');
    assert.match(confirmedText, /Resumen de visitas confirmadas/);
    assert.equal(confirmedText.includes('07:00–15:00'), false);
    await pageMama.click('#btn-close-confirmed-share');

    // Test 6b: Mamá rejects Proposal 2 (and cannot cancel or edit proposals)
    await pageMama.click(`#card-pending-proposals [data-open-visit-detail]`);
    await pageMama.waitForSelector('#visit-detail-backdrop');
    assert.equal(await pageMama.locator('[data-cancel-visit]').count(), 0);
    assert.equal(await pageMama.locator('[data-open-change-for]').count(), 0);
    await pageMama.fill('#visit-action-reason', 'Tiene control médico');
    await pageMama.click('[data-reject-visit]');
    await pageMama.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Rechazada')
    );
    await pageMama.click('#btn-close-visit-detail');

    // Test 8: Notification preferences (disable upcoming_visit + explicit browser permission explanation)
    await pageMama.click('.sidebar-rail [data-nav="configuracion"]');
    await pageMama.waitForSelector('#card-notification-preferences');
    assert.equal(await pageMama.locator('#card-shift-privacy').count(), 0);
    assert.equal(await pageMama.locator('#btn-mode-individual').count(), 0);
    await pageMama.uncheck('#pref-upcoming_visit');
    await pageMama.click('#form-notification-preferences button[type="submit"]');
    await pageMama.waitForSelector('#toast-region .toast');
    assert.match(await pageMama.textContent('#browser-notif-permission-box'), /No se solicita este permiso automáticamente/);

    // Test 9 (Mom export): Mamá exports PNG -> no shift hours in her export modal either
    await pageMama.click('.sidebar-rail [data-nav="calendario"]');
    await pageMama.click('#btn-open-calendar-export');
    await pageMama.waitForSelector('#export-modal-backdrop');
    assert.equal(await pageMama.locator('#export-audience-select').count(), 0);
    await pageMama.click('#btn-close-export-modal');

    // 3. PAPÁ reloads -> sees notifications of acceptance & rejection, cancels Proposal 3, and requests a change on confirmed visit
    await pagePapa.reload({ waitUntil: 'networkidle' });
    await pagePapa.waitForSelector('#notif-unread-badge');
    await pagePapa.click('#btn-open-notifications');
    await pagePapa.waitForSelector('#notifications-list');
    const papaNotifText = await pagePapa.textContent('#notifications-list');
    assert.match(papaNotifText, /Visita confirmada digitalmente/);
    assert.match(papaNotifText, /Propuesta rechazada/);
    await pagePapa.click('#btn-mark-all-notifs-read');
    await pagePapa.click('#btn-close-notifications');

    // Test 7a: Papá cancels Proposal 3 -> Mamá receives visit_cancelled
    await pagePapa.click('.sidebar-rail [data-nav="visitas"]');
    await pagePapa.waitForSelector('#card-pending-proposals [data-open-visit-detail]');
    await pagePapa.click('#card-pending-proposals [data-open-visit-detail]');
    await pagePapa.waitForSelector('#visit-detail-backdrop');
    await pagePapa.fill('#visit-action-reason', 'Reprogramamos');
    await pagePapa.click('[data-cancel-visit]');
    await pagePapa.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Cancelada')
    );
    await pagePapa.click('#btn-close-visit-detail');

    // Test 7b: Papá proposes change on confirmed visit -> Mamá receives change_request & visit_cancelled
    await pagePapa.click('#card-upcoming-visits [data-open-visit-detail]');
    await pagePapa.waitForSelector('[data-open-change-for]');
    await pagePapa.click('[data-open-change-for]');
    await pagePapa.fill('#visit-start', '11:30');
    await pagePapa.fill('#visit-change-comment', 'Salir después del partido');
    await pagePapa.click('button[data-submit-kind="change"]');
    await pagePapa.waitForSelector('#visit-form-backdrop', { state: 'detached' });

    await pageMama.reload({ waitUntil: 'networkidle' });
    await pageMama.click('#btn-open-notifications');
    await pageMama.waitForSelector('#notifications-list');
    const mamaFinalNotifs = await pageMama.textContent('#notifications-list');
    assert.match(mamaFinalNotifs, /Solicitud de cambio en visita/);
    assert.match(mamaFinalNotifs, /Visita cancelada/);

    assert.deepEqual(papaErrors, []);
    assert.deepEqual(mamaErrors, []);
    await ctxMama.close();
    await ctxPapa.close();
  } finally {
    await browser.close();
  }
}

async function runStage7Mobile(appUrl, mock) {
  // Test 10a: Android Chrome viewport
  const browserCr = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const ctx = await browserCr.newContext({
      viewport: { width: 412, height: 915 },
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
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));

    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await page.fill('#login-email', 'papa@samitime.test');
    await page.fill('#login-password', 'ClaveSegura123');
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector('[data-view="inicio"]');

    await page.click('#btn-open-notifications');
    await page.waitForSelector('#notifications-modal-backdrop');
    await page.click('#btn-close-notifications');

    await page.click('.bottom-nav [data-nav="calendario"]');
    await page.waitForSelector('#btn-open-calendar-export');
    await page.click('#btn-open-calendar-export');
    await page.waitForSelector('#export-modal-backdrop');
    const overflowAndroid = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(overflowAndroid, false, 'Export modal must not overflow on Android 412px');
    await page.click('#btn-close-export-modal');
    assert.deepEqual(errs, []);
    await ctx.close();
  } finally {
    await browserCr.close();
  }

  // Test 10b: iPhone Safari WebKit viewport (390px)
  const browserWk = await webkit.launch({ headless: true });
  try {
    const ctx = await browserWk.newContext({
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
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));

    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await page.fill('#login-email', 'mama@samitime.test');
    await page.fill('#login-password', 'ClaveSegura123');
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector('[data-view="inicio"]');

    await page.click('#btn-open-settings');
    await page.waitForSelector('#card-notification-preferences');
    const overflowIOS = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(overflowIOS, false, 'Notification preferences must not overflow on iPhone 390px');
    assert.deepEqual(errs, []);
    await ctx.close();
  } finally {
    await browserWk.close();
  }
}

async function main() {
  const mock = await createMockSupabaseServer();
  const papa = mock.seedUser({ email: 'papa@samitime.test', password: 'ClaveSegura123', fullName: 'Papá Enzo' });
  const mama = mock.seedUser({ email: 'mama@samitime.test', password: 'ClaveSegura123', fullName: 'Mamá' });
  mock.addHouseholdMember(papa.householdId, mama.userId, 'member');

  const appServer = await createStaticServer({ port: 0 });
  try {
    await runStage7DesktopE2E(appServer.url, mock);
    await runStage7Mobile(appServer.url, mock);
    console.log(
      'E2E STAGE 7 PASS: Weekly/Monthly PDF, PNG export, WhatsApp sharing, 7-category notifications, preferences, shift privacy, Desktop/Android/iPhone verified.'
    );
  } finally {
    await appServer.close();
    await mock.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
