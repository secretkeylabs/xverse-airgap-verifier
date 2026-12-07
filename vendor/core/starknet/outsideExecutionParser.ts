import type { TypedData } from '@starknet-io/types-js';
import { encode, num, OutsideExecutionTypesV1, OutsideExecutionTypesV2, type Call } from 'starknet';
import { feltValue } from './feltValue';

export class OutsideExecutionShapeError extends Error {
  constructor(readonly detail: string) {
    super(detail);
    this.name = 'OutsideExecutionShapeError';
  }
}

const fail = (detail: string): never => {
  throw new OutsideExecutionShapeError(detail);
};

export type OutsideExecutionRevision = '1' | '2';

export interface ParsedOutsideExecution {
  /** The calls the signature would authorize, in the order the account will execute them. */
  calls: Call[];
  revision: OutsideExecutionRevision;
  /** Address allowed to relay the execution (`ANY_CALLER` felt when unrestricted). */
  caller: string;
  nonce: string;
  /** SNIP-9 validity window, unix seconds: the account executes only while `after < now < before`. */
  executeAfter: bigint;
  executeBefore: bigint;
}

/** SNIP-9 declares both validity bounds as u128 (revision 1) — a larger value cannot be hashed as one. */
const U128_MAX = (1n << 128n) - 1n;

/** The Stark field prime: every hashed value must lie in `[0, P)`, or the hash itself is undefined. */
const FIELD_PRIME = (1n << 251n) + 17n * (1n << 192n) + 1n;

type TypeMember = { name: string; type: string };

/** starknet.js's canonical type maps are mutable; snapshot at module load so nothing can later
 * widen the schema this guard validates against. */
const freezeSchema = (types: object): Record<string, TypeMember[]> => {
  const snapshot = JSON.parse(JSON.stringify(types)) as Record<string, TypeMember[]>;
  Object.values(snapshot).forEach((members) => {
    members.forEach((member) => Object.freeze(member));
    Object.freeze(members);
  });
  return Object.freeze(snapshot);
};

/** Per-revision schema: the canonical `types` map plus the member names we read out of `message`. */
const SCHEMAS = {
  '1': {
    types: freezeSchema(OutsideExecutionTypesV1),
    domainType: 'StarkNetDomain',
    callsMember: 'calls',
    callType: 'OutsideCall',
    callerMember: 'caller',
    nonceMember: 'nonce',
    executeAfterMember: 'execute_after',
    executeBeforeMember: 'execute_before',
    toMember: 'to',
    selectorMember: 'selector',
    calldataMember: 'calldata',
    domainVersion: '1',
    /** Revision-0 domains carry no `revision` member. */
    domainRevision: undefined,
  },
  '2': {
    types: freezeSchema(OutsideExecutionTypesV2),
    domainType: 'StarknetDomain',
    callsMember: 'Calls',
    callType: 'Call',
    callerMember: 'Caller',
    nonceMember: 'Nonce',
    executeAfterMember: 'Execute After',
    executeBeforeMember: 'Execute Before',
    toMember: 'To',
    selectorMember: 'Selector',
    calldataMember: 'Calldata',
    domainVersion: '2',
    /** SNIP-12 revision 1 — the only revision the V2 structs hash under. */
    domainRevision: '1',
  },
} as const;

export const OUTSIDE_EXECUTION_DOMAIN_NAME = 'Account.execute_from_outside';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Exact member-list equality, order included — SNIP-12 hashes members in declaration order. */
const sameMembers = (actual: unknown, expected: readonly TypeMember[]): boolean => {
  if (!Array.isArray(actual) || actual.length !== expected.length) {
    return false;
  }
  return expected.every((member, index) => {
    const candidate = actual[index];
    return isRecord(candidate) && candidate.name === member.name && candidate.type === member.type;
  });
};

