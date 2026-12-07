import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import { build, createServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Allows modest headroom for the single offline file while catching accidental dependencies.
const ARTIFACT_BYTE_BUDGET = 450_000;

function expectWithinBudget(artifact: Uint8Array) {
  expect(artifact.byteLength).toBeLessThanOrEqual(ARTIFACT_BYTE_BUDGET);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const configFile = join(root, 'vite.config.ts');
let temporary: string;
let outputs: string[][];
let artifacts: Buffer[];
const window = new Window({ settings: { enableJavaScriptEvaluation: false } });

beforeAll(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'verifier-release-'));
  artifacts = [];
  outputs = [];
  for (const directory of ['first', 'second']) {
    const outDir = join(temporary, directory);
    await build({ root, configFile, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
    const files = await readdir(outDir, { recursive: true });
    outputs.push(files);
    artifacts.push(files.includes('index.html') ? await readFile(join(outDir, 'index.html')) : Buffer.alloc(0));
  }
  window.document.write(artifacts[0].toString());
}, 60_000);

afterAll(async () => {
  await window.happyDOM.close();
  if (temporary) await rm(temporary, { recursive: true, force: true });
});

describe('downloadable verifier', () => {
  it('vendors the complete license from the pinned core commit and records its input hash', async () => {
    const license = await readFile(join(root, 'vendor/core/LICENSE'));
    const manifest = JSON.parse(await readFile(join(root, 'vendor/core/manifest.json'), 'utf8'));
    const expectedHash = 'd13f7def8dfbcdb87f4136b0e725c1561993a822784c79ca407080ec58069b82';
    expect(createHash('sha256').update(license).digest('hex')).toBe(expectedHash);
    expect(manifest.inputs.LICENSE).toBe(expectedHash);
  });

  it('ships the complete browser application in one HTML file', () => {
    expect(outputs).toEqual([['index.html'], ['index.html']]);
    expect(window.document.querySelector('#screen')).not.toBeNull();
    expect(window.document.querySelector('script')?.textContent?.length).toBeGreaterThan(1_000);
    expect(window.document.querySelector('style')?.textContent).toContain('.hash-grid');
  });

  it('keeps the HTML within the documented 450,000-byte budget', () => {
    for (const artifact of artifacts) expectWithinBudget(artifact);
    expect(() => expectWithinBudget(new Uint8Array(ARTIFACT_BYTE_BUDGET + 1))).toThrow();
  });

  it('loads its scripts, styles, images and fonts without another file or server', () => {
    expect(artifacts[0].length).toBeGreaterThan(1_000);
    expect(window.document.querySelectorAll('script[src], link, base, iframe, object, embed')).toHaveLength(0);
    for (const node of window.document.querySelectorAll('[src], [srcset], [href], [poster], [data], [action]')) {
      for (const attribute of ['src', 'srcset', 'href', 'poster', 'data', 'action']) {
        const value = node.getAttribute(attribute);
        if (value !== null) expect(value).toMatch(/^(?:data:|blob:|#)/);
      }
    }
    for (const style of window.document.querySelectorAll('style, [style]')) {
      const css = style.tagName === 'STYLE' ? style.textContent : style.getAttribute('style')!;
      expect(css).not.toMatch(/@import\b/i);
      for (const [, url] of css.matchAll(/url\(\s*['"]?([^'"\s)]+)/gi)) {
        expect(url).toMatch(/^(?:data:|blob:|#)/);
      }
    }
  });

  it('blocks network destinations with a policy before any executable content', () => {
    const policies = window.document.querySelectorAll('meta[http-equiv="Content-Security-Policy"]');
    expect(policies).toHaveLength(1);
    const policy = policies[0]?.getAttribute('content') ?? '';
    const directives = Object.fromEntries(policy.split(';').filter((part) => part.trim()).map((part) => {
      const [directive, ...sources] = part.trim().split(/\s+/);
      return [directive, sources];
    }));
    expect(directives).toEqual({
      'default-src': ["'none'"],
      'script-src': ["'unsafe-inline'"],
      'style-src': ["'unsafe-inline'"],
      'connect-src': ["'none'"],
      'font-src': ["'none'"],
      'img-src': ['data:', 'blob:'],
      'media-src': ['blob:'],
      'worker-src': ["'none'"],
      'object-src': ["'none'"],
      'base-uri': ["'none'"],
      'form-action': ["'none'"],
    });
    const html = artifacts[0].toString();
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script'));
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<style'));
  });

  it('produces the same SHA-256 when built twice from the same inputs', () => {
    expect(artifacts[0].length).toBeGreaterThan(1_000);
    const hashes = artifacts.map((artifact) => createHash('sha256').update(artifact).digest('hex'));
    expect(hashes[0]).toBe(hashes[1]);
    console.info(`Reproducible HTML SHA-256: ${hashes[0]}`);
  });

  it('keeps the release policy out of the development server', async () => {
    const server = await createServer({ root, configFile, server: { middlewareMode: true, ws: false, watch: null } });
    try {
      const html = await server.transformIndexHtml('/', await readFile(join(root, 'index.html'), 'utf8'));
      expect(html).not.toContain('Content-Security-Policy');
      expect(html).toContain('/@vite/client');
    } finally {
      await server.close();
    }
  });
});
