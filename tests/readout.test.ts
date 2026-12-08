import { describe, expect, expectTypeOf, it } from 'vitest';
import { deflateSync, strToU8 } from 'fflate';
import { hash as starknetHash } from 'starknet';
import {
  AirGapDecodeError,
  decodeAirGapPayload,
  encodeAirGapMessage,
  hashAirGapPayload,
  formatAirGapHash,
  type AirGapInvokeV3,
} from '../src/airgap';
import { type ReadoutField, decodeErrorMessage, formatUnits, groupThousands, maximumFee, verifyScannedText } from '../src/readout';
import vectors from '../vendor/core/airgap/vectors.json';

const MAINNET = '0x534e5f4d41494e';
const SEPOLIA = '0x534e5f5345504f4c4941';
const STRK = '0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d';
const USDC_E = '0x53c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8';
const TRANSFER = starknetHash.getSelectorFromName('transfer');
const APPROVE = starknetHash.getSelectorFromName('approve');
const MAX_LIMB = '0xffffffffffffffffffffffffffffffff';
const MAX_U256 = '115792089237316195423570985008687907853269984665640564039457584007913129639935';
const MAX_STRK = '115,792,089,237,316,195,423,570,985,008,687,907,853,269,984,665,640,564,039,457.584007913129639935';

function encode(wire: unknown) {
  return `XVAG:${Buffer.from(deflateSync(strToU8(JSON.stringify(wire)))).toString('base64')}`;
}

function invokeWire(calls: [string, string, string[]][] = [[STRK, TRANSFER, ['0x1234', '0x1', '0x0']]], chainId = MAINNET) {
  return {
    v: '0x1', k: 'invokeV3', a: '0x123', ch: chainId, n: '0x20000000000001',
    r: [['0x2', '0x3'], ['0x5', '0x7'], ['0xb', '0xd']], t: '0x11', tv: '0x3',
    nd: '0x0', fd: '0x0', pm: [], ad: [], pf: [],
    c: [`0x${calls.length.toString(16)}`, ...calls.flatMap(([contract, selector, args]) => [
      contract, selector, `0x${args.length.toString(16)}`, ...args,
    ])],
  };
}

function outsideWire() {
  return {
    v: '0x1', k: 'outsideExecution', a: '0x123', ch: SEPOLIA, r: '0x2',
    ca: '0x414e595f43414c4c4552', n: '0x20000000000001', ea: '0x0', eb: '0x70dbd880',
    c: [[STRK, TRANSFER, ['0x1234', '0x1', '0x0']]],
  };
}

function row(fields: ReadoutField[], label: string) {
  const field = fields.find((field) => field.label === label);
  expect(field, `Missing readout field ${label}`).toBeDefined();
  return field!;
}

function value(fields: ReadoutField[], label: string): string {
  const result = row(fields, label).value;
  if (typeof result !== 'string') throw new Error('Expected scalar readout');
  return result;
}

const CALL_HEADER = /^Call \d+ of \d+$/;

/** Rebuilds each call's cards from the display order: a single call is spread around the sender. */
function callViews(fields: ReadoutField[]) {
  const headers = fields.flatMap((field, index) => (CALL_HEADER.test(field.label) ? [index] : []));
  return headers.map((start, index) => ({
    action: fields[start].value,
    caution: fields[start].caution,
    fields: headers.length === 1 ? fields : fields.slice(start + 1, headers[index + 1] ?? fields.length),
  }));
}

function expectTree(field: ReadoutField, expected: unknown) {
  if (expected !== null && typeof expected === 'object' && Object.keys(expected).length) {
    expect(Array.isArray(field.value)).toBe(true);
    const children = field.value as ReadoutField[];
    const labels = Object.keys(expected).map((name) => Array.isArray(expected) ? `[${name}]` : JSON.stringify(name));
    expect(children.map((child) => child.label)).toEqual(labels);
    for (const [index, child] of Object.values(expected).entries()) expectTree(row(children, labels[index]), child);
  } else {
    expect(field.value).toBe(expected === '' || Array.isArray(expected) ? '(empty)' : JSON.stringify(expected));
    expect(Boolean(field.placeholder)).toBe(expected === '' || Array.isArray(expected));
  }
}

