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

async function drawPatternNodes(page, boardPrefix, nodeIndices) {
  const centers = [];
  for (const idx of nodeIndices) {
    const loc = page.locator(`#${boardPrefix}-node-${idx}`);
    await loc.waitFor({ state: 'visible' });
    const box = await loc.boundingBox();
    assert.ok(box, `Node ${idx} must have boundingBox`);
    centers.push({
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    });
  }
  await page.mouse.move(centers[0].x, centers[0].y);
  await page.mouse.down();
  for (let i = 1; i < centers.length; i += 1) {
    await page.mouse.move(centers[i].x, centers[i].y, { steps: 6 });
  }
  await page.mouse.up();
}

async function main() {
  const mock = await createMockSupabaseServer();
  mock.seedUser({
    email: 'egahumada@gmail.com',
    password: 'ClaveOwner123',
    fullName: 'Enzo Ahumada',
  });
  mock.seedUser({
    email: 'familiar.etapa8@samitime.test',
    password: 'ClaveMember123',
    fullName: 'Familiar Invitado',
  });

  const appServer = await createStaticServer({ port: 0 });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const webkitBrowser = await webkit.launch({ headless: true });
  const todayStr = toLocalDateString();

  try {
    // 1. DESKTOP OWNER: Themes, Animated Sami, Shared Role Sync, & 3x3 Pattern Lock Lifecycle
    const ctxOwner = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await ctxOwner.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pageOwner = await ctxOwner.newPage();
    const ownerErrors = [];
    pageOwner.on('pageerror', (e) => ownerErrors.push(e.message));
    pageOwner.on('console', (m) => {
      if (m.type() === 'error') ownerErrors.push(m.text());
    });

    await pageOwner.goto(appServer.url, { waitUntil: 'networkidle' });
    await pageOwner.fill('#login-email', 'egahumada@gmail.com');
    await pageOwner.fill('#login-password', 'ClaveOwner123');
    await pageOwner.click('#form-login button[type="submit"]');
    await pageOwner.waitForSelector('[data-view="inicio"]');

    // Verify Animated Sami sprite & state attribute on home view
    const samiAnimClass = await pageOwner.getAttribute('#sami-character-slot img.sami-sprite-img', 'class');
    assert.ok(samiAnimClass?.includes('sami-motion-'), 'Sami sprite must have smooth motion class');
    const samiStateAttr = await pageOwner.getAttribute('#sami-character-slot [data-sami-state]', 'data-sami-state');
    assert.ok(samiStateAttr, 'Sami stage must expose active semantic state');

    // Verify Light -> Dark theme transition and new palette contrast tokens (#070D19 / #F4F7FB)
    await pageOwner.click('#btn-theme-toggle');
    await pageOwner.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'dark');
    await pageOwner.waitForFunction(
      () => getComputedStyle(document.body).backgroundColor === 'rgb(7, 13, 25)'
    );
    const darkBg = await pageOwner.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(darkBg, 'rgb(7, 13, 25)');
    await pageOwner.click('#btn-theme-toggle');
    await pageOwner.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'light');
    await pageOwner.waitForFunction(
      () => getComputedStyle(document.body).backgroundColor === 'rgb(244, 247, 251)'
    );

    // Configure monthly manual shifts using quick 6x2 + single-day edit + temporary exception
    await pageOwner.click('.sidebar-rail [data-nav="turnos"]');
    await pageOwner.waitForSelector('#monthly-shift-planner');
    await pageOwner.click('details.manual-quick-6x2 summary');
    await pageOwner.selectOption('#quick-start-day', String(Number(todayStr.slice(8, 10))));
    await pageOwner.selectOption('#quick-shift-type', 'morning');
    await pageOwner.click('#btn-apply-quick-6x2');
    // Also paint a night shift on day 1 of month so Mañana, Tarde, Noche & Libre are all visible in month
    await pageOwner.click('[data-shift-brush="night"]');
    await pageOwner.click(`[data-manual-day="${todayStr.slice(0, 7)}-01"]`);
    await pageOwner.click('#btn-save-manual-month');
    await pageOwner.waitForFunction(() => document.getElementById('planner-unsaved-badge') === null);

    const corrDate = addDays(todayStr, 2); // Edit Day+2 directly to Tarde without creating exception
    await pageOwner.click(`[data-open-correction="${corrDate}"]`);
    await pageOwner.waitForSelector('#form-shift-correction');
    await pageOwner.selectOption('#corr-shift-type', 'afternoon');
    await pageOwner.fill('#corr-notes', 'Horario real del día');
    await pageOwner.click('#form-shift-correction button[type="submit"]');
    await pageOwner.waitForSelector('#exception-modal-backdrop', { state: 'detached' });
    await pageOwner.waitForFunction(
      (d) => {
        const txt = document.querySelector(`[data-shift-date="${d}"]`)?.innerText || '';
        return txt.includes('Tarde') && !txt.includes('Excepción');
      },
      corrDate
    );

    // Verify Day 7 & 8 remain Libre (6x2 sequence preserved)
    const freeDayStr = addDays(todayStr, 6);
    const freeRowText = await pageOwner.textContent(`[data-shift-date="${freeDayStr}"]`);
    assert.match(freeRowText, /Libre/);

    // Verify rotating block (Day 9 = Cycle 2 -> rotates Mañana -> Tarde)
    const cycle2Day1 = addDays(todayStr, 8);
    const rotRowText = await pageOwner.textContent(`[data-shift-date="${cycle2Day1}"]`);
    assert.match(rotRowText, /Tarde/);

    // Add a temporary exception on Day+4 (operational change)
    const exDate = addDays(todayStr, 4);
    await pageOwner.click(`[data-open-exception="${exDate}"]`);
    await pageOwner.waitForSelector('#form-shift-exception');
    await pageOwner.selectOption('#ex-kind', 'replacement');
    await pageOwner.fill('#ex-notes', 'Reemplazo compañero');
    await pageOwner.click('#form-shift-exception button[type="submit"]');
    await pageOwner.waitForSelector('#exception-modal-backdrop', { state: 'detached' });

    await pageOwner.click('.sidebar-rail [data-nav="visitas"]');
    await pageOwner.click('#btn-new-proposal');
    await pageOwner.fill('#visit-date', addDays(todayStr, 3));
    await pageOwner.fill('#visit-start', '10:30');
    await pageOwner.fill('#visit-end', '17:30');
    await pageOwner.click('button[data-submit-kind="send"]');
    await pageOwner.waitForSelector('#visit-form-backdrop', { state: 'detached' });

    // Multi-day visit proposal (e.g., today+6 18:00 to today+8 18:00 using +2 días range)
    await pageOwner.click('#btn-new-proposal');
    await pageOwner.fill('#visit-date', addDays(todayStr, 6));
    await pageOwner.click('[data-visit-days-offset="2"]');
    await pageOwner.fill('#visit-start', '18:00');
    await pageOwner.fill('#visit-end', '18:00');
    await pageOwner.waitForFunction(() =>
      (document.getElementById('visit-duration-preview')?.innerText || '').includes('2 días')
    );
    await pageOwner.click('button[data-submit-kind="send"]');
    await pageOwner.waitForSelector('#visit-form-backdrop', { state: 'detached' });

    await pageOwner.click('.sidebar-rail [data-nav="configuracion"]');
    // Keep full_calendar (default for shared families) & invite generic member
    assert.equal(await pageOwner.inputValue('#select-shift-sharing'), 'full_calendar');
    await pageOwner.click('#btn-mode-shared');
    await pageOwner.fill('#invite-email', 'familiar.etapa8@samitime.test');
    await pageOwner.click('#form-create-invitation button[type="submit"]');
    await pageOwner.waitForSelector('#generated-invite-link');
    const inviteLink = await pageOwner.inputValue('#generated-invite-link');
    const inviteSearch = new URL(inviteLink).search;

    // Setup 3x3 Pattern Lock + configure inactivity timeout
    await pageOwner.click('#btn-open-pattern-setup');
    await pageOwner.waitForSelector('#setup-pattern-board');
    await drawPatternNodes(pageOwner, 'setup-pattern', [0, 3, 6, 7, 8]);
    await pageOwner.click('#btn-setup-pattern-confirm');
    await pageOwner.waitForFunction(() =>
      document.getElementById('pattern-setup-title')?.textContent?.includes('Paso 2 de 2')
    );
    await drawPatternNodes(pageOwner, 'setup-pattern', [0, 3, 6, 7, 8]);
    await pageOwner.click('#btn-setup-pattern-confirm');
    await pageOwner.waitForSelector('#pattern-setup-backdrop', { state: 'detached' });
    await pageOwner.selectOption('#select-pattern-inactivity', '2');

    // Lock manually via TopBar button
    await pageOwner.click('#btn-lock-app');
    await pageOwner.waitForSelector('#app-lock-screen');
    // Sensitive views must NOT be mounted in DOM while locked
    assert.equal(await pageOwner.locator('.app-shell').count(), 0);
    assert.equal(await pageOwner.locator('#main-content').count(), 0);

    // Wrong pattern rejected
    await drawPatternNodes(pageOwner, 'lock-pattern', [0, 1, 2, 5]);
    await pageOwner.waitForFunction(() =>
      document.getElementById('lock-feedback')?.textContent?.includes('Patrón incorrecto')
    );

    // Reload stays locked while lock session flag is active
    await pageOwner.reload({ waitUntil: 'networkidle' });
    await pageOwner.waitForSelector('#app-lock-screen');

    // Correct pattern unlocks app cleanly
    await drawPatternNodes(pageOwner, 'lock-pattern', [0, 3, 6, 7, 8]);
    await pageOwner.waitForSelector('.app-shell');

    // 2. INVITED MEMBER ON ANDROID MOBILE (412px): Role isolation, calendar sync & zero overflow
    const ctxAndroid = await browser.newContext({
      viewport: { width: 412, height: 915 },
      isMobile: true,
      hasTouch: true,
    });
    await ctxAndroid.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pageMember = await ctxAndroid.newPage();
    const memberErrors = [];
    pageMember.on('pageerror', (e) => memberErrors.push(e.message));
    pageMember.on('console', (m) => {
      if (m.type() === 'error') memberErrors.push(m.text());
    });

    await pageMember.goto(`${appServer.url}/${inviteSearch}`, { waitUntil: 'networkidle' });
    await pageMember.fill('#login-email', 'familiar.etapa8@samitime.test');
    await pageMember.fill('#login-password', 'ClaveMember123');
    await pageMember.click('#form-login button[type="submit"]');
    await pageMember.waitForSelector('#btn-accept-invite');
    await pageMember.click('#btn-accept-invite');
    await pageMember.waitForSelector('#invite-response-backdrop', { state: 'detached' });
    await pageMember.waitForFunction(() =>
      document.querySelector('[data-view="inicio"]')?.innerText.includes('Modo compartido')
    );

    // Interactive Sami reaction + preferences + direct shortcut to pending proposal from Home card
    await pageMember.waitForSelector('[data-sami-tap="true"]');
    await pageMember.click('[data-sami-tap="true"]');
    await pageMember.waitForSelector('.sami-pop-bubble');
    await pageMember.click('#btn-sami-toggle-anim');
    await pageMember.waitForSelector('.sami-stage-box.is-static');
    await pageMember.click('#btn-sami-toggle-anim');
    await pageMember.click('#btn-sami-hide');
    await pageMember.waitForSelector('#btn-sami-show');
    await pageMember.click('#btn-sami-show');
    await pageMember.waitForSelector('#btn-sami-pending-shortcut');
    await pageMember.click('#btn-sami-pending-shortcut');
    await pageMember.waitForSelector('#visit-detail-backdrop');
    await pageMember.click('#btn-close-visit-detail');

    // Member simplified UI checks on mobile
    assert.equal(await pageMember.locator('.bottom-nav .nav-item').count(), 3);
    assert.equal(await pageMember.locator('#btn-new-proposal').count(), 0);
    assert.ok((await pageMember.locator('#btn-new-external-visit').count()) >= 1);

    // Member opens proposal detail, accepts digital confirmation, and registers an external agreement
    await pageMember.locator('#card-pending-proposals [data-open-visit-detail]').first().click();
    await pageMember.waitForSelector('[data-accept-digital]');
    await pageMember.click('[data-accept-digital]');
    await pageMember.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Confirmación digital')
    );
    await pageMember.click('#btn-close-visit-detail');

    await pageMember.click('#btn-new-external-visit');
    await pageMember.fill('#visit-date', addDays(todayStr, 5));
    await pageMember.fill('#visit-start', '11:00');
    await pageMember.fill('#visit-end', '15:00');
    await pageMember.fill('#visit-ext-by', 'Conversado por WhatsApp');
    await pageMember.fill('#visit-notes', 'Acuerdo familiar Etapa 8');
    await pageMember.click('button[data-submit-kind="external"]');
    await pageMember.waitForSelector('#visit-form-backdrop', { state: 'detached' });

    // Member checks SAME calendar experience (Mañana / Tarde / Noche / Libre + visit indicator + read-only ficha) & zero overflow
    await pageMember.click('.bottom-nav [data-nav="calendario"]');
    await pageMember.waitForSelector('.calendar-grid');
    const memberCalText = await pageMember.textContent('[data-view="calendario"]');
    assert.match(memberCalText, /Mañana/);
    assert.match(memberCalText, /Tarde/);
    assert.match(memberCalText, /Noche/);
    assert.match(memberCalText, /Libre/);
    // Select visit day -> structured ficha shows shift, hours, visit status, pickup, dropoff & ZERO edit buttons
    await pageMember.click(`[data-cal-date="${addDays(todayStr, 3)}"]`);
    await pageMember.waitForSelector('#calendar-day-structured-ficha');
    const fichaText = await pageMember.textContent('#calendar-day-structured-ficha');
    assert.match(fichaText, /Confirmada/);
    assert.match(fichaText, /10:30/);
    assert.match(fichaText, /17:30/);
    assert.equal(await pageMember.locator('[data-open-correction]').count(), 0);
    assert.equal(await pageMember.locator('[data-open-exception]').count(), 0);

    await pageMember.click('#btn-cal-next');
    const androidOverflow = await pageMember.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(androidOverflow, false, 'Android member view must have no horizontal overflow');

    // Owner updates a future date in the monthly planner (today+10 -> Noche), Member clicks Sincronizar and gets exact update
    const futureTramoDate = addDays(todayStr, 10);
    await pageOwner.click('.sidebar-rail [data-nav="turnos"]');
    await pageOwner.waitForSelector('#monthly-shift-planner');
    await pageOwner.click('[data-shift-brush="night"]');
    await pageOwner.click(`[data-manual-day="${futureTramoDate}"]`);
    await pageOwner.click('#btn-save-manual-month');
    await pageOwner.waitForFunction(() => document.getElementById('planner-unsaved-badge') === null);

    await pageMember.click('#btn-cal-today');
    await pageMember.waitForSelector('#btn-cal-refresh');
    await pageMember.click('#btn-cal-refresh');
    await pageMember.waitForFunction(
      (d) => (document.querySelector(`[data-cal-date="${d}"]`)?.innerText || '').includes('Noche'),
      futureTramoDate
    );

    // Member enters a shared school task (Artes / comentarios) and a sport/recreation item via grouped buttons
    await pageMember.click('[data-view="calendario"] [data-nav="actividades"]');
    await pageMember.waitForSelector('#btn-new-school-activity');
    await pageMember.click('#btn-new-school-activity');
    // Verify school modal only lists netamente school options (no training/match)
    const schoolOpts = await pageMember.locator('#sport-type option').allTextContents();
    assert.equal(schoolOpts.some((t) => /Partido/i.test(t)), false, 'School modal must keep school topics separate from sports');
    await pageMember.selectOption('#sport-type', 'school_work');
    await pageMember.fill('#sport-title', 'Trabajo de Artes Visuales');
    await pageMember.fill('#sport-date', addDays(todayStr, 6));
    await pageMember.fill('#sport-start', '16:30');
    await pageMember.fill('#sport-end', '17:30');
    await pageMember.fill('#sport-location', 'En casa');
    await pageMember.fill('#sport-team', 'Artes 4° Básico');
    await pageMember.fill('#sport-notes', 'Llevar cartulina de colores y Sami debe leer capítulo 2 del libro.');
    await pageMember.click('#form-sport-activity button[type="submit"]');
    await pageMember.waitForSelector('#sport-modal-backdrop', { state: 'detached' });
    const schoolSecText = await pageMember.textContent('#card-school-section');
    assert.match(schoolSecText, /Trabajo de Artes Visuales/);
    assert.match(schoolSecText, /capítulo 2 del libro/);

    // Verify Deporte y recreación unifies training / match / recreation
    await pageMember.click('#btn-new-sport-activity');
    await pageMember.waitForSelector('#sport-modal-backdrop');
    const sportOpts = await pageMember.locator('#sport-type option').allTextContents();
    assert.equal(sportOpts.some((t) => /Entrenamiento/i.test(t)), true);
    assert.equal(sportOpts.some((t) => /Partido/i.test(t)), true);
    assert.equal(sportOpts.some((t) => /recreativa/i.test(t)), true);
    assert.equal(sportOpts.some((t) => /Reunión de apoderados/i.test(t)), false);
    await pageMember.click('#btn-close-sport-modal');
    await pageMember.waitForSelector('#sport-modal-backdrop', { state: 'detached' });

    // Member sets up pattern -> locks -> tests logout from Lock Screen
    await pageMember.click('#btn-open-settings');
    await pageMember.click('#btn-open-pattern-setup');
    await drawPatternNodes(pageMember, 'setup-pattern', [2, 5, 8, 7, 6]);
    await pageMember.click('#btn-setup-pattern-confirm');
    await pageMember.waitForFunction(() =>
      document.getElementById('pattern-setup-title')?.textContent?.includes('Paso 2 de 2')
    );
    await drawPatternNodes(pageMember, 'setup-pattern', [2, 5, 8, 7, 6]);
    await pageMember.click('#btn-setup-pattern-confirm');
    await pageMember.waitForSelector('#pattern-setup-backdrop', { state: 'detached' });

    await pageMember.click('#btn-lock-app');
    await pageMember.waitForSelector('#app-lock-screen');
    const lockOverflow = await pageMember.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(lockOverflow, false, 'Android lock screen must fit cleanly without horizontal overflow');

    await pageMember.click('#btn-lock-logout');
    await pageMember.waitForSelector('#form-login');

    // Owner reloads and verifies bidirectional sync of member acceptance + confirms Member's pending external agreement
    await pageOwner.click('.sidebar-rail [data-nav="visitas"]');
    await pageOwner.reload({ waitUntil: 'networkidle' });
    await pageOwner.waitForSelector('#card-pending-proposals [data-open-visit-detail]');
    const ownerPendingText = await pageOwner.textContent('#card-pending-proposals');
    assert.match(ownerPendingText, /Acuerdo externo \(WhatsApp\) · Pendiente confirmación/);
    await pageOwner.locator('#card-pending-proposals [data-open-visit-detail]').first().click();
    await pageOwner.waitForSelector('[data-accept-digital]');
    assert.ok((await pageOwner.locator('[data-open-change-for]').count()) >= 1);
    assert.equal(await pageOwner.locator('[data-cancel-visit]').isVisible(), true);
    assert.equal(await pageOwner.locator('[data-delete-visit]').isVisible(), true);
    await pageOwner.click('[data-accept-digital]');
    await pageOwner.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Confirmación digital')
    );
    await pageOwner.click('#btn-close-visit-detail');

    // Owner deletes the remaining mistaken pending multi-day proposal directly from detail modal
    await pageOwner.locator('#card-pending-proposals [data-open-visit-detail]').first().click();
    await pageOwner.waitForSelector('[data-delete-visit]');
    await pageOwner.click('[data-delete-visit]');
    await pageOwner.waitForSelector('#visit-detail-backdrop', { state: 'detached' });

    // 3. IPHONE SAFARI / WEBKIT COMPATIBILITY (390px)
    const ctxIphone = await webkitBrowser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await ctxIphone.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pageIphone = await ctxIphone.newPage();
    const iphoneErrors = [];
    pageIphone.on('pageerror', (e) => iphoneErrors.push(e.message));
    await pageIphone.goto(appServer.url, { waitUntil: 'networkidle' });
    await pageIphone.fill('#login-email', 'egahumada@gmail.com');
    await pageIphone.fill('#login-password', 'ClaveOwner123');
    await pageIphone.click('#form-login button[type="submit"]');
    await pageIphone.waitForSelector('[data-view="inicio"]');
    await pageIphone.click('#btn-theme-toggle');
    await pageIphone.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'dark');

    const iphoneOverflow = await pageIphone.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(iphoneOverflow, false, 'iPhone WebKit view must have zero horizontal overflow');

    // iPhone WebKit (390px) Calendar header, topbar & toolbar layout check (no cramped overlap or clipping)
    await pageIphone.click('.bottom-nav [data-nav="calendario"]');
    await pageIphone.waitForSelector('.calendar-grid');
    const iphoneCalLayout = await pageIphone.evaluate(() => {
      const brandMark = document.querySelector('.topbar .brand-mark')?.getBoundingClientRect();
      const brandName = document.querySelector('.topbar .brand-name');
      const actions = document.querySelector('.topbar .topbar-actions')?.getBoundingClientRect();
      const h1 = document.querySelector('.page-header-row h1')?.getBoundingClientRect();
      const pageActions = document.querySelector('.page-header-actions')?.getBoundingClientRect();
      const center = document.querySelector('.calendar-toolbar-center')?.getBoundingClientRect();
      const prev = document.getElementById('btn-cal-prev')?.getBoundingClientRect();
      const next = document.getElementById('btn-cal-next')?.getBoundingClientRect();
      return {
        scrollOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        brandTruncated: brandName ? brandName.scrollWidth > brandName.clientWidth + 1 : true,
        topbarOverlap: brandMark && actions ? brandMark.right > actions.left + 1 : true,
        headerActionsBelowTitle: h1 && pageActions ? pageActions.top >= h1.bottom - 1 : false,
        toolbarPrevNextSameRow: prev && next ? Math.abs(prev.top - next.top) < 6 : false,
        toolbarPrevBelowCenter: prev && center ? prev.top >= center.bottom - 1 : false,
      };
    });
    assert.equal(iphoneCalLayout.scrollOverflow, false, 'iPhone WebKit Calendar must not overflow horizontally');
    assert.equal(iphoneCalLayout.brandTruncated, false, 'SamiTime brand title must not truncate on iPhone 390px');
    assert.equal(iphoneCalLayout.topbarOverlap, false, 'Topbar brand and actions must not overlap on iPhone 390px');
    assert.equal(iphoneCalLayout.headerActionsBelowTitle, true, 'Calendar action buttons must stack cleanly below title on iPhone 390px');
    assert.equal(iphoneCalLayout.toolbarPrevNextSameRow, true, 'Anterior & Siguiente buttons must sit on the same row on iPhone 390px');
    assert.equal(iphoneCalLayout.toolbarPrevBelowCenter, true, 'Month title & Hoy must sit cleanly above Prev/Next on iPhone 390px');

    assert.deepEqual(ownerErrors, [], `Owner console/page errors: ${ownerErrors.join(' | ')}`);
    assert.deepEqual(memberErrors, [], `Member console/page errors: ${memberErrors.join(' | ')}`);
    assert.deepEqual(iphoneErrors, [], `iPhone WebKit page errors: ${iphoneErrors.join(' | ')}`);

    console.log('ETAPA 8 E2E PASSED (Desktop + Android 412px + iPhone WebKit 390px + Roles + Pattern Lock + Themes + Sami Animation)');
  } finally {
    await webkitBrowser.close();
    await browser.close();
    await appServer.close();
    await mock.close();
  }
}

main().catch((err) => {
  console.error('ETAPA 8 E2E FAILED:', err);
  process.exit(1);
});
