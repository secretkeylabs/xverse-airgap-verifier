import { shortString } from 'starknet';
import { matchesSnip12DomainOrPrimaryType } from '../../starknet/snip12Domain';

/** SNIP-12 typed data whose Ledger signature seeds a vault member's encryption key (ledger-x25519-v1). */
export const VAULT_MEMBER_ENCRYPTION_KEY_DOMAIN_NAME = 'Xverse Vault Encryption';

export const VAULT_MEMBER_ENCRYPTION_KEY_PRIMARY_TYPE = 'VaultMemberEncryptionKey';

const VAULT_MEMBER_ENCRYPTION_KEY_DOMAIN_FELT = BigInt(
  shortString.encodeShortString(VAULT_MEMBER_ENCRYPTION_KEY_DOMAIN_NAME),
);

/** The derivation message above, by domain name (any felt spelling) or primary type: never sign it for a dApp. */
export const isVaultMemberEncryptionKeyTypedData = (typedData: unknown): boolean =>
  matchesSnip12DomainOrPrimaryType(
    typedData,
    VAULT_MEMBER_ENCRYPTION_KEY_DOMAIN_FELT,
    VAULT_MEMBER_ENCRYPTION_KEY_PRIMARY_TYPE,
  );
