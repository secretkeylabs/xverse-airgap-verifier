import { shortString } from 'starknet';
import { isVaultMemberEncryptionKeyTypedData } from '../../privacy/vault/memberEncryptionKeyPayload';
import { isVaultViewingKeyTypedData } from '../../privacy/vault/vaultViewingKeyMessage';
import { matchesSnip12DomainOrPrimaryType } from '../../starknet/snip12Domain';

export const MULTISIG_STARKNET_STATEMENT_DOMAIN_NAME = 'Xverse Multisig Statement';

export const MULTISIG_STARKNET_STATEMENT_PRIMARY_TYPE = 'MultisigStatement';

const MULTISIG_STATEMENT_DOMAIN_FELT = BigInt(shortString.encodeShortString(MULTISIG_STARKNET_STATEMENT_DOMAIN_NAME));

/**
 * SNIP-12 typed data with the multisig statement domain name (in any felt spelling) or primary type,
 * or vault key-derivation messages whose signatures seed private keys a dApp must never obtain.
 */
export const isReservedMultisigStarknetTypedData = (typedData: unknown): boolean =>
  matchesSnip12DomainOrPrimaryType(
    typedData,
    MULTISIG_STATEMENT_DOMAIN_FELT,
    MULTISIG_STARKNET_STATEMENT_PRIMARY_TYPE,
  ) ||
  isVaultMemberEncryptionKeyTypedData(typedData) ||
  isVaultViewingKeyTypedData(typedData);