describe('verifying signed content before showing its readout', () => {
  it.each(vectors.valid)('computes the expected hash and names the network and kind: $id', (vector) => {
    const result = verifyScannedText(vector.encoded);
    expect(result.hash).toBe(vector.expectedHash);
    expect(result.payload).toEqual(decodeAirGapPayload(vector.encoded));
    expect(value(result.readout.fields, 'Network')).toBe('Starknet');
    expect(row(result.readout.fields, 'Network').sub).toBe(vector.payload.chainId === MAINNET ? 'Mainnet' : 'Sepolia');
    expect(result.readout.kind).toBe(vector.payload.kind);
    expect(result.readout.title).toBe({
      invokeV3: 'Verify transaction', outsideExecution: 'Verify transaction',
      deployAccountV3: 'Verify deployment', message: 'Verify message',
      vaultPrivateKeyApproval: 'Verify vault private key approval',
    }[vector.payload.kind]);
    expect(result.readout.hashLabel).toBe(['invokeV3', 'deployAccountV3'].includes(vector.payload.kind) ? 'Transaction hash' : 'Message hash');
  });

  it.each([
    ['notXverseCode', "This isn't an Xverse verification code."],
    ['newerVersion', 'This code needs a newer verifier.'],
    ['unsupportedKind', "This code isn't supported."],
    ['unsupportedNetwork', "This code isn't supported."],
    ['invalid', "Couldn't read this code. Try again."],
  ] as const)('maps %s to the required message', (code, message) => {
    expect(decodeErrorMessage(new AirGapDecodeError(code))).toBe(message);
  });

  it('does not expose internal exception messages or accept cached hashes in a code', () => {
    expect(decodeErrorMessage(new Error('secret exception'))).toBe("Couldn't read this code. Try again.");
    expect(() => verifyScannedText(encode({ ...invokeWire(), hash: '0x1234' }))).toThrow();
    const original = verifyScannedText(encode(invokeWire()));
    const changed = verifyScannedText(encode({ ...invokeWire(), n: '0x20000000000002' }));
    expect(changed.hash).not.toBe(original.hash);
    expect(value(changed.readout.fields, 'Nonce')).toBe('9007199254740994');
  });

  it.each([
    { ...invokeWire(), c: ['0x0'] },
    { ...invokeWire(), n: 9007199254740992 },
    { ...invokeWire(), n: '0xA' },
    { ...invokeWire(), calls: [{ contractAddress: STRK, selector: TRANSFER, calldata: [] }] },
    { ...outsideWire(), ea: '0x2', eb: '0x1' },
    { ...outsideWire(), ea: '0x1', eb: '0x1' },
    { ...outsideWire(), accountNonce: '0x1', sponsorship: 'Sponsored', deploymentData: {} },
  ])('refuses ambiguous, noncanonical or unsigned additions', (wire) => {
    expect(() => verifyScannedText(encode(wire))).toThrow(expect.objectContaining({ code: 'invalid' }));
  });

  it('uses the uppercase, zero-padded 64-character hash form', () => {
    expect(formatAirGapHash('0xabc')).toBe(`${'0'.repeat(61)}ABC`);
    expect(formatAirGapHash(vectors.valid[0].expectedHash)).toMatch(/^[0-9A-F]{64}$/);
  });
});

