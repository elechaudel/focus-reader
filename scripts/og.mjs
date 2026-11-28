// The picture a shared link shows, site/public/og.jpg (1200 × 630): `pnpm og` builds the site, serves it, opens
// its /og/ page (site/src/pages/og.astro: the install command above the landing's monitor) in a browser, has the
// reader read a little in Flow so its settings fade, and saves what it sees. Run it again when the landing's
// monitor or the install block change; the picture is committed, so the site's build needs no browser.
// It uses the Chrome installed on the machine, as the browser tests do locally (OG_CHANNEL= for Playwright's own).
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'site/dist');
const out = join(root, 'site/public/og.jpg');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.jpg': 'image/jpeg' };

execFileSync('pnpm', ['site:build'], { cwd: root, stdio: 'inherit' });

// the built site, served from site/dist for the time of the picture
const server = createServer((req, res) => {
  let file = join(dist, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!file.startsWith(dist)) return res.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const { port } = server.address();

const channel = process.env.OG_CHANNEL ?? 'chrome';
const browser = await chromium.launch(channel ? { channel } : {});
try {
  // reduced motion: the monitor's own demo loop never starts, and the text moves without transitions
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto(`http://127.0.0.1:${port}/og/`);
  await page.waitForFunction(() => !!customElements.get('focus-reader'));
  await page.evaluate(() => document.fonts.ready);
  // the reader over the article, in Flow, a few lines in, reading: its labels and settings fade on Play
  await page.evaluate(async () => {
    document.querySelector('[data-launch]').click();
    const reader = document.querySelector('focus-reader');
    reader.setAttribute('view', 'flow');
    const seek = reader.shadowRoot.querySelector('[data-seek]');
    seek.value = '34';
    seek.dispatchEvent(new Event('input'));
    reader.play();
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: out, type: 'jpeg', quality: 90 });
  console.log(`og: ${out} (${Math.round(statSync(out).size / 1024)} kB)`);
} finally {
  await browser.close();
  server.close();
}
