export * from '../vendor/core/airgap';

import {
  decodeAirGapPayload,
  hashAirGapPayload,
  type AirGapPayload,
} from '../vendor/core/airgap';

export function verifyAirGapCode(scanned: string): { payload: AirGapPayload; hash: string } {
  const payload = decodeAirGapPayload(scanned);
  return { payload, hash: hashAirGapPayload(payload) };
}
