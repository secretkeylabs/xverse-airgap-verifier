import { constants, shortString, typedData, validateAndParseAddress, type TypedData } from 'starknet';
import { normalizeStarknetPublicKey } from '../../starknet/publicKey';
import { matchesSnip12DomainOrPrimaryType } from '../../starknet/snip12Domain';

// FROZEN: the message and its felt spelling determine immutable vault viewing keys.
export const VAULT_VIEWING_KEY_SCHEME = 'vault-sig-v1';
const DOMAIN_NAME = 'Xverse Vault Viewing Key';
const PRIMARY_TYPE = 'VaultViewingKey';

export type VaultViewingKeyMessageParams = {
  chainName: 'SN_MAIN' | 'SN_SEPOLIA';
  vaultAddress: string;
  memberPublicKeys: readonly string[];
};

export const toVaultViewingKeyFeltHex = (key: string | bigint): string => {
  const value = BigInt(key);
  if (value < 0n || value >= constants.PRIME) throw new Error('Vault viewing-key felt out of range.');
  return `0x${value.toString(16).padStart(64, '0')}`;
};

export const buildVaultViewingKeyTypedData = ({
  chainName,
  vaultAddress,
  memberPublicKeys,
}: VaultViewingKeyMessageParams): TypedData => {
  if (chainName !== 'SN_MAIN' && chainName !== 'SN_SEPOLIA') throw new Error('Unsupported Starknet chain name.');
  const members = memberPublicKeys.map((key) => toVaultViewingKeyFeltHex(normalizeStarknetPublicKey(key)));
  if (!members.length || new Set(members).size !== members.length) throw new Error('Invalid vault member set.');
  members.sort((left, right) => (BigInt(left) < BigInt(right) ? -1 : 1));
  return {
    types: {
      StarknetDomain: [
        { name: 'name', type: 'shortstring' },
        { name: 'version', type: 'shortstring' },
        { name: 'chainId', type: 'shortstring' },
        { name: 'revision', type: 'shortstring' },
      ],
      VaultViewingKey: [
        { name: 'purpose', type: 'shortstring' },
        { name: 'version', type: 'felt' },
        { name: 'vault', type: 'ContractAddress' },
        { name: 'members', type: 'felt*' },
      ],
    },
    primaryType: PRIMARY_TYPE,
    domain: { name: DOMAIN_NAME, version: '1', chainId: chainName, revision: '1' },
    message: {
      purpose: 'vault-viewing-key',
      version: 1,
      vault: toVaultViewingKeyFeltHex(validateAndParseAddress(vaultAddress)),
      members,
    },
  };
};

export const getVaultViewingKeyMessageHash = (
  params: VaultViewingKeyMessageParams & { signerPublicKey: string },
): string =>
  typedData.getMessageHash(buildVaultViewingKeyTypedData(params), normalizeStarknetPublicKey(params.signerPublicKey));

export const isVaultViewingKeyTypedData = (value: unknown): boolean =>
  matchesSnip12DomainOrPrimaryType(value, BigInt(shortString.encodeShortString(DOMAIN_NAME)), PRIMARY_TYPE);
