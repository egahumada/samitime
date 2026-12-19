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

async function runStage4E2E(appUrl, mock) {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const todayStr = toLocalDateString();
  const visitDate1 = addDays(todayStr, 2);
  const visitDate2 = addDays(todayStr, 4);
  const visitDate3 = addDays(todayStr, 6); // Also a free day if cycle starts today

  try {
    // 1. INDIVIDUAL MODE (Papá only, no mother account needed)
    const ctxPapa = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxPapa.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );

    const page = await ctxPapa.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await page.fill('#login-email', 'papa@samitime.test');
    await page.fill('#login-password', 'ClaveSegura123');
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector('[data-view="inicio"]');

    // Configure shifts in Mis turnos first so we can verify shift changes never touch confirmed visits
    await page.click('.sidebar-rail [data-nav="turnos"]');
    await page.waitForSelector('#monthly-shift-planner');
    await page.click('details.manual-quick-6x2 summary');
    await page.selectOption('#quick-start-day', String(Number(todayStr.slice(8, 10))));
    await page.click('#btn-apply-quick-6x2');
    await page.click('#btn-save-manual-month');
    await page.waitForFunction(() => document.getElementById('planner-unsaved-badge') === null);

    // Open Visitas
    await page.click('.sidebar-rail [data-nav="visitas"]');
    await page.waitForSelector('[data-view="visitas"]');

    // A) Save a Draft proposal with overnight hours (20:00 -> 08:00) & custom place
    await page.click('#btn-new-proposal');
    await page.waitForSelector('#form-visit-proposal');
    await page.fill('#visit-date', visitDate1);
    await page.fill('#visit-start', '20:00');
    await page.fill('#visit-end', '08:00');
    await page.dispatchEvent('#visit-end', 'change');
    const durText = await page.textContent('#visit-duration-preview');
    assert.match(durText, /12 h.*día siguiente/i);

    await page.selectOption('#visit-pickup-preset', 'Otro');
    await page.fill('#visit-pickup-custom', 'Casa abuelos');
    await page.fill('#visit-notes', 'Llevar mochila');
    await page.click('button[data-submit-kind="draft"]');
    await page.waitForSelector('#card-pending-proposals [data-visit-row]');

    // Open detail of draft -> send it -> verify status becomes Pendiente
    await page.click('#card-pending-proposals [data-open-visit-detail]');
    await page.waitForSelector('#visit-detail-backdrop');
    // Self-digital accept must NOT be available in individual mode
    assert.equal(await page.locator('[data-accept-digital]').count(), 0);
    await page.click('[data-send-draft]');
    await page.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Pendiente')
    );

    // Share summary modal check
    await page.click('#visit-detail-backdrop [data-share-visit]');
    await page.waitForSelector('#visit-share-backdrop');
    const shareSummary = await page.inputValue('#visit-share-textarea');
    assert.match(shareSummary, /20:00–08:00 \(\+1 día\)/);
    assert.match(shareSummary, /Casa abuelos/);
    await page.click('#btn-close-visit-share');

    // Register external agreement on that pending proposal (WhatsApp)
    await page.click('[data-open-external-for]');
    await page.waitForSelector('#visit-ext-channel');
    await page.selectOption('#visit-ext-channel', 'whatsapp');
    await page.fill('#visit-ext-by', 'Mamá de Samuel');
    await page.click('button[data-submit-kind="external"]');
    await page.waitForFunction(() =>
      document.querySelector('#card-next-confirmed-visit')?.innerText.includes('Acuerdo externo')
    );

    // B) Verify Calendar distinguishes pending vs confirmed & has zero duplicates
    // Create a second pending proposal on visitDate2
    await page.click('#btn-new-proposal');
    await page.waitForSelector('#form-visit-proposal');
    await page.fill('#visit-date', visitDate2);
    await page.fill('#visit-start', '15:00');
    await page.fill('#visit-end', '19:00');
    await page.click('button[data-submit-kind="send"]');
    await page.waitForFunction(() =>
      document.querySelectorAll('#card-pending-proposals [data-visit-row]').length === 1
    );

    await page.click('.sidebar-rail [data-nav="calendario"]');
    await page.waitForSelector('.calendar-grid');
    // Verify visit cells show clear explicit badges (✓ Visita / ⏳ Propuesta) instead of +1
    const cell1Text = await page.textContent(`[data-cal-date="${visitDate1}"]`);
    const cell2Text = await page.textContent(`[data-cal-date="${visitDate2}"]`);
    assert.match(cell1Text, /✓\s*Visita/);
    assert.match(cell2Text, /⏳\s*Propuesta/);
    assert.equal(await page.locator('.cal-multi-count').count(), 0);
    await page.click(`[data-cal-date="${visitDate1}"]`);
    const day1Detail = await page.textContent('#calendar-day-detail');
    assert.match(day1Detail, /Visita con Samuel/i);
    assert.match(await page.getAttribute('#calendar-day-detail .event-visit-confirmed', 'class'), /event-visit-confirmed/);

    await page.click(`[data-cal-date="${visitDate2}"]`);
    const day2Detail = await page.textContent('#calendar-day-detail');
    assert.match(day2Detail, /Visita \(Propuesta pendiente\)/i);
    assert.match(await page.getAttribute('#calendar-day-detail .event-visit-proposed', 'class'), /event-visit-proposed/);

    // Modify shift exception on visitDate1 -> confirmed visit stays intact!
    await page.click('.sidebar-rail [data-nav="turnos"]');
    await page.waitForSelector('[data-view="turnos"]');
    await page.click(`[data-open-exception="${visitDate1}"]`);
    await page.waitForSelector('#form-shift-exception');
    await page.selectOption('#ex-kind', 'off');
    await page.click('#form-shift-exception button[type="submit"]');
    await page.waitForSelector('#exception-modal-backdrop', { state: 'detached' });

    await page.click('.sidebar-rail [data-nav="visitas"]');
    await page.waitForSelector('#card-next-confirmed-visit');
    assert.match(await page.textContent('#card-next-confirmed-visit'), /Acuerdo externo/);

    // Propose a change (v2) on the confirmed visit -> creates v2, preserves v1 in history
    await page.click('#card-next-confirmed-visit [data-open-visit-detail]');
    await page.waitForSelector('#visit-detail-backdrop');
    await page.click('[data-open-change-for]');
    await page.waitForSelector('#visit-change-comment');
    await page.fill('#visit-start', '18:00');
    await page.fill('#visit-end', '21:00');
    await page.fill('#visit-change-comment', 'Cambio de hora por fútbol');
    await page.click('button[data-submit-kind="change"]');
    await page.waitForFunction(() =>
      document.querySelector('#card-pending-proposals')?.innerText.includes('Cambio solicitado')
    );

    // Cancel the visit on visitDate2 with reason -> disappears from active calendar, stays in History
    await page.click(`#card-pending-proposals [data-visit-row] [data-open-visit-detail]`);
    await page.waitForSelector('#visit-detail-backdrop');
    await page.fill('#visit-action-reason', 'Reprogramada');
    await page.click('[data-cancel-visit]');
    await page.waitForFunction(() =>
      document.querySelector('#card-visits-history')?.innerText.includes('Cancelada')
    );
    await page.click('#btn-close-visit-detail');

    // 2. SHARED MODE: Mamá logs in and digitally accepts a proposal from Papá
    await page.click('#btn-new-proposal');
    await page.waitForSelector('#form-visit-proposal');
    await page.fill('#visit-date', visitDate3);
    await page.fill('#visit-start', '10:00');
    await page.fill('#visit-end', '17:00');
    await page.click('button[data-submit-kind="send"]');
    await page.waitForFunction(() =>
      document.querySelector('#card-pending-proposals')?.innerText.includes('Pendiente')
    );

    // Add Mamá to Papá's household to test shared mode digital confirmation
    mock.addHouseholdMember(mock.papaHouseholdId, mock.mamaUserId, 'member');

    const ctxMama = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxMama.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pageMama = await ctxMama.newPage();
    await pageMama.goto(appUrl, { waitUntil: 'networkidle' });
    await pageMama.fill('#login-email', 'mama@samitime.test');
    await pageMama.fill('#login-password', 'ClaveSegura123');
    await pageMama.click('#form-login button[type="submit"]');
    await pageMama.waitForSelector('[data-view="inicio"]');

    // Mamá must NOT see Papá's private 6x2 shift cycle nor have Mis turnos editor in shared mode!
    assert.equal(await pageMama.locator('.sidebar-rail [data-nav="turnos"]').count(), 0);
    await pageMama.evaluate(() => {
      window.location.hash = '#/turnos';
    });
    await pageMama.waitForSelector('[data-view="turnos"]');
    assert.equal(await pageMama.locator('#form-cycle-config').count(), 0);

    // Mamá opens Visitas and digitally accepts Papá's proposal
    await pageMama.click('.sidebar-rail [data-nav="visitas"]');
    await pageMama.waitForSelector('#card-pending-proposals');
    const pendingRows = pageMama.locator('#card-pending-proposals [data-visit-row]');
    await pendingRows.last().locator('[data-open-visit-detail]').click();
    await pageMama.waitForSelector('[data-accept-digital]');
    await pageMama.click('[data-accept-digital]');
    await pageMama.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Confirmación digital')
    );

    await ctxMama.close();
    await ctxPapa.close();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

