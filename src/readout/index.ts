import {
  AIR_GAP_CHAIN_IDS,
  AirGapDecodeError,
  verifyAirGapCode,
  type AirGapCall,
  type AirGapChainId,
  type AirGapInvokeV3,
  type AirGapMessage,
  type AirGapPayload,
} from '../airgap';
import { findToken, type TokenMetadata } from '../tokens';
import { COPY } from '../copy';

export type ScalarReadoutField = {
  label: string;
  value: string;
  /** Short value shown on the label's line instead of below it. */
  row?: true;
  /** Secondary line under the value. */
  sub?: string;
  /** Long monospace text under the label row, such as a contract address. */
  detail?: string;
  /** Token icon shown before the label; `null` marks an unknown token. */
  icon?: TokenMetadata['symbol'] | null;
  placeholder?: true;
  mono?: true;
  numeric?: true;
  caution?: true;
  disclosure?: never;
};
export type GroupReadoutField = {
  label: string;
  value: ReadoutField[];
  disclosure?: true;
  row?: never;
  sub?: never;
  detail?: never;
  icon?: never;
  placeholder?: never;
  mono?: never;
  numeric?: never;
  caution?: never;
};
export type ReadoutField = ScalarReadoutField | GroupReadoutField;
type CallAction = 'Transfer' | 'Approve' | 'Revoke approval' | 'Unrecognised call';
type CallReadout = {
  header: ScalarReadoutField;
  /** Amount and counterparty, shown first when there is a single call. */
  lead: ReadoutField[];
  rest: ReadoutField[];
};
type NetworkName = 'Mainnet' | 'Sepolia';

export type SignedReadout = {
  kind: AirGapPayload['kind'];
  title: string;
  hashLabel: 'Transaction hash' | 'Message hash';
  /** Every signed detail in display order, one card each. */
  fields: ReadoutField[];
  statement?: string;
};

const STRK_DECIMALS = 18;
const MAX_ISO_SECONDS = 253402300799n;

const TRANSFER = 0x83afd3f4caedc6eebf44246fe54e38c95e3179a5ec9ea81740eca5b482d12en;
const APPROVE = 0x219209e083275171774dab1df80982e9df2096516f06319c5c6d71ae0a8480cn;
const ANY_CALLER = 0x414e595f43414c4c4552n;
const U128_LIMIT = 1n << 128n;
const MAX_U256 = (1n << 256n) - 1n;

function networkName(chainId: string): NetworkName {
  switch (chainId) {
    case AIR_GAP_CHAIN_IDS.SN_MAIN: return 'Mainnet';
    case AIR_GAP_CHAIN_IDS.SN_SEPOLIA: return 'Sepolia';
    default: throw new AirGapDecodeError('unsupportedNetwork');
  }
}

export function decodeErrorMessage(error: unknown): string {
  if (error instanceof AirGapDecodeError) {
    switch (error.code) {
      case 'notXverseCode': return COPY.notXverseCode;
      case 'newerVersion': return COPY.newerVersion;
      case 'unsupportedKind': return COPY.unsupportedCode;
      case 'unsupportedNetwork': return COPY.unsupportedCode;
      case 'invalid': break;
    }
  }
  return COPY.unreadableCode;
}

export function escapeDisplayText(text: string): string {
  return text.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}\u007F-\u009F\u2028\u2029]/gu,
    (character) => `\\u{${character.codePointAt(0)!.toString(16).toUpperCase()}}`);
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

