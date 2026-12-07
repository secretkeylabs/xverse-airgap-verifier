import { shortString, typedData as snip12, type TypedData } from 'starknet';
import { isReservedMultisigStarknetTypedData } from '../api/xverse/multisigReservedStarknetPayloads';
import { OUTSIDE_EXECUTION_DOMAIN_NAME } from '../starknet/outsideExecutionParser';
import { matchesSnip12DomainOrPrimaryType } from '../starknet/snip12Domain';
import {
  AirGapDecodeError,
  assertKeys,
  formatFeltHash,
  invalid,
  quantityHex,
  readHex,
  readRecord,
  withDecodeError,
  type AirGapChainId,
} from './common';
import { encodeAirGapEnvelope } from './envelope';
import { readSnip12ChainId, readSnip12TypedData } from './snip12';
import type { AirGapEnvelope } from './types';

const OUTSIDE_EXECUTION_DOMAIN_FELT = BigInt(shortString.encodeShortString(OUTSIDE_EXECUTION_DOMAIN_NAME));

export type AirGapMessage = {
  formatVersion: '0x1';
  kind: 'message';
  vaultAddress: string;
  chainId: AirGapChainId;
  revision: '0' | '1';
  typedData: TypedData;
};

function readMessage(value: unknown): { payload: AirGapMessage; messageHash: string } {
  const wire = readRecord(value);
  assertKeys(wire, ['v', 'k', 'a', 'td']);
  if (readHex(wire.v) !== '0x1' || wire.k !== 'message') invalid();
  const payload: AirGapMessage = {
    formatVersion: '0x1',
    kind: 'message',
    vaultAddress: readHex(wire.a),
    ...readSnip12TypedData(wire.td),
  };
  const typedData = payload.typedData;
  if (
    isReservedMultisigStarknetTypedData(typedData) ||
    matchesSnip12DomainOrPrimaryType(typedData, OUTSIDE_EXECUTION_DOMAIN_FELT, 'OutsideExecution') ||
    Object.hasOwn(typedData.types, 'OutsideExecution')
  ) {
    throw new AirGapDecodeError('unsupportedKind');
  }
  return { payload, messageHash: snip12.getMessageHash(typedData, payload.vaultAddress) };
}

export function decodeAirGapMessage(value: unknown): AirGapMessage {
  return withDecodeError(() => readMessage(value).payload);
}

/** Accepts an artifact's context, but never serializes or trusts its cached hash. */
export function encodeAirGapMessage(input: {
  typedData: unknown;
  vaultAddress: string;
  chainId?: string;
  revision?: '0' | '1';
}): string {
  return withDecodeError(() => {
    const wire: AirGapEnvelope = { v: '0x1', k: 'message', a: quantityHex(input.vaultAddress), td: input.typedData };
    const decoded = decodeAirGapMessage(wire);
    if (input.chainId !== undefined && readSnip12ChainId(input.chainId) !== decoded.chainId) invalid();
    if (input.revision !== undefined && input.revision !== decoded.revision) invalid();
    return encodeAirGapEnvelope({ ...wire, td: decoded.typedData });
  });
}

export function hashAirGapMessage(payload: AirGapMessage): string {
  return withDecodeError(() => {
    if (payload.formatVersion !== '0x1' || payload.kind !== 'message') invalid();
    const { payload: decoded, messageHash } = readMessage({
      v: '0x1',
      k: 'message',
      a: quantityHex(payload.vaultAddress),
      td: payload.typedData,
    });
    if (payload.chainId !== decoded.chainId || payload.revision !== decoded.revision) invalid();
    return formatFeltHash(messageHash);
  });
}
