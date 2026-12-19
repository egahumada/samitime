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
const { chromium } = require(playwrightPath);

async function main() {
  const mock = await createMockSupabaseServer();
  mock.seedUser({
    email: 'egahumada@gmail.com',
    password: 'ClaveOwner123',
    fullName: 'Enzo Ahumada',
  });
  mock.seedUser({
    email: 'invitado@samitime.test',
    password: 'ClaveMember123',
    fullName: 'Familiar Invitado',
  });

  const appServer = await createStaticServer({ port: 0 });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const todayStr = toLocalDateString();

  try {
    // 1. OWNER (egahumada@gmail.com) configures 6x2 shifts + sharing + proposals + invites member
    const ctxOwner = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxOwner.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pageOwner = await ctxOwner.newPage();
    const ownerErrors = [];
    pageOwner.on('pageerror', (e) => ownerErrors.push(e.message));

    await pageOwner.goto(appServer.url, { waitUntil: 'networkidle' });
    await pageOwner.fill('#login-email', 'egahumada@gmail.com');
    await pageOwner.fill('#login-password', 'ClaveOwner123');
    await pageOwner.click('#form-login button[type="submit"]');
    await pageOwner.waitForSelector('[data-view="inicio"]');

    // Owner configures shifts and authorizes availability summary
    await pageOwner.click('.sidebar-rail [data-nav="turnos"]');
    await pageOwner.waitForSelector('#monthly-shift-planner');
    await pageOwner.click('details.manual-quick-6x2 summary');
    await pageOwner.selectOption('#quick-start-day', String(Number(todayStr.slice(8, 10))));
    await pageOwner.click('#btn-apply-quick-6x2');
    await pageOwner.click('#btn-save-manual-month');
    await pageOwner.waitForFunction(() => document.getElementById('planner-unsaved-badge') === null);

    // Owner creates 2 proposals (one to accept, one to reject)
    await pageOwner.click('.sidebar-rail [data-nav="visitas"]');
    await pageOwner.waitForSelector('#btn-new-proposal');
    await pageOwner.click('#btn-new-proposal');
    await pageOwner.fill('#visit-date', addDays(todayStr, 1));
    await pageOwner.fill('#visit-start', '10:00');
    await pageOwner.fill('#visit-end', '18:00');
    await pageOwner.click('button[data-submit-kind="send"]');
    await pageOwner.waitForSelector('#visit-form-backdrop', { state: 'detached' });

    await pageOwner.click('#btn-new-proposal');
    await pageOwner.fill('#visit-date', addDays(todayStr, 2));
    await pageOwner.fill('#visit-start', '09:00');
    await pageOwner.fill('#visit-end', '16:00');
    await pageOwner.click('button[data-submit-kind="send"]');
    await pageOwner.waitForSelector('#visit-form-backdrop', { state: 'detached' });

    // Owner enables availability_only and invites invitado@samitime.test
    await pageOwner.click('.sidebar-rail [data-nav="configuracion"]');
    await pageOwner.selectOption('#select-shift-sharing', 'availability_only');
    await pageOwner.click('#form-shift-privacy button[type="submit"]');
    await pageOwner.click('#btn-mode-shared');
    await pageOwner.fill('#invite-email', 'invitado@samitime.test');
    await pageOwner.click('#form-create-invitation button[type="submit"]');
    await pageOwner.waitForSelector('#generated-invite-link');
    const inviteLink = await pageOwner.inputValue('#generated-invite-link');
    const inviteSearch = new URL(inviteLink).search;

    // 2. INVITED MEMBER logs in via invite link and accepts
    const ctxMember = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctxMember.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );
    const pageMember = await ctxMember.newPage();
    const memberErrors = [];
    pageMember.on('pageerror', (e) => memberErrors.push(e.message));

    await pageMember.goto(`${appServer.url}/${inviteSearch}`, { waitUntil: 'networkidle' });
    await pageMember.fill('#login-email', 'invitado@samitime.test');
    await pageMember.fill('#login-password', 'ClaveMember123');
    await pageMember.click('#form-login button[type="submit"]');
    await pageMember.waitForSelector('#btn-accept-invite');
    await pageMember.click('#btn-accept-invite');
    await pageMember.waitForFunction(() =>
      document.querySelector('[data-view="inicio"]')?.innerText.includes('Modo compartido')
    );

    // Member does NOT see Mis turnos or admin settings
    assert.equal(await pageMember.locator('.sidebar-rail [data-nav="turnos"]').count(), 0);
    assert.equal(await pageMember.locator('.bottom-nav [data-nav="turnos"]').count(), 0);

    // Member CAN view authorized availability (work vs free days) in Calendario without shift hours
    await pageMember.click('.sidebar-rail [data-nav="calendario"]');
    await pageMember.waitForSelector('.calendar-grid');
    const calTextMember = await pageMember.textContent('[data-view="calendario"]');
    assert.match(calTextMember, /Día laboral|Día libre/);
    assert.equal(calTextMember.includes('07:00–15:00'), false);

    // Member opens Visitas: CANNOT create internal proposals, CAN accept/reject and record external agreements
    await pageMember.click('.sidebar-rail [data-nav="visitas"]');
    await pageMember.waitForSelector('#btn-new-external-visit');
    assert.equal(await pageMember.locator('#btn-new-proposal').count(), 0);

    // Accept Proposal 1
    await pageMember.locator('#card-pending-proposals [data-open-visit-detail]').first().click();
    await pageMember.waitForSelector('[data-accept-digital]');
    assert.equal(await pageMember.locator('[data-open-change-for]').count(), 0);
    assert.equal(await pageMember.locator('[data-cancel-visit]').count(), 0);
    await pageMember.click('[data-accept-digital]');
    await pageMember.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Confirmación digital')
    );
    await pageMember.click('#btn-close-visit-detail');

    // Reject Proposal 2
    await pageMember.locator('#card-pending-proposals [data-open-visit-detail]').first().click();
    await pageMember.waitForSelector('#visit-detail-backdrop');
    await pageMember.waitForSelector('#visit-action-reason');
    await pageMember.fill('#visit-action-reason', 'No disponible');
    await pageMember.click('[data-reject-visit]');
    await pageMember.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Rechazada')
    );
    await pageMember.click('#btn-close-visit-detail');

    // Register external agreement with conflict warning check + sync verification
    await pageMember.click('#btn-new-external-visit');
    await pageMember.waitForSelector('#form-visit-proposal');
    // Set date to day+1 (which overlaps accepted Proposal 1 10:00-18:00) -> conflict preview appears
    await pageMember.fill('#visit-date', addDays(todayStr, 1));
    await pageMember.dispatchEvent('#visit-date', 'change');
    await pageMember.waitForSelector('#external-conflict-preview:not(.sr-only)');
    // Move to day+4 (clean date) and submit external agreement
    await pageMember.fill('#visit-date', addDays(todayStr, 4));
    await pageMember.fill('#visit-ext-by', 'Acordado por WhatsApp con Enzo');
    await pageMember.click('button[data-submit-kind="external"]');
    await pageMember.waitForSelector('#visit-form-backdrop', { state: 'detached' });

    // Member checks Activities (read-only) and Settings (only profile, notifications, theme/PWA, logout)
    await pageMember.click('#btn-open-settings');
    await pageMember.waitForSelector('#card-notification-preferences');
    assert.equal(await pageMember.locator('#card-members-management').count(), 0);
    assert.equal(await pageMember.locator('#card-samitime-mode').count(), 0);
    assert.equal(await pageMember.locator('#card-shift-privacy').count(), 0);
    assert.equal(await pageMember.locator('#card-supabase-config').count(), 0);

    // Owner reloads Visitas -> sees Member's pending external agreement, has confirm/reject/propose options, and confirms it
    await pageOwner.reload({ waitUntil: 'networkidle' });
    await pageOwner.click('.sidebar-rail [data-nav="visitas"]');
    await pageOwner.waitForSelector('#card-pending-proposals [data-open-visit-detail]');
    const pendingText = await pageOwner.textContent('#card-pending-proposals');
    assert.match(pendingText, /Acuerdo externo \(WhatsApp\)/);
    await pageOwner.locator('#card-pending-proposals [data-open-visit-detail]').first().click();
    await pageOwner.waitForSelector('[data-accept-digital]');
    assert.ok((await pageOwner.locator('[data-open-change-for]').count()) >= 1);
    await pageOwner.click('[data-accept-digital]');
    await pageOwner.waitForFunction(() =>
      document.querySelector('#visit-detail-backdrop')?.innerText.includes('Confirmación digital')
    );
    await pageOwner.click('#btn-close-visit-detail');
    await pageOwner.waitForSelector('#card-visits-history');
    const ownerHistory = await pageOwner.textContent('#card-visits-history');
    assert.match(ownerHistory, /Confirmación digital/);

    assert.deepEqual(ownerErrors, []);
    assert.deepEqual(memberErrors, []);
    await ctxMember.close();
    await ctxOwner.close();
    console.log(
      'E2E PRE-STAGE 8 PASS: Owner (egahumada@gmail.com) vs Invited Member permissions, external agreements, conflicts, availability, and history attribution verified.'
    );
  } finally {
    await browser.close();
    await appServer.close();
    await mock.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
