import {
  AirGapDecodeError,
  verifyAirGapCode,
  type AirGapCall,
  type AirGapChainId,
  type AirGapInvokeV3,
  type AirGapMessage,
  type AirGapPayload,
} from '../airgap';
import { findToken } from '../tokens';

export type ReadoutField = { label: string; value: string };
export type CallReadout = {
  action: 'Transfer' | 'Approve' | 'Revoke approval' | 'Unrecognised call';
  fields: ReadoutField[];
};
export type SignedReadout = {
  kind: AirGapPayload['kind'];
  title: string;
  hashLabel: 'Transaction hash' | 'Message hash';
  network: 'Mainnet' | 'Sepolia';
  fields: ReadoutField[];
  calls: CallReadout[];
  statement?: string;
};

const TRANSFER = 0x83afd3f4caedc6eebf44246fe54e38c95e3179a5ec9ea81740eca5b482d12en;
const APPROVE = 0x219209e083275171774dab1df80982e9df2096516f06319c5c6d71ae0a8480cn;
const ANY_CALLER = 0x414e595f43414c4c4552n;
const U128_LIMIT = 1n << 128n;
const MAX_U256 = (1n << 256n) - 1n;

export function networkName(chainId: string): 'Mainnet' | 'Sepolia' {
  switch (chainId) {
    case '0x534e5f4d41494e': return 'Mainnet';
    case '0x534e5f5345504f4c4941': return 'Sepolia';
    default: throw new AirGapDecodeError('unsupportedNetwork');
  }
}

export function decodeErrorMessage(error: unknown): string {
  if (error instanceof AirGapDecodeError) {
    switch (error.code) {
      case 'notXverseCode': return "This isn't an Xverse verification code.";
      case 'newerVersion': return 'This code needs a newer verifier.';
      case 'unsupportedKind': return "This code isn't supported.";
      case 'unsupportedNetwork': return "This code isn't supported.";
      case 'invalid': break;
    }
  }
  return "Couldn't read this code. Try again.";
}

export function formatAirGapHash(hash: string): string {
  return hash.replace(/^0x/i, '').toUpperCase().padStart(64, '0');
}

