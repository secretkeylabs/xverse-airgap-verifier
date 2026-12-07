import { shortString, type TypedData } from 'starknet';
import {
  AIR_GAP_MAX_DEPTH,
  AIR_GAP_MAX_JSON_BYTES,
  AIR_GAP_MAX_NODES,
  AirGapDecodeError,
  FIELD_PRIME,
  assertKeys,
  invalid,
  quantityHex,
  readChainId,
  readRecord,
  type AirGapChainId,
} from './common';

/** Bound direct API inputs too, before recursive schema validation or hashing. */
export function readSigningJson(value: unknown): unknown {
  let nodes = 0;
  let characters = 0;
  const ancestors = new Set<object>();
  function visit(item: unknown, depth: number): unknown {
    if (++nodes > AIR_GAP_MAX_NODES || depth > AIR_GAP_MAX_DEPTH) invalid();
    if (typeof item === 'string') {
      characters += item.length;
      if (characters > AIR_GAP_MAX_JSON_BYTES) invalid();
      return item;
    }
    if (typeof item === 'number') {
      if (!Number.isSafeInteger(item)) invalid();
      return item;
    }
    if (item === null || typeof item === 'boolean') return item;
    if (!item || typeof item !== 'object' || ancestors.has(item)) invalid();
    ancestors.add(item);
    let result: unknown;
    if (Array.isArray(item)) {
      if (item.length > AIR_GAP_MAX_NODES || Object.keys(item).length !== item.length) invalid();
      result = Array.from(item, (child) => visit(child, depth + 1));
    } else {
      const prototype = Object.getPrototypeOf(item);
      if (prototype !== Object.prototype && prototype !== null) invalid();
      result = Object.fromEntries(
        Object.entries(item).map(([key, child]) => {
          characters += key.length;
          if (++nodes > AIR_GAP_MAX_NODES || characters > AIR_GAP_MAX_JSON_BYTES) invalid();
          return [key, visit(child, depth + 1)];
        }),
      );
    }
    ancestors.delete(item);
    return result;
  }
  const result = visit(value, 0);
  if (new TextEncoder().encode(JSON.stringify(result)).length > AIR_GAP_MAX_JSON_BYTES) invalid();
  return result;
}

export function readSnip12ChainId(value: unknown): AirGapChainId {
  if (typeof value !== 'string') invalid();
  if (value === 'SN_MAIN' || value === 'SN_SEPOLIA') return readChainId(shortString.encodeShortString(value));
  if (/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(value)) return readChainId(quantityHex(value));
  if (/^[\x20-\x7e]{1,31}$/.test(value)) throw new AirGapDecodeError('unsupportedNetwork');
  return invalid();
}

type Member = { name: string; type: string; contains?: string };
type Types = Record<string, Member[]>;
const PRESETS: Types = {
  u256: [
    { name: 'low', type: 'u128' },
    { name: 'high', type: 'u128' },
  ],
  TokenAmount: [
    { name: 'token_address', type: 'ContractAddress' },
    { name: 'amount', type: 'u256' },
  ],
  NftId: [
    { name: 'collection_address', type: 'ContractAddress' },
    { name: 'token_id', type: 'u256' },
  ],
};
const SCALARS = new Set([
  'felt',
  'shortstring',
  'string',
  'selector',
  'ContractAddress',
  'ClassHash',
  'u128',
  'i128',
  'timestamp',
  'bool',
]);
const SPECIAL_TYPES = new Set(['enum', 'merkletree', ...SCALARS]);

function assertDisplayableText(value: string): void {
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(value)) invalid();
}

function nameString(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    /["\\,:()*]/.test(value) ||
    Object.hasOwn(Object.prototype, value)
  )
    invalid();
  assertDisplayableText(value);
  return value;
}

function tupleTypes(value: string): string[] {
  if (!/^\(.*\)$/.test(value)) invalid();
  const inner = value.slice(1, -1);
  if (inner === '') return [];
  const types = inner.split(',');
  if (types.some((type) => type === '' || /[()]/.test(type))) invalid();
  return types;
}