/** Groups the whole-number part in threes: 1000.5 becomes 1,000.5. */
export function groupThousands(amount: string): string {
  const [whole, fraction] = amount.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

const FEE_DISPLAY_STEP = 10n ** 12n; // 6 decimal places of STRK

function feeField(payload: Pick<AirGapInvokeV3, 'resourceBounds' | 'tip'>): ReadoutField {
  // Round up so "Up to" never understates the signed maximum.
  const fri = maximumFee(payload);
  const shown = (fri + FEE_DISPLAY_STEP - 1n) / FEE_DISPLAY_STEP * FEE_DISPLAY_STEP;
  return { label: 'Network fee', value: `Up to ${groupThousands(formatUnits(shown, STRK_DECIMALS))} STRK`, row: true, numeric: true };
}

function networkField(network: NetworkName): ReadoutField {
  return { label: 'Network', value: 'Starknet', sub: network, row: true };
}

function rawArguments(args: string[]): string {
  return args.length ? args.join('\n') : 'No arguments';
}

function callReadout(call: AirGapCall, chainId: AirGapChainId, index: number, count: number): CallReadout {
  const header = (action: CallAction, caution?: true): ScalarReadoutField =>
    ({ label: `Call ${index + 1} of ${count}`, value: action, row: true, ...(caution ? { caution } : {}) });
  const selector = BigInt(call.selector);
  const isApproval = selector === APPROVE;
  if ((selector === TRANSFER || isApproval) && call.calldata.length === 3) {
    const [target, low, high] = call.calldata;
    if (BigInt(low) < U128_LIMIT && BigInt(high) < U128_LIMIT) {
      const amount = BigInt(low) + (BigInt(high) << 128n);
      const token = findToken(chainId, call.contractAddress);
      return {
        header: header(isApproval ? (amount === 0n ? 'Revoke approval' : 'Approve') : 'Transfer'),
        lead: [
          {
            label: 'Amount', numeric: true, row: true, icon: token?.symbol ?? null, ...(!token ? { caution: true as const } : {}),
            value: isApproval && amount === MAX_U256 ? 'Unlimited'
              : token ? `${groupThousands(formatUnits(amount, token.decimals))} ${token.symbol}` : `${amount} raw units`,
          },
          { label: isApproval ? 'Spender' : 'Recipient', value: target, mono: true },
        ],
        rest: [{
          label: 'Token contract', value: token?.symbol ?? COPY.unknownToken, row: true, detail: call.contractAddress,
          ...(!token ? { caution: true as const } : {}),
        }],
      };
    }
  }
  return {
    header: header('Unrecognised call', true),
    lead: [],
    rest: [
      { label: 'Contract address', value: call.contractAddress, mono: true },
      { label: 'Selector', value: call.selector, mono: true },
      { label: 'Arguments (raw hex)', value: rawArguments(call.calldata), mono: true },
    ],
  };
}

/** One call reads like the design, but its action comes first so an approval never reads as a send. */
function callFields(calls: AirGapCall[], chainId: AirGapChainId, sender: ReadoutField, summary: ReadoutField[]): ReadoutField[] {
  const readouts = calls.map((call, index) => callReadout(call, chainId, index, calls.length));
  if (readouts.length === 1) {
    const [{ header, lead, rest }] = readouts;
    if (!lead.length) return [header, sender, ...summary, ...rest];
    const [amount, counterparty] = lead;
    return [header, amount, sender, counterparty, ...summary, ...rest];
  }
  return [sender, ...summary, ...readouts.flatMap(({ header, lead, rest }) => [header, ...lead, ...rest])];
}

function validityBound(seconds: string): string {
  const exact = BigInt(seconds);
  // Dates outside four-digit UTC years stay exact numeric bounds.
  if (exact > MAX_ISO_SECONDS) return exact.toString();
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

function messageField(label: string, value: unknown): ReadoutField {
  if (value === '') return { label, value: '(empty)', placeholder: true };
  if (Array.isArray(value) && value.length === 0) return { label, value: '(empty)', placeholder: true };
  if (value !== null && typeof value === 'object' && Object.keys(value).length) {
    return { label, value: Object.entries(value).map(([key, child]) => messageField(
      escapeDisplayText(Array.isArray(value) ? `[${key}]` : JSON.stringify(key)), child,
    )) };
  }
  return { label, value: escapeDisplayText(JSON.stringify(value)),
    ...(typeof value === 'string' && /^0x[\da-f]+$/i.test(value) ? { mono: true as const } : {}),
  };
}

function signedReadout(payload: AirGapPayload): SignedReadout {
  const network = networkField(networkName(payload.chainId));
  const vaultAddress = 'accountAddress' in payload ? payload.accountAddress : payload.vaultAddress;
  const vault: ReadoutField = { label: 'Vault address', value: vaultAddress, mono: true };
  const sender: ReadoutField = { label: 'Vault (sender)', value: vaultAddress, mono: true };
  const common = { kind: payload.kind, fields: [vault, network] };
  switch (payload.kind) {
    case 'invokeV3': return {
      ...common, title: 'Verify transaction', hashLabel: 'Transaction hash',
      fields: callFields(payload.calls, payload.chainId, sender, [
        network, feeField(payload), { label: 'Nonce', value: BigInt(payload.nonce).toString(), row: true, numeric: true },
      ]),
    };
    case 'outsideExecution': {
      const anyCaller = BigInt(payload.caller) === ANY_CALLER;
      return {
        ...common, title: 'Verify transaction', hashLabel: 'Message hash',
        fields: callFields(payload.calls, payload.chainId, sender, [
          network,
          anyCaller ? { label: 'Allowed caller', value: 'Any caller', row: true } : { label: 'Allowed caller', value: payload.caller, mono: true },
          { label: 'Valid from', value: validityBound(payload.executeAfter) },
          { label: 'Valid until', value: validityBound(payload.executeBefore) },
          { label: 'Outside-execution nonce', value: BigInt(payload.nonce).toString(), row: true, numeric: true },
        ]),
      };
    }
    case 'message': return {
      ...common, title: 'Verify message', hashLabel: 'Message hash',
      fields: [
        ...common.fields,
        messageField('Domain', payload.typedData.domain),
        { label: 'Primary type', value: escapeDisplayText(JSON.stringify(payload.typedData.primaryType).slice(1, -1)) },
        messageField('Message', payload.typedData.message),
        {
          label: 'Type definitions', disclosure: true,
          value: Object.entries(signedMessageTypes(payload)).map(([key, child]) => messageField(escapeDisplayText(JSON.stringify(key)), child)),
        },
      ],
    };
    case 'deployAccountV3': return {
      ...common, title: 'Verify deployment', hashLabel: 'Transaction hash',
      fields: [
        ...common.fields,
        { label: 'Account class', value: payload.classHash, mono: true },
        { label: 'Constructor data', value: rawArguments(payload.constructorCalldata), mono: true },
        feeField(payload),
      ],
    };
    case 'vaultPrivateKeyApproval': return {
      ...common, title: 'Verify vault private key approval', hashLabel: 'Message hash',
      fields: [
        ...common.fields,
        { label: 'Member public keys', value: payload.memberPublicKeys.join('\n'), mono: true },
        { label: 'Signer public key', value: payload.signerPublicKey, mono: true },
      ],
      statement: "A matching approval of this kind does not move funds. This approval seals and submits an encrypted viewing-key share for the vault's members. Approve only if you started this setup.",
    };
  }
}

/** All readout strings are plain text; the caller must render them as text. */
export function verifyScannedText(scanned: string) {
  const { payload, hash } = verifyAirGapCode(scanned);
  const readout = signedReadout(payload);
  return { payload, hash, readout };
}