export function formatUnits(amount: bigint, decimals: number): string {
  if (amount < 0n || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new RangeError('Invalid token quantity');
  }
  if (decimals === 0) return amount.toString();
  const scale = 10n ** BigInt(decimals);
  const fraction = (amount % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${amount / scale}${fraction ? `.${fraction}` : ''}`;
}

export function maximumFee(payload: Pick<AirGapInvokeV3, 'resourceBounds' | 'tip'>): bigint {
  const { l1_gas, l1_data_gas, l2_gas } = payload.resourceBounds;
  // The signed tip is a price per unit of L2 gas.
  return [l1_gas, l1_data_gas, l2_gas].reduce(
    (total, bound) => total + BigInt(bound.max_amount) * BigInt(bound.max_price_per_unit),
    BigInt(payload.tip) * BigInt(l2_gas.max_amount),
  );
}

function feeFields(payload: Pick<AirGapInvokeV3, 'resourceBounds' | 'tip'>): ReadoutField[] {
  const fri = maximumFee(payload);
  return [
    { label: 'Maximum fee', value: `${formatUnits(fri, 18)} STRK` },
    { label: 'Maximum fee (fri)', value: fri.toString() },
  ];
}

function rawArguments(args: string[]): string {
  return args.length ? args.join('\n') : 'No arguments';
}

function callReadout(call: AirGapCall, chainId: AirGapChainId): CallReadout {
  const fields: ReadoutField[] = [{ label: 'Contract address', value: call.contractAddress }];
  const selector = BigInt(call.selector);
  const isApproval = selector === APPROVE;
  if ((selector === TRANSFER || isApproval) && call.calldata.length === 3) {
    const [target, low, high] = call.calldata;
    if (BigInt(low) < U128_LIMIT && BigInt(high) < U128_LIMIT) {
      const amount = BigInt(low) + (BigInt(high) << 128n);
      const token = findToken(chainId, call.contractAddress);
      return {
        action: isApproval ? (amount === 0n ? 'Revoke approval' : 'Approve') : 'Transfer',
        fields: [
          ...fields,
          { label: 'Token', value: token?.symbol ?? 'Unknown token' },
          {
            label: 'Amount',
            value: isApproval && amount === MAX_U256 ? 'Unlimited'
              : token ? `${formatUnits(amount, token.decimals)} ${token.symbol}` : `${amount} raw units`,
          },
          { label: 'Raw amount', value: amount.toString() },
          { label: isApproval ? 'Spender' : 'Recipient', value: target },
        ],
      };
    }
  }
  return {
    action: 'Unrecognised call',
    fields: [
      ...fields,
      { label: 'Selector', value: call.selector },
      { label: 'Arguments (raw hex)', value: rawArguments(call.calldata) },
    ],
  };
}

function validityBound(seconds: string): string {
  const exact = BigInt(seconds);
  // Dates outside four-digit UTC years stay exact numeric bounds.
  if (exact > 253402300799n) return exact.toString();
  return `${exact} (${new Date(Number(exact * 1000n)).toISOString()})`;
}

function signedMessageTypes(payload: AirGapMessage): AirGapMessage['typedData']['types'] {
  const { types, primaryType } = payload.typedData;
  const signed = new Set<string>();
  function visit(type: string): void {
    for (const name of type.split(/[(),*]/)) {
      if (signed.has(name) || !Object.hasOwn(types, name)) continue;
      signed.add(name);
      for (const member of types[name]) {
        visit(member.type);
        if ('contains' in member) visit(member.contains);
      }
    }
  }
  visit(primaryType);
  visit(payload.revision === '1' ? 'StarknetDomain' : 'StarkNetDomain');
  // Unreferenced definitions do not contribute to the SNIP-12 hash.
  return Object.fromEntries(Object.entries(types).filter(([name]) => signed.has(name)));
}

function signedReadout(payload: AirGapPayload): SignedReadout {
  const network = networkName(payload.chainId);
  const vaultAddress = 'accountAddress' in payload ? payload.accountAddress : payload.vaultAddress;
  const common = {
    kind: payload.kind,
    network,
    fields: [{ label: 'Vault address', value: vaultAddress }],
    calls: [] as CallReadout[],
  };
  switch (payload.kind) {
    case 'invokeV3': return {
      ...common, title: 'Verify transaction', hashLabel: 'Transaction hash',
      fields: [...common.fields, { label: 'Nonce', value: BigInt(payload.nonce).toString() }, ...feeFields(payload)],
      calls: payload.calls.map((call) => callReadout(call, payload.chainId)),
    };
    case 'outsideExecution': return {
      ...common, title: 'Verify transaction', hashLabel: 'Message hash',
      fields: [
        ...common.fields,
        { label: 'Allowed caller', value: BigInt(payload.caller) === ANY_CALLER ? 'Any caller' : payload.caller },
        { label: 'Valid from', value: validityBound(payload.executeAfter) },
        { label: 'Valid until', value: validityBound(payload.executeBefore) },
        { label: 'Outside-execution nonce', value: BigInt(payload.nonce).toString() },
      ],
      calls: payload.calls.map((call) => callReadout(call, payload.chainId)),
    };
    case 'message': return {
      ...common, title: 'Verify message', hashLabel: 'Message hash',
      fields: [
        ...common.fields,
        { label: 'Domain', value: JSON.stringify(payload.typedData.domain, null, 2) },
        { label: 'Primary type', value: payload.typedData.primaryType },
        { label: 'Message', value: JSON.stringify(payload.typedData.message, null, 2) },
        { label: 'Type definitions', value: JSON.stringify(signedMessageTypes(payload), null, 2) },
      ],
    };
    case 'deployAccountV3': return {
      ...common, title: 'Verify deployment', hashLabel: 'Transaction hash',
      fields: [
        ...common.fields,
        { label: 'Account class', value: payload.classHash },
        { label: 'Constructor data', value: rawArguments(payload.constructorCalldata) },
        ...feeFields(payload),
      ],
    };
    case 'vaultPrivateKeyApproval': return {
      ...common, title: 'Verify vault private key approval', hashLabel: 'Message hash',
      fields: [
        ...common.fields,
        { label: 'Member public keys', value: payload.memberPublicKeys.join('\n') },
        { label: 'Signer public key', value: payload.signerPublicKey },
      ],
      statement: 'A matching approval of this kind does not move funds.',
    };
  }
}

/** All readout strings are plain text; the caller must render them as text. */
export function verifyScannedText(scanned: string) {
  const { payload, hash } = verifyAirGapCode(scanned);
  const readout = signedReadout(payload);
  return { payload, hash, network: readout.network, readout };
}