function parseSnip12Types(
  rawTypes: Record<string, unknown>,
  revision: '0' | '1',
): { types: Types; enumTypes: Set<string> } {
  const enumTypes = new Set<string>();
  const types: Types = Object.fromEntries(
    Object.entries(rawTypes).map(([name, members]) => {
      nameString(name);
      if (SPECIAL_TYPES.has(name) || (revision === '1' && Object.hasOwn(PRESETS, name)) || !Array.isArray(members))
        invalid();
      const seen = new Set<string>();
      return [
        name,
        members.map((item) => {
          const member = readRecord(item);
          const field = nameString(member.name);
          if (seen.has(field) || typeof member.type !== 'string' || member.type.length === 0) invalid();
          seen.add(field);
          if (member.type === 'merkletree') invalid();
          if (member.type === 'enum') {
            assertKeys(member, ['name', 'type', 'contains']);
            if (revision !== '1') invalid();
            enumTypes.add(nameString(member.contains));
          } else assertKeys(member, ['name', 'type']);
          return member as Member;
        }),
      ];
    }),
  );
  return { types, enumTypes };
}

function assertDomainSchema(types: Types, domainType: string, revision: '0' | '1'): void {
  const domainFields = revision === '1' ? ['name', 'version', 'chainId', 'revision'] : ['name', 'version', 'chainId'];
  const domainMembers = types[domainType];
  if (
    domainMembers.length !== domainFields.length ||
    domainMembers.some(
      (member, index) =>
        member.name !== domainFields[index] || member.type !== (revision === '1' ? 'shortstring' : 'felt'),
    )
  )
    invalid();
}

type Snip12Schema = { types: Types; enumTypes: Set<string>; revision: '0' | '1' };
type TypeGraphContext = Snip12Schema & { visiting: Set<string>; dependencySteps: number };

function checkType(context: TypeGraphContext, type: string, depth: number, enumTarget = false): void {
  const { types, enumTypes, revision } = context;
  // The SDK expands dependency paths again for each branch, even in an acyclic graph.
  if (++context.dependencySteps > AIR_GAP_MAX_NODES || depth > AIR_GAP_MAX_DEPTH) invalid();
  // An empty variant list would hash exactly like an empty struct.
  if (enumTarget && (!Object.hasOwn(types, type) || types[type].length === 0)) invalid();
  if (type.endsWith('*')) {
    // The SDK collects only one array suffix and does not expand arrays of tuples.
    if (type.endsWith('**') || type.startsWith('(')) invalid();
    checkType(context, type.slice(0, -1), depth + 1);
    return;
  }
  if (SCALARS.has(type) || (revision === '1' && Object.hasOwn(PRESETS, type))) return;
  if (!Object.hasOwn(types, type) || context.visiting.has(type) || enumTypes.has(type) !== enumTarget) invalid();
  context.visiting.add(type);
  for (const member of types[type]) {
    if (enumTarget) {
      if (++context.dependencySteps > AIR_GAP_MAX_NODES || depth + 1 > AIR_GAP_MAX_DEPTH) invalid();
      tupleTypes(member.type).forEach((subtype) => checkType(context, subtype, depth + 2));
    } else if (member.type === 'enum') {
      checkType(context, member.contains!, depth + 1, true);
    } else checkType(context, member.type, depth + 1);
  }
  context.visiting.delete(type);
}

function validateTypeGraph(schema: Snip12Schema): void {
  const context: TypeGraphContext = { ...schema, visiting: new Set<string>(), dependencySteps: 0 };
  Object.keys(schema.types).forEach((type) => checkType(context, type, 0, schema.enumTypes.has(type)));
}

