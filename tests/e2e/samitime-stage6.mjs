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

async function runStage6E2E(appUrl, mock) {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const todayStr = toLocalDateString();
  const visitDate = addDays(todayStr, 2);

  try {
    // 1. PAPÁ configures cycle, creates visit, enables Compartida & generates invitation
    const ctxPapa = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxPapa.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pagePapa = await ctxPapa.newPage();
    const errors = [];
    pagePapa.on('pageerror', (e) => errors.push(e.message));
    pagePapa.on('dialog', (d) => d.accept());

    await pagePapa.goto(appUrl, { waitUntil: 'networkidle' });
    await pagePapa.fill('#login-email', 'papa@samitime.test');
    await pagePapa.fill('#login-password', 'ClaveSegura123');
    await pagePapa.click('#form-login button[type="submit"]');
    await pagePapa.waitForSelector('[data-view="inicio"]');

    // Configure private shifts + share availability only
    await pagePapa.click('.sidebar-rail [data-nav="turnos"]');
    await pagePapa.waitForSelector('#monthly-shift-planner');
    await pagePapa.click('details.manual-quick-6x2 summary');
    await pagePapa.selectOption('#quick-start-day', String(Number(todayStr.slice(8, 10))));
    await pagePapa.click('#btn-apply-quick-6x2');
    await pagePapa.click('#btn-save-manual-month');
    await pagePapa.waitForFunction(() => document.getElementById('planner-unsaved-badge') === null);

    // Create a visit proposal
    await pagePapa.click('.sidebar-rail [data-nav="visitas"]');
    await pagePapa.waitForSelector('[data-view="visitas"]');
    await pagePapa.click('#btn-new-proposal');
    await pagePapa.fill('#visit-date', visitDate);
    await pagePapa.fill('#visit-start', '10:00');
    await pagePapa.fill('#visit-end', '18:00');
    await pagePapa.click('button[data-submit-kind="send"]');
    await pagePapa.waitForSelector('#card-pending-proposals [data-visit-row]');

    // Open Configuración -> select B. Compartida -> opt into availability_only -> invite Mamá
    await pagePapa.click('.sidebar-rail [data-nav="configuracion"]');
    await pagePapa.waitForSelector('#card-samitime-mode');
    assert.match(await pagePapa.textContent('#card-samitime-mode'), /Individual activa/);

    await pagePapa.selectOption('#select-shift-sharing', 'availability_only');
    await pagePapa.click('#form-shift-privacy button[type="submit"]');

    await pagePapa.click('#btn-mode-shared');
    await pagePapa.waitForSelector('#form-create-invitation');
    await pagePapa.fill('#invite-email', 'mama@samitime.test');
    await pagePapa.click('#form-create-invitation button[type="submit"]');
    await pagePapa.waitForSelector('#generated-invite-link');
    const inviteLink = await pagePapa.inputValue('#generated-invite-link');
    const invitePath = new URL(inviteLink).search;

    // 2. OTRO USUARIO (wrong email) opens invite link -> blocked from accepting!
    const ctxOtro = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxOtro.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pageOtro = await ctxOtro.newPage();
    await pageOtro.goto(`${appUrl}/${invitePath}`, { waitUntil: 'networkidle' });
    await pageOtro.fill('#login-email', 'otro@samitime.test');
    await pageOtro.fill('#login-password', 'ClaveSegura123');
    await pageOtro.click('#form-login button[type="submit"]');
    await pageOtro.waitForSelector('#invite-response-backdrop');
    assert.equal(await pageOtro.locator('#btn-accept-invite').count(), 0);
    assert.match(await pageOtro.textContent('#invite-response-backdrop'), /pertenece únicamente/i);
    await ctxOtro.close();

    // 3. MAMÁ opens invite link -> accepts -> shares household, accepts visit digitally, cannot see Papá's shift hours
    const ctxMama = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxMama.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pageMama = await ctxMama.newPage();
    await pageMama.goto(`${appUrl}/${invitePath}`, { waitUntil: 'networkidle' });
    await pageMama.fill('#login-email', 'mama@samitime.test');
    await pageMama.fill('#login-password', 'ClaveSegura123');
    await pageMama.click('#form-login button[type="submit"]');
    await pageMama.waitForSelector('#btn-accept-invite');
    await pageMama.click('#btn-accept-invite');
    await pageMama.waitForFunction(() =>
      document.querySelector('[data-view="inicio"]')?.innerText.includes('Modo compartido')
    );

    // Mamá checks Calendario -> sees availability summary ("Disponible" / "No disponible") and ZERO shift hours ("07:00–15:00" never shown!)
    await pageMama.click('.sidebar-rail [data-nav="calendario"]');
    await pageMama.waitForSelector('.calendar-grid');
    const calTextMama = await pageMama.textContent('[data-view="calendario"]');
    assert.equal(calTextMama.includes('07:00–15:00'), false);
    assert.equal(calTextMama.includes('23:00–07:00'), false);

    // Mamá accepts Papá's visit proposal digitally
    await pageMama.click('.sidebar-rail [data-nav="visitas"]');
    await pageMama.waitForSelector('#card-pending-proposals [data-visit-row]');
    await pageMama.click('#card-pending-proposals [data-open-visit-detail]');
    await pageMama.waitForSelector('[data-accept-digital]');
    await pageMama.click('[data-accept-digital]');
    await pageMama.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Confirmación digital')
    );
    await pageMama.click('#btn-close-visit-detail');

    // Reusing the same invite link fails!
    await pageMama.goto(`${appUrl}/${invitePath}`, { waitUntil: 'networkidle' });
    await pageMama.waitForSelector('#invite-response-backdrop');
    assert.equal(await pageMama.locator('#btn-accept-invite').count(), 0);
    await pageMama.click('#btn-dismiss-invite');

    // 4. PAPÁ reloads Configuración -> sees Modo compartido activo -> switches back to Modo individual -> history preserved!
    await pagePapa.reload({ waitUntil: 'networkidle' });
    await pagePapa.click('.sidebar-rail [data-nav="configuracion"]');
    await pagePapa.waitForSelector('#btn-switch-individual');
    assert.match(await pagePapa.textContent('#card-members-management'), /Mamá/);
    await pagePapa.click('#btn-switch-individual');
    await pagePapa.waitForFunction(() =>
      document.querySelector('#card-samitime-mode')?.innerText.includes('Individual activa')
    );

    // Papá still has confirmed visit history intact!
    await pagePapa.click('.sidebar-rail [data-nav="visitas"]');
    await pagePapa.waitForSelector('#card-next-confirmed-visit');
    assert.match(await pagePapa.textContent('#card-next-confirmed-visit'), /Confirmación digital/);

    // Mamá loses access upon reload!
    await pageMama.reload({ waitUntil: 'networkidle' });
    await pageMama.click('.sidebar-rail [data-nav="visitas"]');
    await pageMama.waitForSelector('#card-next-confirmed-visit');
    assert.match(await pageMama.textContent('#card-next-confirmed-visit'), /Sin confirmar aún/);

    await ctxMama.close();
    await ctxPapa.close();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

async function runStage6Mobile(appUrl, mock) {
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

    await page.click('#btn-open-settings');
    await page.waitForSelector('#card-samitime-mode');
    await page.click('#btn-mode-shared');
    await page.waitForSelector('#card-members-management');
    const overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(overflowX, false, 'Shared mode settings must not overflow on iPhone 390px');
    await ctx.close();
  } finally {
    await browser.close();
  }
}

async function main() {
  const mock = await createMockSupabaseServer();
  mock.seedUser({ email: 'papa@samitime.test', password: 'ClaveSegura123', fullName: 'Papá Enzo' });
  mock.seedUser({ email: 'mama@samitime.test', password: 'ClaveSegura123', fullName: 'Mamá' });
  mock.seedUser({ email: 'otro@samitime.test', password: 'ClaveSegura123', fullName: 'Intruso' });

  const appServer = await createStaticServer({ port: 0 });
  try {
    await runStage6E2E(appServer.url, mock);
    await runStage6Mobile(appServer.url, mock);
    console.log('E2E STAGE 6 PASS: Individual & Shared mode, invitations, token security, shift privacy, revocation, history preservation, and iPhone verified.');
  } finally {
    await appServer.close();
    await mock.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