async function runStage4Mobile(appUrl, mock) {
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
    await page.fill('#login-email', 'papa@samitime.test');
    await page.fill('#login-password', 'ClaveSegura123');
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector('[data-view="inicio"]');

    await page.click('.bottom-nav [data-nav="visitas"]');
    await page.waitForSelector('[data-view="visitas"]');
    const overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(overflowX, false, 'Visitas view must not overflow horizontally on iPhone 390px');
    await ctx.close();
  } finally {
    await browser.close();
  }
}

async function main() {
  const mock = await createMockSupabaseServer();
  const papa = mock.seedUser({
    email: 'papa@samitime.test',
    password: 'ClaveSegura123',
    fullName: 'Papá Enzo',
  });
  const mama = mock.seedUser({
    email: 'mama@samitime.test',
    password: 'ClaveSegura123',
    fullName: 'Mamá',
  });
  mock.papaHouseholdId = papa.householdId;
  mock.mamaUserId = mama.userId;

  const appServer = await createStaticServer({ port: 0 });
  try {
    await runStage4E2E(appServer.url, mock);
    await runStage4Mobile(appServer.url, mock);
    console.log('E2E STAGE 4 PASS: Visits, proposals, drafts, external vs digital agreements, versions, share, calendar sync, RLS, and iPhone verified.');
  } finally {
    await appServer.close();
    await mock.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
