import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const commit = 'f3e8325fc9560270b0eefcc942e1d677c50a7542';
const root = fileURLToPath(new URL('../', import.meta.url));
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
const files = new Map();
const inputs = {};
const source = (path) => {
  const contents = git('show', `${commit}:${path}`);
  inputs[path] = createHash('sha256').update(contents).digest('hex');
  return contents;
};
const copy = (path) => files.set(path, source(path));
const extract = (path, imports, names) => {
  const text = source(path).toString();
  const parsed = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const declarations = new Map();
  for (const statement of parsed.statements) {
    const name = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations[0]?.name.getText(parsed)
      : statement.name?.getText(parsed);
    if (name) declarations.set(name, statement.getText(parsed));
  }
  const selected = names.map((name) => {
    if (!declarations.has(name)) throw new Error(`Missing declaration ${path}:${name}`);
    return declarations.get(name);
  });
  files.set(path, Buffer.from(`${imports}\n\n${selected.join('\n\n')}\n`));
};

for (const path of git('ls-tree', '-r', '--name-only', commit, '--', 'airgap').toString().trim().split('\n')) {
  if (path.endsWith('.ts') || path.endsWith('.json')) copy(path);
}
copy('privacy/vault/vaultViewingKeyMessage.ts');
copy('starknet/snip12Domain.ts');
extract('starknet/feltCompare.ts', '', ['feltValue']);
extract('starknet/multisig.ts', "import { constants, ec, encode } from 'starknet';", [
  'StarknetPublicKey', 'parseInteger', 'publicKeyValue', 'normalizeStarknetPublicKey',
]);
extract('starknet/outsideExecution.ts', [
  "import { encode, num, OutsideExecutionTypesV1, OutsideExecutionTypesV2, type Call, type TypedData } from 'starknet';",
  "import { feltValue } from './feltCompare';",
].join('\n'), [
  'OutsideExecutionShapeError', 'fail', 'OutsideExecutionRevision', 'ParsedOutsideExecution', 'U128_MAX',
  'FIELD_PRIME', 'TypeMember', 'freezeSchema', 'SCHEMAS', 'OUTSIDE_EXECUTION_DOMAIN_NAME', 'isRecord',
  'sameMembers', 'matchRevision', 'requireFelt', 'requireExactKeys', 'isHashableChainId', 'requireLength',
  'HEX_STRING', 'requireHexSelector', 'parseOutsideExecutionTypedData',
]);
extract('privacy/vault/memberEncryptionKey.ts', [
  "import { shortString } from 'starknet';",
  "import { matchesSnip12DomainOrPrimaryType } from '../../starknet/snip12Domain';",
].join('\n'), [
  'VAULT_MEMBER_ENCRYPTION_KEY_DOMAIN_NAME', 'VAULT_MEMBER_ENCRYPTION_KEY_PRIMARY_TYPE',
  'VAULT_MEMBER_ENCRYPTION_KEY_DOMAIN_FELT', 'isVaultMemberEncryptionKeyTypedData',
]);
extract('api/xverse/multisigReservedPayloads.ts', [
  "import { shortString } from 'starknet';",
  "import { isVaultMemberEncryptionKeyTypedData } from '../../privacy/vault/memberEncryptionKey';",
  "import { isVaultViewingKeyTypedData } from '../../privacy/vault/vaultViewingKeyMessage';",
  "import { matchesSnip12DomainOrPrimaryType } from '../../starknet/snip12Domain';",
].join('\n'), [
  'MULTISIG_STARKNET_STATEMENT_DOMAIN_NAME', 'MULTISIG_STARKNET_STATEMENT_PRIMARY_TYPE',
  'MULTISIG_STATEMENT_DOMAIN_FELT', 'isReservedMultisigStarknetTypedData',
]);
extract('transactions/starknet/multisig/types.ts', '', [
  'StarknetMultisigCall', 'StarknetResourceBound', 'StarknetResourceBounds', 'StarknetNativeInvokeV3Payload',
  'StarknetInvokeArtifact', 'StarknetDeployAccountArtifact',
]);
files.set('manifest.json', Buffer.from(`${JSON.stringify({ commit, inputs }, null, 2)}\n`));

const destination = join(root, 'vendor/core');
for (const [path, contents] of files) {
  const target = join(destination, path);
  if (mode === '--write') {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents);
  } else {
    const actual = await readFile(target);
    if (!actual.equals(contents)) throw new Error(`Vendored source differs: ${path}`);
  }
}
const actualPaths = await readdir(destination, { recursive: true, withFileTypes: true });
for (const entry of actualPaths.filter((entry) => entry.isFile())) {
  const path = relative(destination, join(entry.parentPath, entry.name));
  if (!files.has(path)) throw new Error(`Unexpected vendored file: ${path}`);
}
console.log(`${mode === '--check' ? 'Checked' : 'Synced'} ${files.size} files against ${commit}.`);
