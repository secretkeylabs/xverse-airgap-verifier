import { validateAndParseAddress } from 'starknet';
import {
  getVaultViewingKeyMessageHash,
  type VaultViewingKeyMessageParams,
} from '../privacy/vault/vaultViewingKeyMessage';
import { normalizeStarknetPublicKey } from '../starknet/publicKey';
import {
  AIR_GAP_CHAIN_IDS,
  AIR_GAP_MAX_NODES,
  assertKeys,
  formatFeltHash,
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
import type { AirGapEnvelope } from './types';

export type AirGapVaultPrivateKeyApproval = {
  formatVersion: '0x1';
  kind: 'vaultPrivateKeyApproval';
  chainId: AirGapChainId;
  vaultAddress: string;
  memberPublicKeys: string[];
  signerPublicKey: string;
};

type ApprovalInputs = VaultViewingKeyMessageParams & { signerPublicKey: string };

export function decodeAirGapVaultPrivateKeyApproval(value: unknown): AirGapVaultPrivateKeyApproval {
  return withDecodeError(() => {
    const wire = readRecord(value);
    assertKeys(wire, ['v', 'k', 'ch', 'a', 'm', 's']);
    if (readHex(wire.v) !== '0x1' || wire.k !== 'vaultPrivateKeyApproval') invalid();
    const memberPublicKeys = readFeltArray(wire.m).map((key) => readHex(normalizeStarknetPublicKey(key)));
    const signerPublicKey = readHex(normalizeStarknetPublicKey(readHex(wire.s)));
    if (new Set(memberPublicKeys).size !== memberPublicKeys.length || !memberPublicKeys.includes(signerPublicKey))
      invalid();
    // The frozen viewing-key message signs the numerically sorted member set.
    memberPublicKeys.sort((left, right) => (BigInt(left) < BigInt(right) ? -1 : 1));
    return {
      formatVersion: '0x1',
      kind: 'vaultPrivateKeyApproval',
      chainId: readChainId(wire.ch),
      vaultAddress: readHex(validateAndParseAddress(readHex(wire.a))),
      memberPublicKeys,
      signerPublicKey,
    };
  });
}

function toWire(inputs: ApprovalInputs): AirGapEnvelope {
  if (inputs.chainName !== 'SN_MAIN' && inputs.chainName !== 'SN_SEPOLIA') invalid();
  if (!Array.isArray(inputs.memberPublicKeys) || inputs.memberPublicKeys.length > AIR_GAP_MAX_NODES) invalid();
  return {
    v: '0x1',
    k: 'vaultPrivateKeyApproval',
    ch: inputs.chainName === 'SN_MAIN' ? AIR_GAP_CHAIN_IDS.SN_MAIN : AIR_GAP_CHAIN_IDS.SN_SEPOLIA,
    a: quantityHex(inputs.vaultAddress),
    m: Array.from(inputs.memberPublicKeys, (key) => quantityHex(key)),
    s: quantityHex(inputs.signerPublicKey),
  };
}

/** Only the vault viewing-key share approval has this checkable kind. */
export function encodeAirGapVaultPrivateKeyApproval(inputs: ApprovalInputs): string {
  return withDecodeError(() => {
    const wire = toWire(inputs);
    const validated = decodeAirGapVaultPrivateKeyApproval(wire);
    return encodeAirGapEnvelope({ ...wire, m: validated.memberPublicKeys });
  });
}

export function hashAirGapVaultPrivateKeyApproval(payload: AirGapVaultPrivateKeyApproval): string {
  return withDecodeError(() => {
    if (payload.formatVersion !== '0x1' || payload.kind !== 'vaultPrivateKeyApproval') invalid();
    const chainId = readChainId(quantityHex(payload.chainId));
    const validated = decodeAirGapVaultPrivateKeyApproval(
      toWire({
        ...payload,
        chainName: chainId === AIR_GAP_CHAIN_IDS.SN_MAIN ? 'SN_MAIN' : 'SN_SEPOLIA',
      }),
    );
    const result = getVaultViewingKeyMessageHash({
      chainName: validated.chainId === AIR_GAP_CHAIN_IDS.SN_MAIN ? 'SN_MAIN' : 'SN_SEPOLIA',
      vaultAddress: validated.vaultAddress,
      memberPublicKeys: validated.memberPublicKeys,
      signerPublicKey: validated.signerPublicKey,
    });
    return formatFeltHash(result);
  });
}