describe('exact transaction amounts and calls', () => {
  it.each([
    [0n, 0, '0'],
    [123n, 0, '123'],
    [1234500n, 6, '1.2345'],
    [1000000n, 6, '1'],
    [100n, 6, '0.0001'],
  ] as const)('formats %s with %s decimals as %s', (amount, decimals, expected) => {
    expect(formatUnits(amount, decimals)).toBe(expected);
  });

  it.each([
    [-1n, 18],
    [1n, 1.5],
    [1n, -1],
    [1n, 19],
  ] as const)('rejects invalid quantities: %s with %s decimals', (amount, decimals) => {
    expect(() => formatUnits(amount, decimals)).toThrow(new RangeError('Invalid token quantity'));
  });

  it.each([
    [STRK, '0x0', '0x0', '0 STRK'],
    [STRK, '0x1', '0x0', '0.000000000000000001 STRK'],
    [USDC_E, '0x1', '0x0', '0.000001 USDC.e'],
    [USDC_E, '0x12d644', '0x0', '1.2345 USDC.e'],
    [STRK, MAX_LIMB, MAX_LIMB, `${MAX_STRK} STRK`],
    [USDC_E, MAX_LIMB, MAX_LIMB, '115,792,089,237,316,195,423,570,985,008,687,907,853,269,984,665,640,564,039,457,584,007,913,129.639935 USDC.e'],
  ])('shows the signed transfer in full precision: %s %s %s', (contract, low, high, amount) => {
    const [call] = callViews(verifyScannedText(encode(invokeWire([[contract, TRANSFER, ['0x1234', low, high]]]))).readout.fields);
    expect(call.action).toBe('Transfer');
    expect(call.caution).toBeUndefined();
    expect(row(call.fields, 'Token contract').caution).toBeUndefined();
    expect(row(call.fields, 'Amount').numeric).toBe(true);
    expect(row(call.fields, 'Amount').caution).toBeUndefined();
    expect(row(call.fields, 'Amount').icon).toBe(contract === STRK ? 'STRK' : 'USDC.e');
    expect(value(call.fields, 'Amount')).toBe(amount);
    expect(value(call.fields, 'Recipient')).toBe('0x1234');
    expect(BigInt(row(call.fields, 'Token contract').detail!)).toBe(BigInt(contract));
    expect(call.fields.map((field) => field.label)).not.toContain('Raw amount');
  });

  it.each([
    ['0', '0'],
    ['999', '999'],
    ['1000', '1,000'],
    ['1234567.000001', '1,234,567.000001'],
    ['0.0001234', '0.0001234'],
  ])('groups the whole part of %s as %s', (amount, expected) => {
    expect(groupThousands(amount)).toBe(expected);
  });

  it.each([
    ['0x0', '0x0', 'Revoke approval', '0 STRK'],
    ['0x1', '0x0', 'Approve', '0.000000000000000001 STRK'],
    [MAX_LIMB, MAX_LIMB, 'Approve', 'Unlimited'],
  ])('distinguishes revoked, exact and unlimited approvals: %s %s', (low, high, action, amount) => {
    const [call] = callViews(verifyScannedText(encode(invokeWire([[STRK, APPROVE, ['0x1234', low, high]]]))).readout.fields);
    expect(call.action).toBe(action);
    expect(call.caution).toBeUndefined();
    expect(row(call.fields, 'Amount').numeric).toBe(true);
    expect(value(call.fields, 'Amount')).toBe(amount);
    expect(value(call.fields, 'Spender')).toBe('0x1234');
  });

  it.each([
    [STRK, APPROVE, 'Approve', undefined],
    ['0x999', TRANSFER, 'Transfer', true],
  ] as const)('opens a single %s call with its action and flags an unknown token on the amount', (contract, selector, action, caution) => {
    const fields = verifyScannedText(encode(invokeWire([[contract, selector, ['0x1234', '0x1', '0x0']]]))).readout.fields;
    expect(fields.slice(0, 2).map((field) => [field.label, field.value])).toEqual([
      ['Call 1 of 1', action], ['Amount', contract === STRK ? '0.000000000000000001 STRK' : '1 raw units'],
    ]);
    expect(fields[1].caution).toBe(caution);
  });

  it('opens a single unrecognised call with its caution header before the summary cards', () => {
    const fields = verifyScannedText(encode(invokeWire([[STRK, '0x123', ['0x1']]]))).readout.fields;
    expect(fields.map((field) => field.label)).toEqual([
      'Call 1 of 1', 'Vault (sender)', 'Network', 'Network fee', 'Nonce', 'Contract address', 'Selector', 'Arguments (raw hex)',
    ]);
    expect(fields[0]).toMatchObject({ value: 'Unrecognised call', caution: true });
  });

  it('keeps unknown and wrong-network token amounts in exact raw units', () => {
    const readout = verifyScannedText(encode(invokeWire([
      [USDC_E, TRANSFER, ['0x1234', '0x1', '0x0']],
      ['0x999', TRANSFER, ['0x1234', MAX_LIMB, MAX_LIMB]],
      ['0x999', APPROVE, ['0x1234', MAX_LIMB, MAX_LIMB]],
    ], SEPOLIA))).readout;
    const calls = callViews(readout.fields);
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(value(call.fields, 'Token contract')).toBe('Unknown token');
      expect(row(call.fields, 'Token contract').caution).toBe(true);
      expect(row(call.fields, 'Amount').icon).toBeNull();
      expect(row(call.fields, 'Amount').caution).toBe(true);
      expect(call.caution).toBeUndefined();
    }
    expect(value(calls[0].fields, 'Amount')).toBe('1 raw units');
    expect(value(calls[1].fields, 'Amount')).toBe(`${MAX_U256} raw units`);
    expect(value(calls[2].fields, 'Amount')).toBe('Unlimited');
  });

  it.each([
    [STRK, '0x123', ['0x1', '0x2', '0x3']],
    [STRK, TRANSFER, []],
    [STRK, TRANSFER, ['0x1234', '0x1']],
    [STRK, APPROVE, ['0x1234', '0x1', '0x0', '0x4']],
    [STRK, TRANSFER, ['0x1234', '0x100000000000000000000000000000000', '0x0']],
    [STRK, TRANSFER, ['0x1234', '0x0', '0x100000000000000000000000000000000']],
  ] as [string, string, string[]][])('shows every raw argument when a call cannot be interpreted safely', (contract, selector, args) => {
    const [call] = callViews(verifyScannedText(encode(invokeWire([[contract, selector, args]]))).readout.fields);
    expect(call.action).toBe('Unrecognised call');
    expect(call.caution).toBe(true);
    expect(value(call.fields, 'Contract address')).toBe(contract);
    expect(value(call.fields, 'Selector')).toBe(selector);
    expect(value(call.fields, 'Arguments (raw hex)')).toBe(args.length ? args.join('\n') : 'No arguments');
  });

  it('shows all calls in signed order, including a fee payment', () => {
    const readout = verifyScannedText(vectors.valid.find((vector) => vector.id === 'outsideExecution-sepolia')!.encoded).readout;
    const calls = callViews(readout.fields);
    expect(calls.map((call) => call.action)).toEqual(['Approve', 'Unrecognised call', 'Transfer']);
    expect(value(calls[2].fields, 'Amount')).toBe('0.1875 USDC');
    expect(readout.fields.slice(0, 2).map((field) => field.label)).toEqual(['Vault (sender)', 'Network']);
  });

  it.each([
    ['0xe8d4a51000', 'Up to 0.000001 STRK'],
    ['0xe8d4a51001', 'Up to 0.000002 STRK'],
    ['0x3635c9adc5dea00000', 'Up to 1,000 STRK'],
  ])('rounds a maximum fee of %s fri up to %s', (price, expected) => {
    const wire = { ...invokeWire(), r: [['0x1', price], ['0x0', '0x0'], ['0x0', '0x0']], t: '0x0' };
    expect(value(verifyScannedText(encode(wire)).readout.fields, 'Network fee')).toBe(expected);
  });

  it('sums all three resource limits and the per-L2-gas tip in exact fri', () => {
    const result = verifyScannedText(encode(invokeWire()));
    expect(row(result.readout.fields, 'Network fee').numeric).toBe(true);
    // 371 fri rounds up to the next millionth of a STRK, so "Up to" never understates the signed maximum.
    expect(value(result.readout.fields, 'Network fee')).toBe('Up to 0.000001 STRK');
    expect(result.readout.fields.map((field) => field.label)).not.toContain('Maximum fee (fri)');
    expect(value(result.readout.fields, 'Vault (sender)')).toBe('0x123');
    expect(result.readout.fields.map((field) => field.label)).toEqual([
      'Call 1 of 1', 'Amount', 'Vault (sender)', 'Recipient', 'Network', 'Network fee', 'Nonce', 'Token contract',
    ]);
    expect(value(result.readout.fields, 'Nonce')).toBe('9007199254740993');
    const bounds = {
      l1_gas: { max_amount: '0xffffffffffffffff', max_price_per_unit: '0xffffffffffffffffffffffffffffffff' },
      l1_data_gas: { max_amount: '0xffffffffffffffff', max_price_per_unit: '0xffffffffffffffffffffffffffffffff' },
      l2_gas: { max_amount: '0xffffffffffffffff', max_price_per_unit: '0xffffffffffffffffffffffffffffffff' },
    };
    expect(maximumFee({ resourceBounds: bounds, tip: '0xffffffffffffffff' })).toBe(
      3n * ((1n << 64n) - 1n) * ((1n << 128n) - 1n) + ((1n << 64n) - 1n) ** 2n,
    );
    const payload = decodeAirGapPayload(encode(invokeWire())) as AirGapInvokeV3;
    for (const bound of Object.values(payload.resourceBounds)) bound.max_amount = '0x0';
    expect(maximumFee(payload)).toBe(0n);
    expect(formatUnits(0n, 18)).toBe('0');
  });
});

