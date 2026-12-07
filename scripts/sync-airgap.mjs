import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const commit = '15e33bdaeb99f5c0feb3fadc298d8d75a1602e38';
const root = fileURLToPath(new URL('../', import.meta.url));

export async function syncFiles(root, files, mode) {
  const destination = resolve(root, 'vendor/core');
  async function rejectSymlinks(target) {
    for (let path = target; path !== resolve(root); path = dirname(path)) {
      try {
        if ((await lstat(path)).isSymbolicLink()) throw new Error(`Unsafe vendored path: ${path}`);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
  async function safeTarget(path) {
    const target = resolve(destination, path);
    const inside = relative(destination, target);
    if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      throw new Error(`Unsafe vendored path: ${path}`);
    }
    await rejectSymlinks(target);
    return target;
  }
  await rejectSymlinks(destination);
  for (const path of files.keys()) await safeTarget(path);
  let entries = [];
  try {
    entries = await readdir(destination, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT' || mode !== '--write') throw error;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isFile()) throw new Error(`Unsafe vendored path: ${entry.name}`);
  }
  for (const [path, contents] of files) {
    const target = await safeTarget(path);
    if (mode === '--write') {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, contents);
    } else if (!(await readFile(target)).equals(contents)) {
      throw new Error(`Vendored source differs: ${path}`);
    }
  }
  for (const entry of entries.filter((entry) => entry.isFile())) {
    const path = relative(destination, join(entry.parentPath, entry.name)).split(sep).join('/');
    if (files.has(path)) continue;
    if (mode === '--check') throw new Error(`Unexpected vendored file: ${path}`);
    await unlink(await safeTarget(path));
  }
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.shift();
  if (!['--check', '--write'].includes(mode) || args.length !== 2 || args[0] !== '--core') {
    throw new Error('Usage: node scripts/sync-airgap.mjs --check|--write --core /path/to/core');
  }
  const core = resolve(args[1]);
  const git = (...arguments_) => execFileSync('git', ['-C', core, ...arguments_], { maxBuffer: 8 * 1024 * 1024 });
  if (git('rev-parse', `${commit}^{commit}`).toString().trim() !== commit) {
    throw new Error('Pinned source commit is unavailable.');
  }
  const paths = new Set(git('ls-tree', '-r', '--name-only', commit).toString().trim().split('\n'));
  const files = new Map();
  const inputs = {};
  function copy(path) {
    if (files.has(path)) return;
    const contents = git('show', `${commit}:${path}`);
    inputs[path] = createHash('sha256').update(contents).digest('hex');
    files.set(path, contents);
    if (!path.endsWith('.ts')) return;
    for (const { fileName } of ts.preProcessFile(contents.toString(), true, true).importedFiles) {
      if (!fileName.startsWith('.')) continue;
      const target = posix.join(posix.dirname(path), fileName);
      const dependency = [target, `${target}.ts`, `${target}/index.ts`].find((candidate) => paths.has(candidate));
      if (!dependency) throw new Error(`Missing relative import: ${path}: ${fileName}`);
      copy(dependency);
    }
  }
  for (const path of paths) {
    if (path.startsWith('airgap/')) copy(path);
  }
  copy('LICENSE');
  files.set('manifest.json', Buffer.from(`${JSON.stringify({ commit, inputs }, null, 2)}\n`));
  await syncFiles(root, files, mode);
  console.log(`${mode === '--check' ? 'Checked' : 'Synced'} ${files.size} files against ${commit}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
