import { hash, type ResourceBoundsBN } from 'starknet';
import type { StarknetDeployAccountArtifact, StarknetResourceBounds } from '../transactions/starknet/multisig/types';
import {
  AIR_GAP_MAX_NODES,
  assertKeys,
  encodeDaMode,
  invalid,
  quantityHex,
  readChainId,
  readDaMode,
  readFeltArray,
  readHex,
  readRecord,
  withDecodeError,
  type AirGapChainId,
} from './common';
import { encodeAirGapEnvelope } from './envelope';
import type { AirGapEnvelope } from './types';

export type AirGapDeployAccountV3 = {
  formatVersion: '0x1';
  kind: 'deployAccountV3';
  accountAddress: string;
  classHash: string;
  constructorCalldata: string[];
  salt: string;
  chainId: AirGapChainId;
  version: '0x3';
  nonce: string;
  resourceBounds: StarknetResourceBounds;
  tip: string;
  nonceDataAvailabilityMode: 'L1' | 'L2';
  feeDataAvailabilityMode: 'L1' | 'L2';
  paymasterData: string[];
};

type DeploymentFields = Omit<StarknetDeployAccountArtifact, 'txHashHex' | 'nonce' | 'paymasterData'> & {
  nonce: string;
  paymasterData: readonly string[];
};

// Resource pairs are [max_amount, max_price_per_unit], ordered L1 gas, L1 data gas, L2 gas.
const RESOURCE_NAMES = ['l1_gas', 'l1_data_gas', 'l2_gas'] as const;
const WIRE_KEYS = ['v', 'k', 'a', 'cl', 'c', 's', 'ch', 'tv', 'n', 'r', 't', 'nd', 'fd', 'pm'];

export function decodeAirGapDeployAccountV3(value: unknown): AirGapDeployAccountV3 {
  return withDecodeError(() => {
    const wire = readRecord(value);
    assertKeys(wire, WIRE_KEYS);
    if (readHex(wire.v) !== '0x1' || wire.k !== 'deployAccountV3' || readHex(wire.tv) !== '0x3') invalid();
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
    const payload: AirGapDeployAccountV3 = {
      formatVersion: '0x1',
      kind: 'deployAccountV3',
      accountAddress: readHex(wire.a),
      classHash: readHex(wire.cl),
      constructorCalldata: readFeltArray(wire.c),
      salt: readHex(wire.s),
      chainId: readChainId(wire.ch),
      version: '0x3',
      nonce: readHex(wire.n),
      resourceBounds,
      tip: readHex(wire.t, 1n << 64n),
      nonceDataAvailabilityMode: readDaMode(wire.nd),
      feeDataAvailabilityMode: readDaMode(wire.fd),
      paymasterData: readFeltArray(wire.pm),
    };
    const address = hash.calculateContractAddressFromHash(
      payload.salt,
      payload.classHash,
      payload.constructorCalldata,
      0,
    );
    if (BigInt(address) !== BigInt(payload.accountAddress)) invalid();
    return payload;
  });
}

function toWire(payload: DeploymentFields): AirGapEnvelope {
  for (const values of [payload.constructorCalldata, payload.paymasterData]) {
    if (!Array.isArray(values) || values.length > AIR_GAP_MAX_NODES) invalid();
  }
  return {
    v: '0x1',
    k: 'deployAccountV3',
    a: quantityHex(payload.accountAddress),
    cl: quantityHex(payload.classHash),
    c: Array.from(payload.constructorCalldata, (felt) => quantityHex(felt)),
    s: quantityHex(payload.salt),
    ch: quantityHex(payload.chainId),
    tv: payload.version,
    n: quantityHex(payload.nonce),
    r: RESOURCE_NAMES.map((name) => [
      quantityHex(payload.resourceBounds[name].max_amount, 1n << 64n),
      quantityHex(payload.resourceBounds[name].max_price_per_unit, 1n << 128n),
    ]),
    t: quantityHex(payload.tip, 1n << 64n),
    nd: encodeDaMode(payload.nonceDataAvailabilityMode),
    fd: encodeDaMode(payload.feeDataAvailabilityMode),
    pm: Array.from(payload.paymasterData, (felt) => quantityHex(felt)),
  };
}

/** Encodes the complete deployment inputs without carrying a cached hash. */
export function encodeAirGapDeployAccountV3(artifact: DeploymentFields): string {
  return withDecodeError(() => {
    const wire = toWire(artifact);
    decodeAirGapDeployAccountV3(wire);
    return encodeAirGapEnvelope(wire);
  });
}

export function hashAirGapDeployAccountV3(payload: AirGapDeployAccountV3): string {
  return withDecodeError(() => {
    if (payload.formatVersion !== '0x1' || payload.kind !== 'deployAccountV3') invalid();
    const validated = decodeAirGapDeployAccountV3(toWire(payload));
    const resourceBounds = Object.fromEntries(
      RESOURCE_NAMES.map((name) => [
        name,
        {
          max_amount: BigInt(validated.resourceBounds[name].max_amount),
          max_price_per_unit: BigInt(validated.resourceBounds[name].max_price_per_unit),
        },
      ]),
    ) as ResourceBoundsBN;
    const result = hash.calculateDeployAccountTransactionHash({
      contractAddress: validated.accountAddress,
      classHash: validated.classHash,
      compiledConstructorCalldata: validated.constructorCalldata,
      salt: validated.salt,
      version: validated.version,
      chainId: validated.chainId,
      nonce: BigInt(validated.nonce),
      nonceDataAvailabilityMode: validated.nonceDataAvailabilityMode === 'L1' ? 0 : 1,
      feeDataAvailabilityMode: validated.feeDataAvailabilityMode === 'L1' ? 0 : 1,
      resourceBounds,
      tip: BigInt(validated.tip),
      paymasterData: validated.paymasterData,
    });
    return `0x${BigInt(result).toString(16).padStart(64, '0')}`;
  });
}