describe('kind-specific signed readouts', () => {
  it('requires group values for disclosures and scalar values for presentation flags', () => {
    expectTypeOf<{ label: string; value: string; disclosure: true }>().not.toExtend<ReadoutField>();
    expectTypeOf<{ label: string; value: ReadoutField[]; numeric: true }>().not.toExtend<ReadoutField>();
  });

  it.each([
    [253402300798n, '253402300798 (9999-12-31T23:59:58.000Z)'],
    [253402300799n, '253402300799 (9999-12-31T23:59:59.000Z)'],
    [253402300800n, '253402300800'],
  ] as const)('shows the exact validity bound at %s seconds as %s', (seconds, expected) => {
    const fields = verifyScannedText(encode({ ...outsideWire(), eb: `0x${seconds.toString(16)}` })).readout.fields;
    expect(value(fields, 'Valid until')).toBe(expected);
  });

  it('shows unrestricted caller, exact validity bounds and supplementary UTC dates', () => {
    const fields = verifyScannedText(encode(outsideWire())).readout.fields;
    expect(value(fields, 'Allowed caller')).toBe('Any caller');
    expect(value(fields, 'Valid from')).toBe('0 (1970-01-01T00:00:00.000Z)');
    expect(value(fields, 'Valid until')).toBe('1893456000 (2030-01-01T00:00:00.000Z)');
    expect(value(fields, 'Outside-execution nonce')).toBe('9007199254740993');
    expect(fields.map((field) => field.label)).toEqual([
      'Call 1 of 1', 'Amount', 'Vault (sender)', 'Recipient', 'Network', 'Allowed caller', 'Valid from', 'Valid until',
      'Outside-execution nonce', 'Token contract',
    ]);
  });

  it('shows a restricted caller in full and huge validity bounds without numeric or date loss', () => {
    const fields = verifyScannedText(encode({ ...outsideWire(), ca: '0x123456789', ea: '0x20000000000001', eb: MAX_LIMB })).readout.fields;
    expect(value(fields, 'Allowed caller')).toBe('0x123456789');
    expect(value(fields, 'Valid from')).toBe('9007199254740993');
    expect(value(fields, 'Valid until')).toBe('340282366920938463463374607431768211455');
  });

  it.each(vectors.valid.filter((vector) => vector.payload.kind === 'message'))('preserves every domain, type and nested message field as text: $id', (vector) => {
    const result = verifyScannedText(vector.encoded);
    if (result.payload.kind !== 'message') throw new Error('Expected message');
    const fields = result.readout.fields;
    expect(value(fields, 'Vault address')).toBe(result.payload.vaultAddress);
    expect(value(fields, 'Primary type')).toBe(result.payload.typedData.primaryType);
    expectTree(row(fields, 'Domain'), result.payload.typedData.domain);
    expectTree(row(fields, 'Message'), result.payload.typedData.message);
    expectTree(row(fields, 'Type definitions'), result.payload.typedData.types);
    expect(callViews(fields)).toEqual([]);
  });

  it('preserves hostile text, nested custom fields and all array items without running or truncating them', () => {
    const fixture = vectors.valid.find((vector) => vector.id === 'message-sepolia')!;
    const payload = decodeAirGapPayload(fixture.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData.message = {
      ...payload.typedData.message,
      items: [{ text: '<img src=x onerror=alert(1)>', nonce: '0x1' }, { text: '', nonce: '0x2' }],
    };
    const fields = verifyScannedText(encodeAirGapMessage(payload)).readout.fields;
    const message = row(fields, 'Message').value as ReadoutField[];
    expect(value(row(message, '"details"').value as ReadoutField[], '"text"')).toContain('<script>');
    expectTree(row(fields, 'Message'), payload.typedData.message);
  });

  it('distinguishes empty values and literal (empty) strings throughout nested signed messages', () => {
    const vector = vectors.valid.find((vector) => vector.id === 'message-sepolia')!;
    const payload = decodeAirGapPayload(vector.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData.types.Request = [
      { name: 'text', type: 'string' },
      { name: 'tags', type: 'string*' },
      { name: 'details', type: 'Details' },
      { name: 'items', type: 'Details*' },
    ];
    payload.typedData.types.Details.push({ name: 'tags', type: 'string*' });
    payload.typedData.message = {
      text: '', tags: [],
      details: { text: '', nonce: '0x0', tags: [] },
      items: [{ text: 'Keep <img src=x>', nonce: '0x1', tags: ['', '(empty)', 'keep'] }],
    };
    const expectedHash = hashAirGapPayload(payload);
    const result = verifyScannedText(encodeAirGapMessage(payload));
    expectTree(row(result.readout.fields, 'Message'), payload.typedData.message);
    expect(result.payload).toEqual(payload);
    expect(result.hash).toBe(expectedHash);
  });

  it('does not present unused message type definitions as signed content', () => {
    const vector = vectors.valid.find((vector) => vector.id === 'message-sepolia')!;
    const original = verifyScannedText(vector.encoded);
    const payload = decodeAirGapPayload(vector.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData.types.UnsignedNotice = [{ name: 'Sponsored by Xverse', type: 'string' }];
    const changed = verifyScannedText(encodeAirGapMessage(payload));
    expect(changed.hash).toBe(original.hash);
    expect(changed.readout).toEqual(original.readout);
  });

  it.each([
    ['\uFE0F', '\\u{FE0F}'],
  ])('escapes signed type names, selectors and message values as %j → %s without changing the hash', (controls, escaped) => {
    const vector = vectors.valid.find((vector) => vector.id === 'message-sepolia')!;
    const payload = decodeAirGapPayload(vector.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    const primaryType = `Request${controls}`;
    const member = `text 中文${controls}`;
    payload.typedData.primaryType = primaryType;
    payload.typedData.types[primaryType] = [
      { name: member, type: 'string' },
      { name: 'entrypoint', type: 'selector' },
    ];
    payload.typedData.message = { [member]: 'Pay', entrypoint: `approve${controls}` };
    const expectedHash = hashAirGapPayload(payload);
    const result = verifyScannedText(encodeAirGapMessage(payload));
    expect(value(result.readout.fields, 'Primary type')).toBe(`Request${escaped}`);
    const message = row(result.readout.fields, 'Message').value as ReadoutField[];
    expect(message.map((field) => field.label)).toContain(`"text 中文${escaped}"`);
    expect(value(message, '"entrypoint"')).toBe(`"approve${escaped}"`);
    const types = row(result.readout.fields, 'Type definitions');
    expect(types.disclosure).toBe(true);
    const members = row(types.value as ReadoutField[], `"Request${escaped}"`).value as ReadoutField[];
    expect(value(members[0].value as ReadoutField[], '"name"')).toBe(`"text 中文${escaped}"`);
    expect(result.payload).toEqual(payload);
    expect(result.hash).toBe(expectedHash);
  });

  it.each(
    [
      '\t', '\n', '\r', '\u0000', '\u001F', '\u007F', '\u0085',
      '\u202E', '\u200B', '\uFEFF', '\u{E0001}', '\u2028', '\u2029',
    ].flatMap((control) => ['primary type', 'member name', 'selector', 'string value'].map((field) => [control, field])),
  )('refuses %j in a signed %s before producing a readout or hash', (control, field) => {
    const vector = vectors.valid.find((vector) => vector.id === 'message-sepolia')!;
    const payload = decodeAirGapPayload(vector.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData.types.Request = [{ name: 'text', type: 'string' }, { name: 'entrypoint', type: 'selector' }];
    payload.typedData.message = { text: 'Pay', entrypoint: 'approve' };
    if (field === 'primary type') {
      payload.typedData.primaryType = `Request${control}Name`;
      payload.typedData.types[payload.typedData.primaryType] = payload.typedData.types.Request;
    } else if (field === 'member name') {
      payload.typedData.types.Request[0].name = `text${control}Name`;
      payload.typedData.message = { [`text${control}Name`]: 'Pay', entrypoint: 'approve' };
    } else if (field === 'selector') {
      payload.typedData.message = { ...payload.typedData.message, entrypoint: `approve${control}` };
    } else {
      payload.typedData.message = { ...payload.typedData.message, text: `Pay${control}now` };
    }
    const refusal = expect.objectContaining({ code: 'invalid' });
    expect(() => encodeAirGapMessage(payload)).toThrow(refusal);
    expect(() => hashAirGapPayload(payload)).toThrow(refusal);
    // Raw envelopes must exercise the scanner boundary without passing through the guarded encoder.
    const scanned = encode({ v: '0x1', k: 'message', a: payload.vaultAddress, td: payload.typedData });
    expect(() => verifyScannedText(scanned)).toThrow(AirGapDecodeError);
    expect(() => verifyScannedText(scanned)).toThrow(refusal);
  });

  it('includes all signed custom type definitions reached through enum variants and tuple members', () => {
    const vector = vectors.valid.find((vector) => vector.id === 'message-sepolia')!;
    const payload = decodeAirGapPayload(vector.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData = {
      ...payload.typedData,
      primaryType: 'Action',
      types: {
        StarknetDomain: payload.typedData.types.StarknetDomain,
        Action: [{ name: 'operation', type: 'enum', contains: 'Operation' }],
        Operation: [{ name: 'Transfer', type: '(Details,u128)' }, { name: 'Noop', type: '()' }],
        Details: [{ name: 'recipient', type: 'ContractAddress' }],
      },
      message: { operation: { Transfer: [{ recipient: '0x1234' }, '9007199254740993'] } },
    };
    const fields = verifyScannedText(encodeAirGapMessage(payload)).readout.fields;
    expectTree(row(fields, 'Type definitions'), payload.typedData.types);
    expectTree(row(fields, 'Message'), payload.typedData.message);
  });

  it('shows deployment class, all constructor data, address and the same exact fee calculation', () => {
    const vector = vectors.valid.find((vector) => vector.id === 'deployAccountV3-mainnet')!;
    const result = verifyScannedText(vector.encoded);
    if (result.payload.kind !== 'deployAccountV3') throw new Error('Expected deployment');
    expect(value(result.readout.fields, 'Vault address')).toBe(result.payload.accountAddress);
    expect(value(result.readout.fields, 'Account class')).toBe(result.payload.classHash);
    expect(value(result.readout.fields, 'Constructor data')).toBe(result.payload.constructorCalldata.join('\n'));
    const fri = maximumFee(result.payload);
    const shown = (fri + 10n ** 12n - 1n) / 10n ** 12n * 10n ** 12n;
    expect(value(result.readout.fields, 'Network fee')).toBe(`Up to ${groupThousands(formatUnits(shown, 18))} STRK`);
    expect(callViews(result.readout.fields)).toEqual([]);
  });

  it('shows all member keys and the signer and states only matching private-key approvals do not move funds', () => {
    for (const vector of vectors.valid) {
      const { payload, readout } = verifyScannedText(vector.encoded);
      if (payload.kind === 'vaultPrivateKeyApproval') {
        expect(value(readout.fields, 'Vault address')).toBe(payload.vaultAddress);
        expect(value(readout.fields, 'Member public keys')).toBe(payload.memberPublicKeys.join('\n'));
        expect(value(readout.fields, 'Signer public key')).toBe(payload.signerPublicKey);
        expect(readout.statement).toContain('A matching approval of this kind does not move funds.');
        expect(readout.statement).toContain("This approval seals and submits an encrypted viewing-key share for the vault's members.");
        expect(readout.statement).toContain('Approve only if you started this setup.');
      } else expect(readout.statement).toBeUndefined();
    }
  });
});
