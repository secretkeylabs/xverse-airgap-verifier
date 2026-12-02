import { typedData as snip12, type TypedData } from 'starknet';
import { isReservedMultisigStarknetTypedData } from '../api/xverse/multisigReservedPayloads';
import { OUTSIDE_EXECUTION_DOMAIN_NAME } from '../starknet/outsideExecution';
import {
  AirGapDecodeError,
  assertKeys,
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

export type AirGapMessage = {
  formatVersion: '0x1';
  kind: 'message';
  vaultAddress: string;
  chainId: AirGapChainId;
  revision: '0' | '1';
  typedData: TypedData;
};

export function decodeAirGapMessage(value: unknown): AirGapMessage {
  return withDecodeError(() => {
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
      typedData.primaryType === 'OutsideExecution' ||
      typedData.domain.name === OUTSIDE_EXECUTION_DOMAIN_NAME ||
      Object.hasOwn(typedData.types, 'OutsideExecution')
    ) {
      throw new AirGapDecodeError('unsupportedKind');
    }
    snip12.getMessageHash(typedData, payload.vaultAddress);
    return payload;
  });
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
    const decoded = decodeAirGapMessage({
      v: '0x1',
      k: 'message',
      a: quantityHex(payload.vaultAddress),
      td: payload.typedData,
    });
    if (payload.chainId !== decoded.chainId || payload.revision !== decoded.revision) invalid();
    const result = snip12.getMessageHash(decoded.typedData, decoded.vaultAddress);
    return `0x${BigInt(result).toString(16).padStart(64, '0')}`;
  });
}
