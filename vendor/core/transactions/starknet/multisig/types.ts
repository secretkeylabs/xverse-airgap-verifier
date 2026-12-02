

export type StarknetMultisigCall = {
  contractAddress: string;
  entrypoint: string;
  calldata: string[];
};

export type StarknetResourceBound = {
  max_amount: string;
  max_price_per_unit: string;
};

export type StarknetResourceBounds = {
  l1_gas: StarknetResourceBound;
  l1_data_gas: StarknetResourceBound;
  l2_gas: StarknetResourceBound;
};

export type StarknetNativeInvokeV3Payload = {
  chain: 'starknet';
  signingMode: 'native-frozen-hash';
  calls: StarknetMultisigCall[];
  executeCalldata: string[];
  nonce: string;
  resourceBounds: StarknetResourceBounds;
  tip: string;
  chainId: string;
  version: '0x3';
  nonceDataAvailabilityMode: 'L1' | 'L2';
  feeDataAvailabilityMode: 'L1' | 'L2';
  paymasterData: [];
  accountDeploymentData: [];
  proofFacts: [];
  needsDeploy: false;
  txHashHex: string;
};

export type StarknetInvokeArtifact = StarknetNativeInvokeV3Payload & {
  accountAddress: string;
};

export type StarknetDeployAccountArtifact = {
  accountAddress: string;
  classHash: string;
  salt: string;
  constructorCalldata: string[];
  chainId: string;
  version: '0x3';
  nonce: '0';
  resourceBounds: StarknetResourceBounds;
  tip: string;
  nonceDataAvailabilityMode: 'L1' | 'L2';
  feeDataAvailabilityMode: 'L1' | 'L2';
  paymasterData: [];
  txHashHex: string;
};
