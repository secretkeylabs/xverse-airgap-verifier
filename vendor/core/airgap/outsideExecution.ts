import { OutsideExecutionTypesV2, typedData as snip12, type TypedData } from 'starknet';
import { OUTSIDE_EXECUTION_DOMAIN_NAME, parseOutsideExecutionTypedData } from '../starknet/outsideExecution';
import {
  AIR_GAP_MAX_NODES,
  AirGapDecodeError,
  assertKeys,
  invalid,
  quantityHex,
  readChainId,
  readFeltArray,
  readHex,
  readRecord,
  withDecodeError,
  type AirGapChainId,
} from './common';
import { encodeAirGapEnvelope } from './envelope';
import { readSigningJson, readSnip12ChainId } from './snip12';
import type { AirGapCall, AirGapEnvelope } from './types';

export type AirGapOutsideExecution = {
  formatVersion: '0x1';
  kind: 'outsideExecution';
  revision: '2';
  vaultAddress: string;
  chainId: AirGapChainId;
  caller: string;
  nonce: string;
  executeAfter: string;
  executeBefore: string;
  calls: AirGapCall[];
};

const STANDARD_TYPES = Object.freeze(
  Object.fromEntries(
    Object.entries(OutsideExecutionTypesV2).map(([name, members]) => [
      name,
      Object.freeze(members.map((member) => Object.freeze({ ...member }))),
    ]),
  ),
) as unknown as TypedData['types'];

function typedDataFor(payload: AirGapOutsideExecution): TypedData {
  return {
    types: STANDARD_TYPES,
    primaryType: 'OutsideExecution',
    domain: { name: OUTSIDE_EXECUTION_DOMAIN_NAME, version: '2', chainId: payload.chainId, revision: '1' },
    message: {
      Caller: payload.caller,
      Nonce: payload.nonce,
      'Execute After': payload.executeAfter,
      'Execute Before': payload.executeBefore,
      Calls: payload.calls.map((call) => ({
        To: call.contractAddress,
        Selector: call.selector,
        Calldata: call.calldata,
      })),
    },
  };
}

export function decodeAirGapOutsideExecution(value: unknown): AirGapOutsideExecution {
  return withDecodeError(() => {
    const wire = readRecord(readSigningJson(value));
    assertKeys(wire, ['v', 'k', 'a', 'ch', 'r', 'ca', 'n', 'ea', 'eb', 'c']);
    if (readHex(wire.v) !== '0x1' || wire.k !== 'outsideExecution') invalid();
    if (readHex(wire.r) !== '0x2') throw new AirGapDecodeError('unsupportedKind');
    if (!Array.isArray(wire.c) || wire.c.length === 0 || wire.c.length > AIR_GAP_MAX_NODES) invalid();
    const calls = Array.from(wire.c, (item) => {
      if (!Array.isArray(item) || item.length !== 3) invalid();
      return { contractAddress: readHex(item[0]), selector: readHex(item[1]), calldata: readFeltArray(item[2]) };
    });
    const payload: AirGapOutsideExecution = {
      formatVersion: '0x1',
      kind: 'outsideExecution',
      revision: '2',
      vaultAddress: readHex(wire.a),
      chainId: readChainId(wire.ch),
      caller: readHex(wire.ca),
      nonce: readHex(wire.n),
      executeAfter: readHex(wire.ea, 1n << 128n),
      executeBefore: readHex(wire.eb, 1n << 128n),
      calls,
    };
    if (BigInt(payload.executeAfter) >= BigInt(payload.executeBefore)) invalid();
    return payload;
  });
}

function toWire(payload: Omit<AirGapOutsideExecution, 'formatVersion' | 'kind'>): AirGapEnvelope {
  return {
    v: '0x1',
    k: 'outsideExecution',
    a: quantityHex(payload.vaultAddress),
    ch: quantityHex(payload.chainId),
    r: payload.revision === '2' ? '0x2' : invalid(),
    ca: quantityHex(payload.caller),
    n: quantityHex(payload.nonce),
    ea: quantityHex(payload.executeAfter, 1n << 128n),
    eb: quantityHex(payload.executeBefore, 1n << 128n),
    c: Array.from(payload.calls, (call) => [
      quantityHex(call.contractAddress),
      quantityHex(call.selector),
      Array.from(call.calldata, (felt) => quantityHex(felt)),
    ]),
  };
}

export function encodeAirGapOutsideExecution(input: { typedData: unknown; vaultAddress: string }): string {
  return withDecodeError(() => {
    const typedData = readRecord(readSigningJson(input.typedData));
    assertKeys(typedData, ['types', 'primaryType', 'domain', 'message']);
    const domain = readRecord(typedData.domain);
    if (!Object.hasOwn(domain, 'version')) invalid();
    if (String(domain.version) !== '2') throw new AirGapDecodeError('unsupportedKind');
    if (!Object.hasOwn(domain, 'revision')) invalid();
    if (String(domain.revision) !== '1') throw new AirGapDecodeError('unsupportedKind');
    for (const members of Object.values(readRecord(typedData.types))) {
      if (!Array.isArray(members)) invalid();
      members.forEach((member) => assertKeys(readRecord(member), ['name', 'type']));
    }
    const parsed = parseOutsideExecutionTypedData(typedData as unknown as TypedData);
    const wire = toWire({
      revision: '2',
      vaultAddress: input.vaultAddress,
      chainId: readSnip12ChainId(domain.chainId),
      caller: parsed.caller,
      nonce: parsed.nonce,
      executeAfter: parsed.executeAfter.toString(),
      executeBefore: parsed.executeBefore.toString(),
      calls: parsed.calls.map((call) => ({
        contractAddress: call.contractAddress,
        selector: call.entrypoint,
        calldata: call.calldata as string[],
      })),
    });
    decodeAirGapOutsideExecution(wire);
    return encodeAirGapEnvelope(wire);
  });
}

export function hashAirGapOutsideExecution(payload: AirGapOutsideExecution): string {
  return withDecodeError(() => {
    if (payload.formatVersion !== '0x1' || payload.kind !== 'outsideExecution') invalid();
    readSigningJson(payload);
    const decoded = decodeAirGapOutsideExecution(toWire(payload));
    const result = snip12.getMessageHash(typedDataFor(decoded), decoded.vaultAddress);
    return `0x${BigInt(result).toString(16).padStart(64, '0')}`;
  });
}
