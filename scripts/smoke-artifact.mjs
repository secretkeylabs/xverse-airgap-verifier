import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const artifact = new URL('../dist/index.html', import.meta.url).href;
const vectors = JSON.parse(await readFile(new URL('../vendor/core/airgap/vectors.json', import.meta.url), 'utf8'));
const vector = vectors.valid.find(({ id }) => id === 'invokeV3-sepolia');
const qrImage = await readFile(new URL('../tests/fixtures/invokeV3-sepolia.png', import.meta.url));
const browser = await chromium.launch({ headless: true });

try {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  const requests = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  context.on('request', (request) => { if (request.url() !== artifact) requests.push(request.url()); });
  page.on('websocket', (socket) => requests.push(socket.url()));

  // Feed a known QR through the real camera decoder without a physical camera.
  await page.addInitScript(async (imageBase64) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 800;
      const drawing = canvas.getContext('2d');
      drawing.fillStyle = 'white';
      drawing.fillRect(0, 0, canvas.width, canvas.height);
      const image = new Image();
      image.src = `data:image/png;base64,${imageBase64}`;
      await image.decode();
      window.showTestQR = () => drawing.drawImage(image, 0, 0, canvas.width, canvas.height);
      const stream = canvas.captureStream(10);
      const deadline = Date.now() + 10_000;
      const timer = setInterval(() => {
        if (stream.getVideoTracks()[0].readyState === 'ended' || Date.now() >= deadline) clearInterval(timer);
        else drawing.fillRect(0, 0, 1, 1);
      }, 100);
      return stream;
    };
  }, qrImage.toString('base64'));

  async function assertStorageEmpty() {
    assert.deepEqual(await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      databases: await indexedDB.databases(),
      caches: typeof caches === 'undefined' ? [] : await caches.keys(),
    })), { local: 0, session: 0, databases: [], caches: [] });
    assert.deepEqual(await context.cookies(), []);
  }

  await page.goto(artifact);
  await page.waitForSelector('#screen[data-camera-state="scanning"]');
  assert.equal(await page.locator('h1').textContent(), 'Xverse Verifier');
  assert.equal(await page.locator('h2').textContent(), 'Scan QR Code');
  assert.equal(await page.locator('#connection').textContent(), 'Offline (as reported by this browser)');
  assert.equal(await page.locator('#connection').evaluate((node) => node.firstChild.textContent), 'Offline');
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(await page.locator('#version').textContent(), `Version ${version}`);
  assert.ok((await page.locator('.safety-note').textContent()).includes('This page holds no keys and never asks for a seed phrase. It makes no network requests.'));
  assert.equal(await page.locator('input, textarea, form').count(), 0);
  await assertStorageEmpty();

  await page.evaluate(() => window.showTestQR());
  await page.waitForSelector('.hash-grid');
  const hash = (await page.locator('.hash-grid li').allTextContents()).join('');
  assert.equal(hash, vector.expectedHash.slice(2).toUpperCase());
  await assertStorageEmpty();
  await page.getByRole('tab', { name: 'Raw data', exact: true }).click();
  assert.ok((await page.locator('#scan-result pre').textContent()).includes('invokeV3'));
  await page.getByRole('tab', { name: 'Structured', exact: true }).click();
  assert.equal((await page.locator('.hash-grid li').allTextContents()).join(''), hash);

  await context.setOffline(false);
  await page.waitForFunction(() => document.querySelector('#connection')?.firstChild?.textContent === 'Online');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Scan another', exact: true }).click();
  await page.waitForSelector('#screen[data-camera-state="scanning"]');
  assert.equal(await page.locator('.hash-grid, #scan-result').count(), 0);
  await page.evaluate(() => window.showTestQR());
  await page.waitForSelector('.hash-grid');
  await page.reload();
  await page.waitForSelector('#screen[data-camera-state="scanning"]');
  assert.equal(await page.locator('.hash-grid, #scan-result').count(), 0);
  await assertStorageEmpty();
  assert.deepEqual(requests, [], 'The artifact requested an external resource');
  assert.deepEqual(errors, [], 'The artifact logged browser errors');
  console.info(`Offline file smoke passed in Chromium ${browser.version()}: QR hash matches, zero network requests, zero console errors, empty storage after scan/reload.`);
} finally {
  await browser.close();
}
