import { describe, expect, it } from 'vitest';
import { OutsideExecutionTypesV2 } from 'starknet';
import {
  AirGapDecodeError,
  decodeAirGapPayload,
  verifyAirGapCode,
  hashAirGapPayload,
  encodeAirGapDeployAccountV3,
  encodeAirGapInvokeV3,
  encodeAirGapMessage,
  encodeAirGapOutsideExecution,
  encodeAirGapVaultPrivateKeyApproval,
  type AirGapPayload,
} from '../src/airgap';
import vectors from '../vendor/core/airgap/vectors.json';

function encode(payload: AirGapPayload): string {
  switch (payload.kind) {
    case 'invokeV3':
      return encodeAirGapInvokeV3({
        ...payload,
        chain: 'starknet',
        signingMode: 'native-frozen-hash',
        needsDeploy: false,
        txHashHex: 'ignored',
        calls: payload.calls.map((call) => ({
          ...call,
          entrypoint: 'transfer',
        })),
      });
    case 'deployAccountV3':
      return encodeAirGapDeployAccountV3(payload);
    case 'message':
      return encodeAirGapMessage(payload);
    case 'vaultPrivateKeyApproval':
      return encodeAirGapVaultPrivateKeyApproval({
        ...payload,
        chainName: payload.chainId === '0x534e5f4d41494e' ? 'SN_MAIN' : 'SN_SEPOLIA',
      });
    case 'outsideExecution':
      return encodeAirGapOutsideExecution({
        vaultAddress: payload.vaultAddress,
        typedData: {
          types: OutsideExecutionTypesV2,
          primaryType: 'OutsideExecution',
          domain: { name: 'Account.execute_from_outside', version: '2', chainId: payload.chainId, revision: '1' },
          message: {
            Caller: payload.caller,
            Nonce: payload.nonce,
            'Execute After': payload.executeAfter,
            'Execute Before': payload.executeBefore,
            Calls: payload.calls.map((call) => ({
              To: call.contractAddress,
              Selector: call.selector,
              Calldata: call.calldata,
            })),
          },
        },
      });
  }
}

describe('checking verification codes without the extension', () => {
  it('runs the complete pinned corpus', () => {
    expect([vectors.valid.length, vectors.tampered.length, vectors.rejected.length]).toEqual([13, 57, 54]);
  });
  it.each(vectors.valid)('rebuilds the independently expected hash and exact signed data: $id', (vector) => {
    const payload = decodeAirGapPayload(vector.encoded);
    expect(payload).toEqual(vector.payload);
    expect(verifyAirGapCode(vector.encoded)).toEqual({ payload, hash: vector.expectedHash });
    expect(hashAirGapPayload(payload)).toBe(vector.expectedHash);
  });

  it.each(vectors.tampered)('detects changed signed content: $id', (vector) => {
    if ('error' in vector) {
      expect(() => verifyAirGapCode(vector.encoded)).toThrow(expect.objectContaining({ code: vector.error }));
    } else {
      const original = vectors.valid.find((item) => item.id === vector.originalId)!;
      expect(verifyAirGapCode(vector.encoded).hash).toBe(vector.expectedHash);
      expect(vector.expectedHash).not.toBe(original.expectedHash);
    }
  });

  it.each(vectors.rejected)('refuses unreadable or unsupported input and recovers: $id', (vector) => {
    expect(() => verifyAirGapCode(vector.encoded)).toThrow(AirGapDecodeError);
    expect(() => verifyAirGapCode(vector.encoded)).toThrow(expect.objectContaining({ code: vector.error }));
    expect(verifyAirGapCode(vectors.valid[0].encoded).hash).toBe(vectors.valid[0].expectedHash);
  });

  it('covers every kind and every public refusal category', () => {
    expect(new Set(vectors.valid.map((vector) => vector.payload.kind))).toEqual(
      new Set(['invokeV3', 'outsideExecution', 'deployAccountV3', 'message', 'vaultPrivateKeyApproval']),
    );
    expect(new Set(vectors.rejected.map((vector) => vector.error))).toEqual(
      new Set(['notXverseCode', 'newerVersion', 'unsupportedKind', 'unsupportedNetwork', 'invalid']),
    );
  });

  it.each(vectors.valid)('lets independent callers produce a code with the same signed content: $id', (vector) => {
    const payload = decodeAirGapPayload(vector.encoded);
    expect(decodeAirGapPayload(encode(payload))).toEqual(payload);
  });

  it('distinguishes adjacent signed integers above JavaScript number precision', () => {
    const original = verifyAirGapCode(vectors.valid[0].encoded);
    if (original.payload.kind !== 'invokeV3') throw new Error('Expected invoke fixture');
    expect(BigInt(original.payload.nonce)).toBe(9007199254740993n);
    const changed = { ...original.payload, nonce: '0x20000000000002' };
    const result = verifyAirGapCode(encode(changed));
    expect(result.payload).toEqual(changed);
    expect(result.hash).not.toBe(original.hash);
  });

  it('preserves a near-prime felt and both maximum u256 limbs exactly', () => {
    const { payload } = verifyAirGapCode(vectors.valid[0].encoded);
    if (payload.kind !== 'invokeV3') throw new Error('Expected invoke fixture');
    const [felt, low, high] = payload.calls[0].calldata.map(BigInt);
    expect(felt).toBe((1n << 251n) + 17n * (1n << 192n));
    expect(low).toBe((1n << 128n) - 1n);
    expect(high).toBe((1n << 128n) - 1n);
    expect(low + (high << 128n)).toBe((1n << 256n) - 1n);
    expect(verifyAirGapCode(encode(payload)).payload).toEqual(payload);
  });
});
