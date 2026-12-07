import type { StarknetResourceBounds } from '../transactions/starknet/multisig/artifacts';
import type { AirGapChainId } from './common';
import type { AirGapDeployAccountV3 } from './deployAccountV3';
import type { AirGapMessage } from './message';
import type { AirGapOutsideExecution } from './outsideExecution';
import type { AirGapVaultPrivateKeyApproval } from './vaultPrivateKeyApproval';

export type AirGapCall = { contractAddress: string; selector: string; calldata: string[] };

export type AirGapInvokeV3 = {
  formatVersion: '0x1';
  kind: 'invokeV3';
  accountAddress: string;
  executeCalldata: string[];
  nonce: string;
  resourceBounds: StarknetResourceBounds;
  tip: string;
  chainId: AirGapChainId;
  version: '0x3';
  nonceDataAvailabilityMode: 'L1' | 'L2';
  feeDataAvailabilityMode: 'L1' | 'L2';
  paymasterData: [];
  accountDeploymentData: [];
  proofFacts: [];
  calls: AirGapCall[];
};

export type AirGapPayload =
  AirGapInvokeV3 | AirGapOutsideExecution | AirGapDeployAccountV3 | AirGapMessage | AirGapVaultPrivateKeyApproval;

export type AirGapEnvelope = { v: '0x1'; k: string } & Record<string, unknown>;
