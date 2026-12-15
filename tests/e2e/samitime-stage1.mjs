import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { createStaticServer } from '../../scripts/dev-server.mjs';
import { createMockSupabaseServer } from '../helpers/mock-supabase.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const playwrightPath = path.resolve(
  __dirname,
  '../../../.twa-toolchain/test-runner/node_modules/playwright'
);
const { chromium, webkit } = require(playwrightPath);

async function runDesktopAndAndroidSuite(appUrl, mock) {
  const browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
  });

  try {
    // 1. DESKTOP CHROMIUM (1280x800)
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await desktopCtx.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );

    const page = await desktopCtx.newPage();
    const consoleErrors = [];
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // Check HTTP security headers & PWA manifest/icons
    const homeRes = await page.goto(appUrl, { waitUntil: 'networkidle' });
    assert.equal(homeRes.status(), 200);
    assert.equal(homeRes.headers()['x-frame-options'], 'DENY');
    assert.equal(homeRes.headers()['x-content-type-options'], 'nosniff');

    const manifestRes = await page.request.get(`${appUrl}/manifest.json`);
    assert.equal(manifestRes.status(), 200);
    const iconRes = await page.request.get(`${appUrl}/icons/icon-192.png`);
    assert.equal(iconRes.status(), 200);

    // Verify Light theme is default with exact brand cream background (#F2EEE3 = rgb(242, 238, 227))
    const initialTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    assert.equal(initialTheme, 'light');
    const bgColor = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(bgColor, 'rgb(242, 238, 227)');

    // Invalid login shows translated error
    await page.fill('#login-email', 'camila@samitime.test');
    await page.fill('#login-password', 'wrong-pass');
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector('.alert-box.status-error');
    const errMsg = await page.textContent('.alert-box.status-error');
    assert.match(errMsg, /incorrectos/i);

    // Valid login
    await page.fill('#login-password', 'ClaveSegura123');
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector('[data-view="inicio"]');

    // Verify individual mode & reserved Sami character slot (without invented anime character)
    const homeText = await page.textContent('[data-view="inicio"]');
    assert.match(homeText, /Modo individual/i);
    assert.match(homeText, /Espacio reservado para Sami/i);
    const slotImages = await page.locator('#sami-character-slot img').count();
    assert.equal(slotImages, 0);

    // Verify session persistence across full page reload
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-view="inicio"]');
    const storedToken = await page.evaluate(() => {
      const raw = localStorage.getItem('samitime.auth.session');
      return raw ? JSON.parse(raw).access_token : null;
    });
    assert.ok(storedToken, 'Session must persist across reload');

    // Verify RLS isolation from browser session against Familia B
    const crossReadCount = await page.evaluate(
      async ({ url, key, token, otherHouseholdId }) => {
        const r = await fetch(`${url}/rest/v1/households?id=eq.${otherHouseholdId}`, {
          headers: { apikey: key, Authorization: `Bearer ${token}` },
        });
        const rows = await r.json();
        return rows.length;
      },
      {
        url: mock.url,
        key: mock.anonKey,
        token: storedToken,
        otherHouseholdId: mock.otherHouseholdId,
      }
    );
    assert.equal(crossReadCount, 0, 'Authenticated User A must get 0 rows for Household B');

    // Verify navigation across all 4 sections + empty states + Settings
    await page.click('.sidebar-rail [data-nav="calendario"]');
    await page.waitForSelector('[data-empty-module="calendario"]');

    await page.click('.sidebar-rail [data-nav="visitas"]');
    await page.waitForSelector('[data-empty-module="visitas"]');

    await page.click('.sidebar-rail [data-nav="turnos"]');
    await page.waitForSelector('[data-empty-module="turnos"]');

    await page.click('.sidebar-rail [data-nav="configuracion"]');
    await page.waitForSelector('[data-view="configuracion"]');

    // Verify Supabase connection test button inside Settings
    await page.click('#btn-test-supabase');
    await page.waitForFunction(() =>
      document.body.innerText.includes('Conexión activa con Supabase')
    );

    // Switch to Dark theme and confirm persistence on reload
    await page.click('#btn-theme-dark');
    await page.waitForFunction(
      () => document.documentElement.getAttribute('data-theme') === 'dark'
    );
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-view="configuracion"]');
    assert.equal(
      await page.evaluate(() => document.documentElement.getAttribute('data-theme')),
      'dark'
    );
    await page.click('#btn-theme-light');

    // Verify password recovery flow from auth screen after logout
    await page.click('#btn-logout');
    await page.waitForSelector('#form-login');
    const afterLogoutSession = await page.evaluate(() =>
      localStorage.getItem('samitime.auth.session') || sessionStorage.getItem('samitime.auth.session')
    );
    assert.equal(afterLogoutSession, null, 'Logout must clear stored tokens');

    // Reload after logout stays on auth screen
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('#form-login');

    // Test password recovery request
    await page.click('[data-auth-mode="recover"]');
    await page.fill('#recover-email', 'camila@samitime.test');
    await page.click('#form-recover button[type="submit"]');
    await page.waitForSelector('.alert-box.status-success');

    // Test recovery callback URL removes access_token from URL bar (simulating opening email link)
    await page.goto('about:blank');
    await page.goto(`${appUrl}/#access_token=${storedToken}&refresh_token=rt_1&expires_in=3600&type=recovery`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('#form-update-password');
    const currentHash = await page.evaluate(() => window.location.hash);
    assert.equal(currentHash.includes('access_token'), false);

    assert.deepEqual(consoleErrors, []);
    await desktopCtx.close();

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
    const androidPage = await androidCtx.newPage();
    await androidPage.goto(appUrl, { waitUntil: 'networkidle' });
    await androidPage.fill('#login-email', 'camila@samitime.test');
    await androidPage.fill('#login-password', 'ClaveSegura123');
    await androidPage.click('#form-login button[type="submit"]');
    await androidPage.waitForSelector('[data-view="inicio"]');

    const androidMetrics = await androidPage.evaluate(() => {
      const nav = document.querySelector('.bottom-nav');
      const buttons = [...document.querySelectorAll('.bottom-nav .nav-item')];
      return {
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        bottomNavVisible: nav ? getComputedStyle(nav).display !== 'none' : false,
        navCount: buttons.length,
        minNavHeight: Math.min(...buttons.map((b) => b.getBoundingClientRect().height)),
      };
    });
    assert.equal(androidMetrics.overflowX, false, 'Android mobile must not overflow horizontally');
    assert.equal(androidMetrics.bottomNavVisible, true);
    assert.equal(androidMetrics.navCount, 4);
    assert.ok(androidMetrics.minNavHeight >= 44);

    // Navigate using mobile bottom nav
    await androidPage.click('.bottom-nav [data-nav="visitas"]');
    await androidPage.waitForSelector('[data-empty-module="visitas"]');
    await androidCtx.close();
  } finally {
    await browser.close();
  }
}

