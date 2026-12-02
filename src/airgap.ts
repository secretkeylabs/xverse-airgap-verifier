export * from '../vendor/core/airgap';

import {
  AirGapDecodeError,
  decodeAirGapPayload,
  hashAirGapDeployAccountV3,
  hashAirGapInvokeV3,
  hashAirGapMessage,
  hashAirGapOutsideExecution,
  hashAirGapVaultPrivateKeyApproval,
  type AirGapPayload,
} from '../vendor/core/airgap';

export function hashAirGapPayload(payload: AirGapPayload): string {
  switch (payload.kind) {
    case 'invokeV3': return hashAirGapInvokeV3(payload);
    case 'deployAccountV3': return hashAirGapDeployAccountV3(payload);
    case 'message': return hashAirGapMessage(payload);
    case 'outsideExecution': return hashAirGapOutsideExecution(payload);
    case 'vaultPrivateKeyApproval': return hashAirGapVaultPrivateKeyApproval(payload);
    default: throw new AirGapDecodeError('unsupportedKind');
  }
}

export function verifyAirGapCode(scanned: string): { payload: AirGapPayload; hash: string } {
  const payload = decodeAirGapPayload(scanned);
  return { payload, hash: hashAirGapPayload(payload) };
}
