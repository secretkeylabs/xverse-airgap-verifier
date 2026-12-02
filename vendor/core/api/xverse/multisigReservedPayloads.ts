import { shortString } from 'starknet';
import { isVaultMemberEncryptionKeyTypedData } from '../../privacy/vault/memberEncryptionKey';
import { isVaultViewingKeyTypedData } from '../../privacy/vault/vaultViewingKeyMessage';
import { matchesSnip12DomainOrPrimaryType } from '../../starknet/snip12Domain';

export const MULTISIG_STARKNET_STATEMENT_DOMAIN_NAME = 'Xverse Multisig Statement';

export const MULTISIG_STARKNET_STATEMENT_PRIMARY_TYPE = 'MultisigStatement';

const MULTISIG_STATEMENT_DOMAIN_FELT = BigInt(shortString.encodeShortString(MULTISIG_STARKNET_STATEMENT_DOMAIN_NAME));

export const isReservedMultisigStarknetTypedData = (typedData: unknown): boolean =>
  matchesSnip12DomainOrPrimaryType(
    typedData,
    MULTISIG_STATEMENT_DOMAIN_FELT,
    MULTISIG_STARKNET_STATEMENT_PRIMARY_TYPE,
  ) ||
  isVaultMemberEncryptionKeyTypedData(typedData) ||
  isVaultViewingKeyTypedData(typedData);
