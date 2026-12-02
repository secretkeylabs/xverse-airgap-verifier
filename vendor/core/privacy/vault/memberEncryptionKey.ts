import { shortString } from 'starknet';
import { matchesSnip12DomainOrPrimaryType } from '../../starknet/snip12Domain';

const VAULT_MEMBER_ENCRYPTION_KEY_DOMAIN_NAME = 'Xverse Vault Encryption';

const VAULT_MEMBER_ENCRYPTION_KEY_PRIMARY_TYPE = 'VaultMemberEncryptionKey';

const VAULT_MEMBER_ENCRYPTION_KEY_DOMAIN_FELT = BigInt(
  shortString.encodeShortString(VAULT_MEMBER_ENCRYPTION_KEY_DOMAIN_NAME),
);

export const isVaultMemberEncryptionKeyTypedData = (typedData: unknown): boolean =>
  matchesSnip12DomainOrPrimaryType(
    typedData,
    VAULT_MEMBER_ENCRYPTION_KEY_DOMAIN_FELT,
    VAULT_MEMBER_ENCRYPTION_KEY_PRIMARY_TYPE,
  );
