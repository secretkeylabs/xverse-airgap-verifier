export const AIR_GAP_PREFIX = 'XVAG:';
export const AIR_GAP_MAX_JSON_BYTES = 64 * 1024;
export const AIR_GAP_MAX_DEPTH = 32;
export const AIR_GAP_MAX_NODES = 8192;

export type AirGapDecodeErrorCode =
  'notXverseCode' | 'newerVersion' | 'unsupportedKind' | 'unsupportedNetwork' | 'invalid';

export class AirGapDecodeError extends Error {
  constructor(public readonly code: AirGapDecodeErrorCode) {
    super(`Air-gap decode failed: ${code}`);
    this.name = 'AirGapDecodeError';
  }
}

export const FIELD_PRIME = (1n << 251n) + 17n * (1n << 192n) + 1n;
export type AirGapChainId = '0x534e5f4d41494e' | '0x534e5f5345504f4c4941';

export function invalid(): never {
  throw new AirGapDecodeError('invalid');
}

export function readRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

export function assertKeys(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) invalid();
}

/** Wire quantities are lowercase hex; normalization avoids alternate numeric readings. */
export function readHex(value: unknown, limit = FIELD_PRIME): string {
  if (typeof value !== 'string' || value.length > 66 || !/^0x[0-9a-f]+$/.test(value)) invalid();
  const quantity = BigInt(value);
  if (quantity >= limit) invalid();
  return `0x${quantity.toString(16)}`;
}

/** Core artifacts also contain decimal quantities. Never coerce JS numbers into signed values. */
export function quantityHex(value: unknown, limit = FIELD_PRIME): string {
  if (typeof value !== 'string' || value.length > 80 || !/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(value)) invalid();
  return readHex(`0x${BigInt(value).toString(16)}`, limit);
}

export function readFeltArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > AIR_GAP_MAX_NODES) invalid();
  return Array.from(value, (felt) => readHex(felt));
}

export function readEmptyArray(value: unknown): [] {
  if (!Array.isArray(value) || value.length !== 0) invalid();
  return [];
}

export function readChainId(value: unknown): AirGapChainId {
  const chainId = readHex(value);
  if (chainId !== '0x534e5f4d41494e' && chainId !== '0x534e5f5345504f4c4941') {
    throw new AirGapDecodeError('unsupportedNetwork');
  }
  return chainId;
}

export function readDaMode(value: unknown): 'L1' | 'L2' {
  const mode = readHex(value);
  if (mode !== '0x0' && mode !== '0x1') invalid();
  return mode === '0x0' ? 'L1' : 'L2';
}

export function encodeDaMode(value: unknown): string {
  if (value !== 'L1' && value !== 'L2') invalid();
  return value === 'L1' ? '0x0' : '0x1';
}

export function withDecodeError<Result>(operation: () => Result): Result {
  try {
    return operation();
  } catch (error) {
    if (error instanceof AirGapDecodeError) throw error;
    return invalid();
  }
}