/** The revision whose canonical structs the typed data declares, or undefined for neither. */
const matchRevision = (types: Record<string, unknown>): OutsideExecutionRevision | undefined => {
  for (const revision of ['2', '1'] as const) {
    const schema = SCHEMAS[revision];
    const canonicalTypeNames = Object.keys(schema.types);
    const actualTypeNames = Object.keys(types);
    const declaresAll =
      actualTypeNames.length === canonicalTypeNames.length &&
      canonicalTypeNames.every(
        (structName) => structName in types && sameMembers(types[structName], schema.types[structName]),
      );
    if (declaresAll) {
      return revision;
    }
  }
  return undefined;
};

/** Normalized felt hex, or a refusal — every value the account hashes must be a felt in the Stark
 * field. Every conversion or range failure is a shape refusal here: starknet.js would otherwise
 * surface it as a raw error at hashing time, in privacy flows only after the proof and device work. */
const requireFelt = (value: unknown, what: string): string => {
  let felt: bigint;
  try {
    // `BigInt(1.5)` and `BigInt('abc')` throw; both are refusals, not crashes.
    if (typeof value === 'bigint') {
      felt = value;
    } else if (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) {
      felt = BigInt(typeof value === 'string' ? value.trim() : value);
    } else {
      return fail(`${what} is not a felt`);
    }
  } catch {
    return fail(`${what} is not a felt`);
  }
  if (felt < 0n || felt >= FIELD_PRIME) {
    return fail(`${what} is outside the Stark field`);
  }
  return encode.sanitizeHex(num.toHex(felt));
};

/** Refuses unless the record's own keys are exactly `expected` — no extras, none missing. */
const requireExactKeys = (record: Record<string, unknown>, expected: readonly string[], what: string): void => {
  const actual = Object.keys(record);
  const extra = actual.filter((key) => !expected.includes(key));
  if (extra.length > 0) {
    // A key that is not in `types` is not part of the signed hash, so it can differ freely from
    // what actually executes. There is no benign reason for one to be here.
    fail(`${what} carries undeclared field(s) ${extra.join(', ')} that the signature does not cover`);
  }
  const missing = expected.filter((key) => !(key in record));
  if (missing.length > 0) {
    fail(`${what} is missing declared field(s) ${missing.join(', ')}`);
  }
};

/** The chain id hashes as a felt (revision 0) or short string (revision 1): a felt-parseable value,
 * or a non-empty string of at most 31 ASCII characters that `encodeShortString` can encode. */
const isHashableChainId = (value: unknown): boolean => {
  const felt = feltValue(value);
  if (felt !== undefined) {
    return felt >= 0n && felt < FIELD_PRIME;
  }
  return typeof value === 'string' && value.length > 0 && value.length <= 31 && /^[\x20-\x7e]*$/.test(value);
};

const requireLength = (value: unknown, actualLength: number, what: string): void => {
  const declared = requireFelt(value, what);
  if (BigInt(declared) !== BigInt(actualLength)) {
    fail(`${what} declares ${declared} but the array holds ${actualLength} entries`);
  }
};

/** Mirrors starknet.js `isHex`, which decides how a SNIP-12 `selector` member is encoded. */
const HEX_STRING = /^0[xX][0-9a-fA-F]*$/;

/**
 * A V2 `Selector` is a SNIP-12 `selector`, not a `felt`: starknet.js hashes a hex string as the
 * felt it spells, but any other string as `getSelectorFromName(string)` — an entrypoint *name*. A
 * decimal-form selector therefore reads as the transfer selector here while the signature commits
 * to the hash of the digits, so the message the guard reports is not the one the signature
 * authorizes. Only the hex form is accepted; V1 declares its selector as a felt and keeps felt rules.
 */
const requireHexSelector = (value: unknown, what: string): string => {
  if (typeof value !== 'string' || !HEX_STRING.test(value)) {
    return fail(`${what} is not a hex selector (SNIP-12 hashes a non-hex selector as an entrypoint name)`);
  }
  return requireFelt(value, what);
};