async function runIphoneWebkitSuite(appUrl, mock) {
  const browser = await webkit.launch({ headless: true });
  try {
    const iosCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    });
    await iosCtx.addInitScript(
      ({ url, key }) => {
        window.__SAMITIME_CONFIG__ = { supabaseUrl: url, supabaseAnonKey: key };
      },
      { url: mock.url, key: mock.anonKey }
    );

    const page = await iosCtx.newPage();
    await page.goto(appUrl, { waitUntil: 'networkidle' });

    // Inputs on mobile must be >= 16px to prevent iOS Safari zoom
    const inputFontSize = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.getElementById('login-email')).fontSize)
    );
    assert.ok(inputFontSize >= 16, `Expected >= 16px input font on iOS, got ${inputFontSize}`);

    await page.fill('#login-email', 'camila@samitime.test');
    await page.fill('#login-password', 'ClaveSegura123');
    await page.click('#form-login button[type="submit"]');
    await page.waitForSelector('[data-view="inicio"]');

    const overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    assert.equal(overflowX, false, 'iPhone viewport must not overflow horizontally');

    // Open settings from topbar profile button and check iOS install guidance
    await page.click('#btn-open-settings');
    await page.waitForSelector('[data-view="configuracion"]');
    const iosGuideText = await page.textContent('[data-view="configuracion"]');
    assert.match(iosGuideText, /Agregar a inicio/i);

    await iosCtx.close();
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
    householdName: 'Mi espacio personal',
  });
  const familyB = mock.seedUser({
    email: 'familia.b@samitime.test',
    password: 'ClaveSegura123',
    fullName: 'Familia B',
    householdName: 'Hogar B',
  });
  mock.otherHouseholdId = familyB.householdId;

  const appServer = await createStaticServer({ port: 0 });
  try {
    await runDesktopAndAndroidSuite(appServer.url, mock);
    await runIphoneWebkitSuite(appServer.url, mock);
    console.log('E2E PASS: Desktop Chromium, Mobile Android, and Mobile iPhone WebKit verified.');
  } finally {
    await appServer.close();
    await mock.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
