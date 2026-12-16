import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(buf.subarray(0, 8).equals(sig), true, `${path.basename(filePath)} must be a valid PNG`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

test('PWA manifest, icons, service worker, and Cloudflare _headers are valid and secure', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.name, 'SamiTime');
  assert.equal(manifest.theme_color, '#0B1528');
  assert.equal(manifest.background_color, '#F4F7FB');
  assert.equal(manifest.display, 'standalone');

  assert.deepEqual(readPngSize(path.join(ROOT, 'icons/icon-180.png')), { width: 180, height: 180 });
  assert.deepEqual(readPngSize(path.join(ROOT, 'icons/icon-192.png')), { width: 192, height: 192 });
  assert.deepEqual(readPngSize(path.join(ROOT, 'icons/icon-512.png')), { width: 512, height: 512 });
  assert.deepEqual(readPngSize(path.join(ROOT, 'icons/icon-maskable-512.png')), { width: 512, height: 512 });

  // Verify every asset listed in sw.js exists on disk
  const swText = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const match = swText.match(/APP_SHELL_ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(match, 'APP_SHELL_ASSETS array missing in sw.js');
  const paths = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(paths.length >= 10);
  for (const rel of paths) {
    const diskPath = rel === '/' ? path.join(ROOT, 'index.html') : path.join(ROOT, rel.replace(/^\//, ''));
    assert.equal(fs.existsSync(diskPath), true, `Missing SW cached asset: ${rel}`);
  }

  // Verify Cloudflare _headers
  const headers = fs.readFileSync(path.join(ROOT, '_headers'), 'utf8');
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headers, /X-Frame-Options:\s*DENY/);
  assert.match(headers, /Content-Security-Policy:/);
  assert.match(headers, /\/sw\.js[\s\S]*Cache-Control:\s*no-cache, no-store, must-revalidate/);

  // Ensure no hardcoded JWTs or secret Supabase keys exist in src/
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        const content = fs.readFileSync(full, 'utf8');
        assert.equal(/sb_secret_[A-Za-z0-9_-]+/.test(content), false, `Forbidden secret key in ${full}`);
        assert.equal(/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/.test(content), false, `Hardcoded JWT in ${full}`);
      }
    }
  };
  walk(path.join(ROOT, 'src'));
});
