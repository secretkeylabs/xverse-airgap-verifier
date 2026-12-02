import { hash, type ResourceBoundsBN } from 'starknet';
import type { StarknetInvokeArtifact, StarknetResourceBounds } from '../transactions/starknet/multisig/types';
import {
  assertKeys,
  encodeDaMode,
  invalid,
  quantityHex,
  readChainId,
  readDaMode,
  readEmptyArray,
  readFeltArray,
  readHex,
  readRecord,
  withDecodeError,
} from './common';
import { encodeAirGapEnvelope } from './envelope';
import type { AirGapCall, AirGapEnvelope, AirGapInvokeV3 } from './types';

// Resource pairs are [max_amount, max_price_per_unit], ordered L1 gas, L1 data gas, L2 gas.
const RESOURCE_NAMES = ['l1_gas', 'l1_data_gas', 'l2_gas'] as const;
const WIRE_KEYS = ['v', 'k', 'a', 'c', 'n', 'r', 't', 'ch', 'tv', 'nd', 'fd', 'pm', 'ad', 'pf'];

function parseCalls(calldata: string[]): AirGapCall[] {
  if (calldata.length === 0) invalid();
  const count = BigInt(calldata[0]);
  if (count === 0n || count > BigInt(calldata.length)) invalid();
  const calls: AirGapCall[] = [];
  let offset = 1;
  for (let index = 0; index < Number(count); index++) {
    if (offset + 3 > calldata.length) invalid();
    const [contractAddress, selector, length] = calldata.slice(offset, offset + 3);
    offset += 3;
    const size = BigInt(length);
    if (size > BigInt(calldata.length - offset)) invalid();
    calls.push({ contractAddress, selector, calldata: calldata.slice(offset, offset + Number(size)) });
    offset += Number(size);
  }
  if (offset !== calldata.length) invalid();
  return calls;
}

export function decodeAirGapInvokeV3(value: unknown): AirGapInvokeV3 {
  const wire = readRecord(value);
  assertKeys(wire, WIRE_KEYS);
  if (readHex(wire.v) !== '0x1' || wire.k !== 'invokeV3' || readHex(wire.tv) !== '0x3') invalid();
  if (!Array.isArray(wire.r) || wire.r.length !== 3) invalid();
  const resourceBounds = {} as StarknetResourceBounds;
  RESOURCE_NAMES.forEach((name, index) => {
    const pair = (wire.r as unknown[])[index];
    if (!Array.isArray(pair) || pair.length !== 2) invalid();
    resourceBounds[name] = {
      max_amount: readHex(pair[0], 1n << 64n),
      max_price_per_unit: readHex(pair[1], 1n << 128n),
    };
  });
  const executeCalldata = readFeltArray(wire.c);
  return {
    formatVersion: '0x1',
    kind: 'invokeV3',
    accountAddress: readHex(wire.a),
    executeCalldata,
    nonce: readHex(wire.n),
    resourceBounds,
    tip: readHex(wire.t, 1n << 64n),
    chainId: readChainId(wire.ch),
    version: '0x3',
    nonceDataAvailabilityMode: readDaMode(wire.nd),
    feeDataAvailabilityMode: readDaMode(wire.fd),
    paymasterData: readEmptyArray(wire.pm),
    accountDeploymentData: readEmptyArray(wire.ad),
    proofFacts: readEmptyArray(wire.pf),
    calls: parseCalls(executeCalldata),
  };
}

type InvokeFields = Omit<AirGapInvokeV3, 'formatVersion' | 'kind' | 'calls' | 'chainId'> & { chainId: string };

function toWire(payload: InvokeFields): AirGapEnvelope {
  return {
    v: '0x1',
    k: 'invokeV3',
    a: quantityHex(payload.accountAddress),
    c: Array.from(payload.executeCalldata, (felt) => quantityHex(felt)),
    n: quantityHex(payload.nonce),
    r: RESOURCE_NAMES.map((name) => [
      quantityHex(payload.resourceBounds[name].max_amount, 1n << 64n),
      quantityHex(payload.resourceBounds[name].max_price_per_unit, 1n << 128n),
    ]),
    t: quantityHex(payload.tip, 1n << 64n),
    ch: quantityHex(payload.chainId),
    tv: payload.version,
    nd: encodeDaMode(payload.nonceDataAvailabilityMode),
    fd: encodeDaMode(payload.feeDataAvailabilityMode),
    pm: payload.paymasterData,
    ad: payload.accountDeploymentData,
    pf: payload.proofFacts,
  };
}

function assertCallsEqual(actual: AirGapCall[], expected: AirGapCall[]): void {
  if (!Array.isArray(actual) || actual.length !== expected.length) invalid();
  for (const [index, call] of actual.entries()) {
    const signed = expected[index];
    if (quantityHex(call.contractAddress) !== signed.contractAddress || quantityHex(call.selector) !== signed.selector)
      invalid();
    if (
      !Array.isArray(call.calldata) ||
      call.calldata.length !== signed.calldata.length ||
      Array.from(call.calldata).some((felt, argument) => quantityHex(felt) !== signed.calldata[argument])
    )
      invalid();
  }
}

/** Encodes only signed fields after checking the readable calls against Cairo 1 calldata. */
export function encodeAirGapInvokeV3(artifact: StarknetInvokeArtifact): string {
  return withDecodeError(() => {
    const wire = toWire(artifact);
    const decoded = decodeAirGapInvokeV3(wire);
    if (!Array.isArray(artifact.calls)) invalid();
    const calls = Array.from(artifact.calls, (call) => {
      if (typeof call.entrypoint !== 'string' || call.entrypoint.trim() === '') invalid();
      return {
        contractAddress: call.contractAddress,
        selector: hash.getSelectorFromName(call.entrypoint.trim()),
        calldata: call.calldata,
      };
    });
    assertCallsEqual(calls, decoded.calls);
    return encodeAirGapEnvelope(wire);
  });
}

/** Revalidates the signed fields and readable calls; never reads an artifact's cached hash. */
export function hashAirGapInvokeV3(payload: AirGapInvokeV3): string {
  return withDecodeError(() => {
    if (payload.formatVersion !== '0x1' || payload.kind !== 'invokeV3') invalid();
    const validated = decodeAirGapInvokeV3(toWire(payload));
    assertCallsEqual(payload.calls, validated.calls);
    const resourceBounds = Object.fromEntries(
      RESOURCE_NAMES.map((name) => [
        name,
        {
          max_amount: BigInt(validated.resourceBounds[name].max_amount),
          max_price_per_unit: BigInt(validated.resourceBounds[name].max_price_per_unit),
        },
      ]),
    ) as ResourceBoundsBN;
    const result = hash.calculateInvokeTransactionHash({
      senderAddress: validated.accountAddress,
      version: validated.version,
      compiledCalldata: validated.executeCalldata,
      chainId: validated.chainId,
      nonce: BigInt(validated.nonce),
      accountDeploymentData: validated.accountDeploymentData,
      nonceDataAvailabilityMode: validated.nonceDataAvailabilityMode === 'L1' ? 0 : 1,
      feeDataAvailabilityMode: validated.feeDataAvailabilityMode === 'L1' ? 0 : 1,
      resourceBounds,
      tip: BigInt(validated.tip),
      paymasterData: validated.paymasterData,
      proofFacts: validated.proofFacts,
    });
    return `0x${BigInt(result).toString(16).padStart(64, '0')}`;
  });
}
