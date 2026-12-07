import { shortString } from 'starknet';

// Mirrors starknet.js's shortstring hashing: numeric spellings are taken as felts, other strings encoded.
const shortStringFelt = (value: unknown): bigint | undefined => {
  if (typeof value === 'bigint') return value;
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  try {
    return BigInt(value);
  } catch {
    return typeof value === 'string' ? BigInt(shortString.encodeShortString(value)) : undefined;
  }
};

/** SNIP-12 typed data with this primary type, or this domain name in any felt spelling. Malformed input is false. */
export const matchesSnip12DomainOrPrimaryType = (
  typedData: unknown,
  domainNameFelt: bigint,
  primaryTypeName: string,
): boolean => {
  try {
    if (typeof typedData !== 'object' || typedData === null) return false;
    const { domain, primaryType } = typedData as { domain?: { name?: unknown }; primaryType?: unknown };
    if (primaryType === primaryTypeName) return true;
    return shortStringFelt(domain?.name) === domainNameFelt;
  } catch {
    return false;
  }
};
