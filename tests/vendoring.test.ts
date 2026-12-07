import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const script = resolve('scripts/sync-airgap.mjs');
const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'verifier-vendor-'));
  temporary.push(root);
  const destination = join(root, 'vendor/core');
  await mkdir(join(destination, 'old'), { recursive: true });
  await writeFile(join(destination, 'old/stale.ts'), 'stale');
  await writeFile(join(root, 'vendor/keep.txt'), 'outside');
  return { root, destination };
}

it('rejects stale files in check mode, removes them in write mode, and then passes check', async () => {
  const { syncFiles } = await import(script);
  const { root, destination } = await fixture();
  const expected = new Map([['current.ts', Buffer.from('current')]]);
  await writeFile(join(destination, 'current.ts'), 'current');
  await expect(syncFiles(root, expected, '--check')).rejects.toThrow('Unexpected vendored file');
  expect(await readFile(join(destination, 'old/stale.ts'), 'utf8')).toBe('stale');
  await syncFiles(root, expected, '--write');
  await expect(readFile(join(destination, 'old/stale.ts'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readFile(join(root, 'vendor/keep.txt'), 'utf8')).toBe('outside');
  expect(await readFile(join(destination, 'current.ts'), 'utf8')).toBe('current');
  await syncFiles(root, expected, '--check');
  await writeFile(join(destination, 'current.ts'), 'changed');
  await expect(syncFiles(root, expected, '--check')).rejects.toThrow('Vendored source differs');
});

it('rejects paths outside vendor/core before writing or deleting', async () => {
  const { syncFiles } = await import(script);
  const { root, destination } = await fixture();
  await expect(syncFiles(root, new Map([['../keep.txt', Buffer.from('changed')]]), '--write'))
    .rejects.toThrow('Unsafe vendored path');
  expect(await readFile(join(root, 'vendor/keep.txt'), 'utf8')).toBe('outside');
  expect(await readFile(join(destination, 'old/stale.ts'), 'utf8')).toBe('stale');
});

it.each(['vendor', 'vendor/core', 'vendor/core/linked'])('rejects a symlink at %s without touching its target', async (path) => {
  const { syncFiles } = await import(script);
  const root = await mkdtemp(join(tmpdir(), 'verifier-vendor-link-'));
  temporary.push(root);
  const outside = join(root, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'keep.txt'), 'outside');
  await mkdir(join(root, path, '..'), { recursive: true });
  await symlink(outside, join(root, path));
  await expect(syncFiles(root, new Map([['current.ts', Buffer.from('current')]]), '--write'))
    .rejects.toThrow('Unsafe vendored path');
  expect(await readFile(join(outside, 'keep.txt'), 'utf8')).toBe('outside');
  await expect(readFile(join(outside, 'current.ts'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('records whole-file input hashes for every vendored source and license', async () => {
  const destination = resolve('vendor/core');
  const manifest = JSON.parse(await readFile(join(destination, 'manifest.json'), 'utf8'));
  expect(manifest.commit).toBe('fce0cde8a6909b2bb65f4ec6d3b31b964529a481');
  for (const [path, hash] of Object.entries(manifest.inputs)) {
    expect(createHash('sha256').update(await readFile(join(destination, path))).digest('hex'), path).toBe(hash);
  }
});
