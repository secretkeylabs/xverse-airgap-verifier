import type { ResourceBoundsBN } from 'starknet';
import type { StarknetResourceBounds } from '../transactions/starknet/multisig/artifacts';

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
export const AIR_GAP_CHAIN_IDS = Object.freeze({
  SN_MAIN: '0x534e5f4d41494e',
  SN_SEPOLIA: '0x534e5f5345504f4c4941',
} as const);
export type AirGapChainId = (typeof AIR_GAP_CHAIN_IDS)[keyof typeof AIR_GAP_CHAIN_IDS];

// Resource pairs are [max_amount, max_price_per_unit], ordered L1 gas, L1 data gas, L2 gas.
const RESOURCE_NAMES = ['l1_gas', 'l1_data_gas', 'l2_gas'] as const;

export function readResourceBounds(value: unknown): StarknetResourceBounds {
  if (!Array.isArray(value) || value.length !== 3) invalid();
  const resourceBounds = {} as StarknetResourceBounds;
  RESOURCE_NAMES.forEach((name, index) => {
    const pair = value[index];
    if (!Array.isArray(pair) || pair.length !== 2) invalid();
    resourceBounds[name] = {
      max_amount: readHex(pair[0], 1n << 64n),
      max_price_per_unit: readHex(pair[1], 1n << 128n),
    };
  });
  return resourceBounds;
}

export function encodeResourceBounds(bounds: StarknetResourceBounds): string[][] {
  return RESOURCE_NAMES.map((name) => [
    quantityHex(bounds[name].max_amount, 1n << 64n),
    quantityHex(bounds[name].max_price_per_unit, 1n << 128n),
  ]);
}

export function toResourceBoundsBN(bounds: StarknetResourceBounds): ResourceBoundsBN {
  return Object.fromEntries(
    RESOURCE_NAMES.map((name) => [
      name,
      { max_amount: BigInt(bounds[name].max_amount), max_price_per_unit: BigInt(bounds[name].max_price_per_unit) },
    ]),
  ) as ResourceBoundsBN;
}

export function formatFeltHash(value: string): string {
  return `0x${BigInt(value).toString(16).padStart(64, '0')}`;
}

export function formatAirGapHash(hash: string): string {
  if (typeof hash !== 'string') invalid();
  const digits = hash.replace(/^0x/i, '');
  if (digits.length < 1 || digits.length > 64 || /[^0-9a-f]/i.test(digits)) invalid();
  return digits.padStart(64, '0').toUpperCase();
}

export function airGapHashGroups(hash: string): string[] {
  const formatted = formatAirGapHash(hash);
  return Array.from({ length: 16 }, (_, index) => formatted.slice(index * 4, index * 4 + 4));
}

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
  if (chainId !== AIR_GAP_CHAIN_IDS.SN_MAIN && chainId !== AIR_GAP_CHAIN_IDS.SN_SEPOLIA) {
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
