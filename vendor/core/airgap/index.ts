import { AirGapDecodeError } from './common';
import { decodeAirGapDeployAccountV3, hashAirGapDeployAccountV3 } from './deployAccountV3';
import { decodeAirGapEnvelope } from './envelope';
import { decodeAirGapInvokeV3, hashAirGapInvokeV3 } from './invokeV3';
import { decodeAirGapMessage, hashAirGapMessage } from './message';
import { decodeAirGapOutsideExecution, hashAirGapOutsideExecution } from './outsideExecution';
import type { AirGapPayload } from './types';
import { decodeAirGapVaultPrivateKeyApproval, hashAirGapVaultPrivateKeyApproval } from './vaultPrivateKeyApproval';

export {
  AIR_GAP_CHAIN_IDS,
  AIR_GAP_MAX_DEPTH,
  AIR_GAP_MAX_JSON_BYTES,
  AIR_GAP_MAX_NODES,
  AIR_GAP_PREFIX,
  AirGapDecodeError,
  airGapHashGroups,
  formatAirGapHash,
  type AirGapDecodeErrorCode,
} from './common';
export type { AirGapChainId } from './common';
export { encodeAirGapDeployAccountV3, hashAirGapDeployAccountV3, type AirGapDeployAccountV3 } from './deployAccountV3';
export { encodeAirGapInvokeV3, hashAirGapInvokeV3, type AirGapInvokeV3, type AirGapInvokeV3Input } from './invokeV3';
export { encodeAirGapMessage, hashAirGapMessage, type AirGapMessage } from './message';
export {
  encodeAirGapOutsideExecution,
  hashAirGapOutsideExecution,
  type AirGapOutsideExecution,
} from './outsideExecution';
export type { AirGapCall, AirGapPayload } from './types';
export {
  encodeAirGapVaultPrivateKeyApproval,
  hashAirGapVaultPrivateKeyApproval,
  type AirGapVaultPrivateKeyApproval,
} from './vaultPrivateKeyApproval';

/** Dispatches only after the shared envelope and format version have been checked. */
export function decodeAirGapPayload(scanned: string): AirGapPayload {
  const wire = decodeAirGapEnvelope(scanned);
  switch (wire.k) {
    case 'invokeV3':
      return decodeAirGapInvokeV3(wire);
    case 'outsideExecution':
      return decodeAirGapOutsideExecution(wire);
    case 'deployAccountV3':
      return decodeAirGapDeployAccountV3(wire);
    case 'message':
      return decodeAirGapMessage(wire);
    case 'vaultPrivateKeyApproval':
      return decodeAirGapVaultPrivateKeyApproval(wire);
    default:
      throw new AirGapDecodeError('unsupportedKind');
  }
}

export function hashAirGapPayload(payload: AirGapPayload): string {
  switch (payload.kind) {
    case 'invokeV3':
      return hashAirGapInvokeV3(payload);
    case 'outsideExecution':
      return hashAirGapOutsideExecution(payload);
    case 'deployAccountV3':
      return hashAirGapDeployAccountV3(payload);
    case 'message':
      return hashAirGapMessage(payload);
    case 'vaultPrivateKeyApproval':
      return hashAirGapVaultPrivateKeyApproval(payload);
  }
}
