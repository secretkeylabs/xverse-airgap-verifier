import { constants, ec, encode } from 'starknet';

export type StarknetPublicKey = string | bigint | Uint8Array;

function parseInteger(value: string | bigint, label: string): bigint {
  try {
    if (typeof value === 'bigint') return value;
    const normalized = /^[0-9a-f]+$/i.test(value) && /[a-f]/i.test(value) ? `0x${value}` : value;
    return BigInt(normalized);
  } catch {
    throw new Error(`${label} must be a valid integer`);
  }
}

function publicKeyValue(publicKey: StarknetPublicKey): bigint {
  if (publicKey instanceof Uint8Array) {
    if (publicKey.length === 0) throw new Error('Starknet public key must not be empty');
    return BigInt(`0x${encode.buf2hex(publicKey)}`);
  }
  return parseInteger(publicKey, 'Starknet public key');
}

export function normalizeStarknetPublicKey(publicKey: StarknetPublicKey): string {
  const value = publicKeyValue(publicKey);
  if (value <= 0n || value >= constants.PRIME) {
    throw new Error('Starknet public key must be a non-zero felt252');
  }

  try {
    const compressedPoint = `02${value.toString(16).padStart(64, '0')}`;
    ec.starkCurve.ProjectivePoint.fromHex(compressedPoint).assertValidity();
  } catch {
    throw new Error('Starknet public key must be a Stark-curve point');
  }

  return encode.sanitizeHex(`0x${value.toString(16)}`);
}