function validateScalarValue(type: string, value: unknown, revision: '0' | '1'): void {
  if (type.startsWith('(')) invalid();
  if (type === 'bool') {
    if (typeof value !== 'boolean') invalid();
    return;
  }
  if (type === 'string') {
    if (typeof value !== 'string') invalid();
    assertDisplayableText(value);
    if (revision === '1') return;
    type = 'felt';
  }
  if (typeof value !== 'string' && typeof value !== 'number') invalid();
  const text = String(value);
  if (type === 'selector' && !/^0[xX]/.test(text)) {
    if (typeof value !== 'string' || value.length === 0) invalid();
    assertDisplayableText(value);
    return;
  }
  if (type === 'felt' || type === 'shortstring' || (type === 'selector' && /^0[xX]/.test(text))) {
    if (!/^(?:0[xX][0-9a-fA-F]+|[0-9]+)$/.test(text)) {
      if (
        type === 'selector' ||
        /^0[xX]/.test(text) ||
        typeof value !== 'string' ||
        value.length === 0 ||
        value.length > 31 ||
        Array.from(value).some((character) => character.charCodeAt(0) < 0x20 || character.charCodeAt(0) >= 0x7f)
      )
        invalid();
      // starknet.js tries BigInt before encoding short-string text.
      try {
        BigInt(text);
      } catch {
        return;
      }
      invalid();
    }
    quantityHex(text.replace(/^0X/, '0x'));
    return;
  }
  if (!/^(?:0x[0-9a-fA-F]+|-?[0-9]+)$/.test(text)) invalid();
  const numeric = BigInt(text);
  if (type === 'i128') {
    if (numeric < -(1n << 127n) || numeric >= 1n << 127n) invalid();
  } else if (numeric < 0n || numeric >= (type === 'u128' || type === 'timestamp' ? 1n << 128n : FIELD_PRIME)) invalid();
}

function validateTypedValue(
  schema: Snip12Schema,
  type: string,
  value: unknown,
  depth: number,
  contains?: string,
): void {
  const { types, revision } = schema;
  if (depth > AIR_GAP_MAX_DEPTH) invalid();
  if (Object.hasOwn(types, type) || (revision === '1' && Object.hasOwn(PRESETS, type))) {
    const members = Object.hasOwn(types, type) ? types[type] : PRESETS[type];
    const record = readRecord(value);
    assertKeys(
      record,
      members.map((member) => member.name),
    );
    members.forEach((member) =>
      validateTypedValue(schema, member.type, record[member.name], depth + 1, member.contains),
    );
    return;
  }
  if (type.endsWith('*')) {
    if (!Array.isArray(value)) invalid();
    value.forEach((item) => validateTypedValue(schema, type.slice(0, -1), item, depth + 1));
    return;
  }
  if (type === 'enum') {
    const record = readRecord(value);
    const keys = Object.keys(record);
    if (keys.length !== 1 || !contains) invalid();
    const variant = types[contains].find((member) => member.name === keys[0]);
    if (!variant) invalid();
    const subtypes = tupleTypes(variant.type);
    const tuple = record[keys[0]];
    if (!Array.isArray(tuple) || tuple.length !== subtypes.length) invalid();
    subtypes.forEach((subtype, index) => validateTypedValue(schema, subtype, tuple[index], depth + 1));
    return;
  }
  validateScalarValue(type, value, revision);
}

/** Validates the carried schema and every displayed value, including fields the SDK would ignore. */
export function readSnip12TypedData(value: unknown): {
  typedData: TypedData;
  chainId: AirGapChainId;
  revision: '0' | '1';
} {
  const data = readRecord(readSigningJson(value));
  assertKeys(data, ['types', 'primaryType', 'domain', 'message']);
  const rawTypes = readRecord(data.types);
  const domain = readRecord(data.domain);
  const revision =
    Object.hasOwn(rawTypes, 'StarknetDomain') && String(domain.revision) === '1'
      ? '1'
      : Object.hasOwn(rawTypes, 'StarkNetDomain') && (domain.revision ?? '0') === '0'
        ? '0'
        : invalid();
  const domainType = revision === '1' ? 'StarknetDomain' : 'StarkNetDomain';
  const { types, enumTypes } = parseSnip12Types(rawTypes, revision);
  assertDomainSchema(types, domainType, revision);
  const primaryType = nameString(data.primaryType);
  if (!Object.hasOwn(types, primaryType) || primaryType === domainType || enumTypes.has(primaryType)) invalid();

  const schema: Snip12Schema = { types, enumTypes, revision };
  validateTypeGraph(schema);
  validateTypedValue(schema, domainType, domain, 0);
  validateTypedValue(schema, primaryType, data.message, 0);
  const chainId = readSnip12ChainId(domain.chainId);
  const typedData = data as unknown as TypedData;
  return { typedData, chainId, revision };
}