export function parseOutsideExecutionTypedData(typedData: TypedData | undefined): ParsedOutsideExecution {
  if (!typedData || !isRecord(typedData.types) || typeof typedData.primaryType !== 'string') {
    return fail('typed data is not a SNIP-12 message');
  }
  if (typedData.primaryType !== 'OutsideExecution') {
    return fail(`primaryType is "${typedData.primaryType}", expected OutsideExecution`);
  }

  const revision = matchRevision(typedData.types as Record<string, unknown>);
  if (!revision) {
    return fail('types do not declare a canonical SNIP-9 outside-execution schema');
  }
  const schema = SCHEMAS[revision];

  const domain = typedData.domain as Record<string, unknown> | undefined;
  if (!isRecord(domain)) {
    return fail('typed data carries no domain');
  }
  // The domain is hashed from its declared members exactly like the message: a missing one makes
  // starknet.js throw at signing, and an undeclared one is outside the signature.
  requireExactKeys(
    domain,
    schema.types[schema.domainType].map((member) => member.name),
    'outside-execution domain',
  );
  if (domain.name !== OUTSIDE_EXECUTION_DOMAIN_NAME) {
    return fail(`domain name is "${String(domain.name)}", expected ${OUTSIDE_EXECUTION_DOMAIN_NAME}`);
  }
  if (String(domain.version) !== schema.domainVersion) {
    return fail(`domain version is "${String(domain.version)}", expected ${schema.domainVersion}`);
  }
  if (schema.domainRevision !== undefined && String(domain.revision) !== schema.domainRevision) {
    return fail(`domain revision is "${String(domain.revision)}", expected ${schema.domainRevision}`);
  }
  if (!isHashableChainId(domain.chainId)) {
    return fail('domain chainId is not a felt or short string');
  }

  const message = typedData.message as Record<string, unknown> | undefined;
  if (!isRecord(message)) {
    return fail('typed data carries no message');
  }

  const declaredMembers = schema.types.OutsideExecution.map((member) => member.name);
  requireExactKeys(message, declaredMembers, 'outside-execution message');

  const rawCalls = message[schema.callsMember];
  if (!Array.isArray(rawCalls)) {
    return fail(`message.${schema.callsMember} is not an array`);
  }
  if (revision === '1') {
    requireLength(message.calls_len, rawCalls.length, 'message.calls_len');
  }

  const declaredCallMembers = schema.types[schema.callType].map((member) => member.name);

  const calls = rawCalls.map((rawCall, index): Call => {
    if (!isRecord(rawCall)) {
      return fail(`call #${index} is not an object`);
    }
    requireExactKeys(rawCall, declaredCallMembers, `call #${index}`);

    const rawCalldata = rawCall[schema.calldataMember];
    if (!Array.isArray(rawCalldata)) {
      return fail(`call #${index} calldata is not an array`);
    }
    if (revision === '1') {
      requireLength(rawCall.calldata_len, rawCalldata.length, `call #${index} calldata_len`);
    }

    return {
      contractAddress: requireFelt(rawCall[schema.toMember], `call #${index} target`),
      // Kept as the raw selector felt: the guard compares selectors numerically, and resolving it
      // to a name here would only add a lossy lookup between decode and comparison.
      entrypoint:
        revision === '2'
          ? requireHexSelector(rawCall[schema.selectorMember], `call #${index} selector`)
          : requireFelt(rawCall[schema.selectorMember], `call #${index} selector`),
      calldata: rawCalldata.map((value, position) => requireFelt(value, `call #${index} calldata[${position}]`)),
    };
  });

  // The validity window is hashed like every other member: a value starknet.js cannot encode makes
  // the signing step throw — in privacy flows only after the proof and device work are spent — so a
  // malformed or out-of-range bound is a shape refusal here, before anything is built.
  const executeAfter = BigInt(requireFelt(message[schema.executeAfterMember], 'message execute_after'));
  const executeBefore = BigInt(requireFelt(message[schema.executeBeforeMember], 'message execute_before'));
  if (executeAfter > U128_MAX || executeBefore > U128_MAX) {
    return fail('message validity window is out of the u128 range');
  }
  if (executeAfter >= executeBefore) {
    return fail(`message validity window is empty (execute_after ${executeAfter} >= execute_before ${executeBefore})`);
  }

  return {
    calls,
    revision,
    caller: requireFelt(message[schema.callerMember], 'message caller'),
    nonce: requireFelt(message[schema.nonceMember], 'message nonce'),
    executeAfter,
    executeBefore,
  };
}
