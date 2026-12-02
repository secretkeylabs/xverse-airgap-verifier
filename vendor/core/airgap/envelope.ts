import { base64 } from '@scure/base';
import { deflateSync, Inflate, inflateSync } from 'fflate';
import {
  AIR_GAP_MAX_DEPTH,
  AIR_GAP_MAX_JSON_BYTES,
  AIR_GAP_MAX_NODES,
  AIR_GAP_PREFIX,
  AirGapDecodeError,
  invalid,
  readHex,
  readRecord,
  withDecodeError,
} from './common';
import type { AirGapEnvelope } from './types';

/** Bound nesting and reject duplicate keys or lossy numbers before JSON.parse erases them. */
function parseJson(json: string): unknown {
  const containers: (Set<string> | null)[] = [];
  let previous = '';
  let nodes = 0;
  for (let offset = 0; offset < json.length; offset++) {
    const character = json[offset];
    if (/\s/.test(character)) continue;
    if (character === '"') {
      const start = offset;
      while (++offset < json.length) {
        if (json[offset] === '\\') offset++;
        else if (json[offset] === '"') break;
      }
      if (offset >= json.length) invalid();
      const keys = containers.at(-1);
      if (keys && (previous === '{' || previous === ',')) {
        const key: string = JSON.parse(json.slice(start, offset + 1));
        if (keys.has(key)) invalid();
        keys.add(key);
      }
      previous = '"';
      if (++nodes > AIR_GAP_MAX_NODES) invalid();
      continue;
    }
    if (character === '-' || /[0-9]/.test(character)) {
      const start = offset;
      while (offset + 1 < json.length && /[0-9.eE+-]/.test(json[offset + 1])) offset++;
      const token = json.slice(start, offset + 1);
      if (!/^(?:0|-?[1-9][0-9]*)$/.test(token) || !Number.isSafeInteger(Number(token))) invalid();
      if (++nodes > AIR_GAP_MAX_NODES) invalid();
      previous = '0';
      continue;
    }
    if (character === '{' || character === '[') {
      containers.push(character === '{' ? new Set() : null);
      if (containers.length > AIR_GAP_MAX_DEPTH || ++nodes > AIR_GAP_MAX_NODES) invalid();
    } else if (character === '}' || character === ']') {
      containers.pop();
    } else if (character === ',' || character === ':') {
      if (++nodes > AIR_GAP_MAX_NODES) invalid();
    }
    previous = character;
  }
  return JSON.parse(json);
}

function readEnvelope(value: unknown): AirGapEnvelope {
  const wire = readRecord(value);
  const version = readHex(wire.v);
  if (BigInt(version) > 1n) throw new AirGapDecodeError('newerVersion');
  if (version !== '0x1' || typeof wire.k !== 'string' || wire.k.length === 0) invalid();
  return wire as AirGapEnvelope;
}

/** UTF-8 JSON, raw DEFLATE, standard padded base64, prefixed with XVAG:. */
export function encodeAirGapEnvelope(wire: AirGapEnvelope): string {
  return withDecodeError(() => {
    const bytes = new TextEncoder().encode(JSON.stringify(wire));
    if (bytes.length > AIR_GAP_MAX_JSON_BYTES) invalid();
    readEnvelope(parseJson(new TextDecoder().decode(bytes)));
    return AIR_GAP_PREFIX + base64.encode(deflateSync(bytes, { level: 9 }));
  });
}

/** Only reads the shared envelope. A kind-specific decoder must validate its signed fields. */
export function decodeAirGapEnvelope(scanned: string): AirGapEnvelope {
  if (typeof scanned !== 'string' || !scanned.startsWith(AIR_GAP_PREFIX)) {
    throw new AirGapDecodeError('notXverseCode');
  }
  return withDecodeError(() => {
    const encoded = scanned.slice(AIR_GAP_PREFIX.length);
    if (encoded.length === 0 || encoded.length > AIR_GAP_MAX_JSON_BYTES * 2) invalid();
    const compressed = base64.decode(encoded);
    if (base64.encode(compressed) !== encoded) invalid();
    const output = new Uint8Array(AIR_GAP_MAX_JSON_BYTES);
    let length = 0;
    const inflater = new Inflate((chunk) => {
      length += chunk.length;
      if (length > AIR_GAP_MAX_JSON_BYTES) invalid();
      output.set(chunk, length - chunk.length);
    });
    // Small compressed chunks bound expansion before the stream callback can stop a bomb.
    for (let offset = 0; offset < compressed.length; offset += 128) {
      inflater.push(compressed.subarray(offset, offset + 128), offset + 128 >= compressed.length);
    }
    const bytes = output.subarray(0, length);
    // A complete stream must need its last byte. fflate otherwise ignores trailing bytes.
    let trailingData = false;
    try {
      inflateSync(compressed.subarray(0, -1), { out: new Uint8Array(length) });
      trailingData = true;
    } catch {
      // Truncating a stream without trailing data must fail.
    }
    if (trailingData) invalid();
    return readEnvelope(parseJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  });
}
