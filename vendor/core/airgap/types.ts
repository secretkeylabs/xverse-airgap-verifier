import type { AirGapDeployAccountV3 } from './deployAccountV3';
import type { AirGapInvokeV3 } from './invokeV3';
import type { AirGapMessage } from './message';
import type { AirGapOutsideExecution } from './outsideExecution';
import type { AirGapVaultPrivateKeyApproval } from './vaultPrivateKeyApproval';

export type AirGapCall = { contractAddress: string; selector: string; calldata: string[] };

export type AirGapPayload =
  AirGapInvokeV3 | AirGapOutsideExecution | AirGapDeployAccountV3 | AirGapMessage | AirGapVaultPrivateKeyApproval;

export type AirGapEnvelope = { v: '0x1'; k: string } & Record<string, unknown>;
