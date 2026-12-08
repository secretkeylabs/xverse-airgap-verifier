// @vitest-environment happy-dom
import { deflateSync, strToU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeAirGapPayload, encodeAirGapMessage, formatAirGapHash, hashAirGapPayload } from '../src/airgap';
import { type ReadoutField, verifyScannedText } from '../src/readout';
import vectors from '../vendor/core/airgap/vectors.json';

import { cameraMock as camera, mount, button, scan as deliverScan, loadShell } from './support/verifierHarness';

vi.mock('../src/camera', async () => {
  const { cameraMock } = await import('./support/verifierHarness');
  return { createCameraScanner: cameraMock.create };
});

describe('verification results', () => {
  let app: ReturnType<typeof import('../src/main')['mountVerifier']>;
  let mountVerifier: typeof import('../src/main')['mountVerifier'];

  beforeEach(async () => { ({ app, mountVerifier } = await mount()); });
  afterEach(() => { app.dispose(); vi.useRealTimers(); vi.restoreAllMocks(); });

  function scan(code = vectors.valid[0].encoded) { deliverScan(code); }
  /** A term's own label text, without a token icon or a numbered path. */
  function labelOf(term: Element) {
    return [...term.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('');
  }
  function field(label: string) {
    return [...document.querySelectorAll('dt')].find((node) => labelOf(node) === label)?.nextElementSibling?.textContent;
  }
  function expectCards(list: Element, rows: ReadoutField[]) {
    expect(list.tagName).toBe('DL');
    expect(list.className).toBe('cards');
    expect(list.children).toHaveLength(rows.length);
    for (const [index, row] of rows.entries()) {
      const card = list.children[index];
      expect(card.className).toBe(row.row ? 'card is-row' : 'card');
      const [term, value, detail] = card.children;
      expect(term.tagName).toBe('DT');
      expect(labelOf(term)).toBe(row.label);
      expect(value.tagName).toBe('DD');
      if (Array.isArray(row.value)) expectFields(value.firstElementChild!, row.value);
      else expect(value.textContent).toBe(row.value + (row.sub ?? ''));
      expect(detail?.textContent).toBe(Array.isArray(row.value) ? undefined : row.detail);
      expect(card.querySelector('.token-icon') !== null).toBe(!Array.isArray(row.value) && row.icon !== undefined);
    }
  }
  function expectFields(list: Element, rows: ReadoutField[]) {
    expect(list.tagName).toBe('DL');
    expect(list.children).toHaveLength(rows.length * 2);
    for (const [index, row] of rows.entries()) {
      const term = list.children[index * 2];
      const value = list.children[index * 2 + 1];
      expect(term.tagName).toBe('DT');
      expect(term.firstChild!.textContent).toBe(row.label);
      expect(value.tagName).toBe('DD');
      if (Array.isArray(row.value)) expectFields(value.firstElementChild!, row.value);
      else expect(value.textContent).toBe(row.value);
    }
  }

  it.each(vectors.valid)('shows the signed readout for $id with the hash card first and title focused', (vector) => {
    scan(vector.encoded);
    const { readout } = verifyScannedText(vector.encoded);
    const result = document.querySelector('#scan-result')!;
    const title = result.querySelector('h2')!;
    expect(title.textContent).toBe(readout.title);
    expect(document.activeElement).toBe(title);
    expect(title.tabIndex).toBe(-1);
    const [tabs, summary, raw, dock] = [...result.children].slice(1) as HTMLElement[];
    expect(tabs.getAttribute('role')).toBe('tablist');
    expect(summary.firstElementChild!.className).toBe('hash-card');
    expect(summary.hidden).toBe(false);
    expect(raw.hidden).toBe(true);
    expect(result.querySelector('.hash-card h3')!.textContent).toBe(readout.hashLabel);
    expect(result.querySelector('.network')).toBeNull();
    expectCards(result.querySelector('.signed-details > dl')!, readout.fields.filter((row) => !row.disclosure));
    for (const row of readout.fields.filter((row) => row.disclosure)) {
      const disclosure = result.querySelector('.signed-details details')!;
      expect(disclosure.querySelector('summary')!.textContent).toBe(row.label);
      expectFields(disclosure.querySelector('dl')!, row.value as ReadoutField[]);
    }
    if (readout.statement) expect(result.textContent).toContain(readout.statement);
    expect(result.children).toHaveLength(5);
    expect(dock.className).toBe('dock');
    expect([...document.querySelectorAll('button')].map((node) => node.textContent)).toEqual(['Structured', 'Raw data', 'Scan another']);
    expect(document.body.classList.contains('showing-result')).toBe(true);
    expect(getComputedStyle(document.querySelector('footer')!).display).toBe('none');
  });

  it('pins Scan another in the bottom dock in both views', () => {
    scan(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    const rescan = button('Scan another');
    const result = document.querySelector('#scan-result')!;
    expect(rescan.parentElement!.className).toBe('dock');
    expect(result.lastElementChild).toBe(rescan.parentElement);
    expect(getComputedStyle(rescan.parentElement!).position).toBe('sticky');
    button('Raw data').click();
    expect(rescan.isConnected).toBe(true);
    expect(rescan.parentElement!.className).toBe('dock');
    button('Structured').click();
    expect(rescan.parentElement!.className).toBe('dock');
  });

  it('renders nested message fields and signed types as definition lists with a native disclosure', () => {
    scan(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    for (const label of ['Domain', 'Message']) {
      const term = [...document.querySelectorAll('dt')].find((node) => node.textContent === label)!;
      expect(term.nextElementSibling!.querySelector('dl > dt')).not.toBeNull();
    }
    const disclosure = document.querySelector('.signed-details details')!;
    expect(disclosure).not.toBeNull();
    expect(disclosure.hasAttribute('open')).toBe(false);
    expect(disclosure.firstElementChild!.tagName).toBe('SUMMARY');
    expect(disclosure.firstElementChild!.textContent).toBe('Type definitions');
    expect(disclosure.querySelector('dl')).not.toBeNull();
    expect(field('"name"')).toBe('"Treasury"');
  });

  it('shows distinct quoted signed names without changing their payload or hash', () => {
    const payload = decodeAirGapPayload(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    const names = ['recipient', '  recipient', 'recipient  ', '   '];
    payload.typedData.types.Request = names.map((name) => ({ name, type: 'string' }));
    payload.typedData.message = Object.fromEntries(names.map((name, index) => [name, `value ${index}`]));
    const expectedHash = hashAirGapPayload(payload);
    const code = encodeAirGapMessage(payload);
    scan(code);
    const message = [...document.querySelectorAll('dt')].find((node) => node.textContent === 'Message')!.nextElementSibling!;
    const labels = [...message.querySelectorAll('dt')].map((node) => node.textContent);
    expect(labels).toEqual(['"recipient"', '"  recipient"', '"recipient  "', '"   "']);
    expect(new Set(labels).size).toBe(names.length);
    expect(document.querySelector('.hash-grid')!.textContent).toBe(formatAirGapHash(expectedHash));
    expect(verifyScannedText(code)).toMatchObject({ payload, hash: expectedHash });
    button('Raw data').click();
    expect(JSON.parse(document.querySelector('pre')!.textContent)).toEqual(payload);
  });

  it.each([0, 5])('distinguishes array indexes and numeric struct members at nesting depth %i', (depth) => {
    const payload = decodeAirGapPayload(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData.types.Numeric = [{ name: '0', type: 'string' }, { name: '1', type: 'string' }];
    payload.typedData.types.Container = [{ name: 'items', type: 'string*' }];
    payload.typedData.types.Request = [
      { name: 'items', type: 'string*' }, { name: 'numeric', type: 'Numeric' },
      { name: 'structs', type: 'Numeric*' }, { name: 'nested', type: 'Container' },
    ];
    payload.typedData.message = {
      items: ['a', 'b'], numeric: { '0': 'a', '1': 'b' },
      structs: [{ '0': 'a', '1': 'b' }], nested: { items: ['a', 'b'] },
    };
    for (let level = 0; level < depth; level++) {
      payload.typedData.types[`Level${level}`] = [{ name: 'next', type: payload.typedData.primaryType }];
      payload.typedData.primaryType = `Level${level}`;
      payload.typedData.message = { next: payload.typedData.message };
    }
    const expectedHash = hashAirGapPayload(payload);
    const code = encodeAirGapMessage(payload);
    scan(code);
    const message = [...document.querySelectorAll('dt')].find((node) => node.textContent === 'Message')!.nextElementSibling!;
    const terms = [...message.querySelectorAll('dt')].slice(depth);
    expect(terms.map((term) => term.firstChild!.textContent)).toEqual([
      '"items"', '[0]', '[1]', '"numeric"', '"0"', '"1"',
      '"structs"', '[0]', '"0"', '"1"', '"nested"', '"items"', '[0]', '[1]',
    ]);
    expect(terms.filter((term) => !term.nextElementSibling!.querySelector('dl'))
      .map((term) => term.nextElementSibling!.textContent)).toEqual([
      '"a"', '"b"', '"a"', '"b"', '"a"', '"b"', '"a"', '"b"',
    ]);
    if (depth) for (const term of terms) {
      expect(term.closest('.capped-depth')).not.toBeNull();
      expect(term.querySelector('.field-path')!.textContent).toBe(term.getAttribute('data-field-path'));
    }
    expect(document.querySelector('.hash-grid')!.textContent).toBe(formatAirGapHash(expectedHash));
    expect(verifyScannedText(code)).toMatchObject({ payload, hash: expectedHash });
  });

  it('keeps deep hierarchy explicit with numbered paths and complete sibling leaf values', () => {
    const payload = decodeAirGapPayload(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData.primaryType = 'Level0';
    let nested: Record<string, unknown> = { recipient: '0x1234', other: '0x5678' };
    payload.typedData.types.Leaf = [{ name: 'recipient', type: 'ContractAddress' }, { name: 'other', type: 'ContractAddress' }];
    for (let depth = 22; depth >= 0; depth--) {
      payload.typedData.types[`Level${depth}`] = [{ name: 'next', type: depth === 22 ? 'Leaf' : `Level${depth + 1}` }];
      nested = { next: nested };
    }
    payload.typedData.message = nested;
    const expectedHash = hashAirGapPayload(payload);
    scan(encodeAirGapMessage(payload));
    const message = [...document.querySelectorAll('dt')].find((node) => node.textContent === 'Message')!.nextElementSibling!;
    const terms = [...message.querySelectorAll('dt')];
    expect(terms).toHaveLength(25);
    for (const term of terms) {
      const parent = term.parentElement!.parentElement!.previousElementSibling!;
      const path = term.getAttribute('data-field-path')!;
      expect(path.slice(0, path.lastIndexOf('.'))).toBe(parent.getAttribute('data-field-path'));
      expect(path.split('.').every((part) => /^[1-9]\d*$/.test(part))).toBe(true);
      if (term.closest('.capped-depth')) {
        const pathLabel = term.querySelector('.field-path')!;
        expect(pathLabel.textContent).toBe(term.getAttribute('data-field-path'));
        expect(term.lastChild).toBe(pathLabel);
        expect(getComputedStyle(pathLabel).display).toBe('block');
      }
    }
    const leaves = terms.slice(-2);
    expect(leaves.map((term) => term.firstChild!.textContent)).toEqual(['"recipient"', '"other"']);
    expect(leaves.map((term) => term.nextElementSibling!.textContent)).toEqual(['"0x1234"', '"0x5678"']);
    expect(leaves[0].getAttribute('data-field-path')).not.toBe(leaves[1].getAttribute('data-field-path'));
    expect(document.querySelector('.hash-grid')!.textContent).toBe(formatAirGapHash(expectedHash));
  });

  it('keeps Scan another after the readout and clears the result before restarting', () => {
    scan();
    const control = button('Scan another');
    expect(document.querySelector('#scan-result .dock')!.lastElementChild).toBe(control);
    expect(document.querySelectorAll('#screen button')).toHaveLength(3);
    camera.start.mockImplementationOnce(async () => {
      expect(document.querySelector('.hash-card')).toBeNull();
      expect(document.querySelector('#scan-result')!.textContent).toBe('');
      camera.callbacks!.onState('starting');
    });
    control.click();
    expect(camera.start).toHaveBeenCalledTimes(2);
    expect(document.querySelector('video')).not.toBeNull();
  });

  it('makes Scan another the only primary button and the views tabs', () => {
    scan();
    expect(button('Scan another').getAttribute('role')).toBeNull();
    for (const label of ['Structured', 'Raw data']) expect(button(label).getAttribute('role')).toBe('tab');
    expect(button('Structured').getAttribute('aria-selected')).toBe('true');
    expect(button('Raw data').getAttribute('aria-selected')).toBe('false');
    expect(document.querySelector('.copy-status')).toBeNull();
    expect([...document.querySelectorAll('button')].map((node) => node.textContent)).not.toContain('Copy hash');
  });

  it('shows the recomputed hash as sixteen uppercase, unprefixed, zero-padded groups read in order', () => {
    scan();
    const hash = document.querySelector('.hash-grid')!;
    const groups = [...hash.querySelectorAll('li')].map((node) => node.textContent);
    expect(groups).toHaveLength(16);
    expect(groups.every((group) => /^[0-9A-F]{4}$/.test(group!))).toBe(true);
    expect(groups.join('')).toBe(formatAirGapHash(vectors.valid[0].expectedHash));
    expect(hash.getAttribute('role')).toBe('list');
    expect(document.body.textContent).toContain('Compare with your Ledger screen. Sign only if every character matches.');
  });

  it('switches to the decoded payload and back without rebuilding the result', () => {
    scan();
    const title = document.querySelector('#scan-result h2')!;
    const hash = document.querySelector('.hash-grid')!;
    const raw = button('Raw data');
    raw.click();
    expect(title.textContent).toBe('Raw data');
    expect(raw.getAttribute('aria-selected')).toBe('true');
    expect(document.body.textContent).toContain('The decoded payload, normalized for hashing.');
    expect(document.querySelector('#scan-result pre')!.textContent).toBe(JSON.stringify(decodeAirGapPayload(vectors.valid[0].encoded), null, 2));
    expect(hash.closest<HTMLElement>('[role="tabpanel"]')!.hidden).toBe(true);
    expect(document.querySelector('pre')!.closest<HTMLElement>('[role="tabpanel"]')!.hidden).toBe(false);
    button('Structured').click();
    expect(title.textContent).toBe(verifyScannedText(vectors.valid[0].encoded).readout.title);
    expect(document.querySelector('.hash-grid')).toBe(hash);
    expect(hash.closest<HTMLElement>('[role="tabpanel"]')!.hidden).toBe(false);
    expect(camera.start).toHaveBeenCalledOnce();
  });

  it('moves between the two tabs with the arrow keys', () => {
    scan();
    button('Structured').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(button('Raw data'));
    expect(button('Raw data').getAttribute('aria-selected')).toBe('true');
    button('Raw data').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(document.activeElement).toBe(button('Structured'));
    expect(button('Structured').getAttribute('aria-selected')).toBe('true');
  });

  it.each([
    ['\uFE0F', '\\u{FE0F}'],
  ])('shows hostile message strings and escaped controls %j as plain text in both views', (controls, escaped) => {
    const payload = decodeAirGapPayload(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    const hostile = '<img src=x onerror=alert(1)><script>window.injected=true</script>';
    payload.typedData.types.Request.push({ name: 'entrypoint', type: 'selector' });
    payload.typedData.message = {
      ...payload.typedData.message,
      items: [{ text: hostile, nonce: '0x1' }],
      entrypoint: `approve${controls}`,
    };
    const expectedHash = hashAirGapPayload(payload);
    scan(encodeAirGapMessage(payload));
    expect(field('Message')).toContain(hostile);
    expect(field('Message')).toContain(`approve${escaped}`);
    expect(document.querySelector('#scan-result')!.textContent).not.toMatch(/[\u202E\u200B\u2028\u2029]/u);
    expect(document.querySelector('.hash-grid')!.textContent).toBe(formatAirGapHash(expectedHash));
    expect(document.querySelector('#scan-result img, #scan-result script')).toBeNull();
    button('Raw data').click();
    expect(document.querySelector('pre')!.textContent).toContain(hostile);
    expect(document.querySelector('pre')!.textContent).toContain(`approve${escaped}`);
    expect(document.querySelector('pre')!.textContent).not.toMatch(/[\u202E\u200B\u2028\u2029]/u);
    expect(document.querySelector('#scan-result img, #scan-result script')).toBeNull();
    button('Structured').click();
    button('Scan another').click();
    expect(document.body.textContent).not.toContain(hostile);
  });

  it.each(['\u202E\u200B', '\u2028', '\u2029'])('refuses message controls %j without exposing signed details or raw data', (controls) => {
    const payload = decodeAirGapPayload(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    const hostile = '<img src=x onerror=alert(1)><script>window.injected=true</script>';
    payload.typedData.types.Request.push({ name: 'entrypoint', type: 'selector' });
    payload.typedData.message = {
      ...payload.typedData.message,
      items: [{ text: hostile, nonce: '0x1' }],
      entrypoint: `approve${controls}`,
    };
    const wire = { v: '0x1', k: 'message', a: payload.vaultAddress, td: payload.typedData };
    scan(`XVAG:${Buffer.from(deflateSync(strToU8(JSON.stringify(wire)))).toString('base64')}`);
    const alert = document.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe("Couldn't read this code. Try again.");
    expect(document.activeElement).toBe(alert);
    expect(document.querySelector('#scan-result h2')!.textContent).toBe("Can't verify this code");
    expect(document.querySelector('.hash-card, .signed-details, pre')).toBeNull();
    expect([...document.querySelectorAll('button')].map((node) => node.textContent)).not.toContain('Raw data');
    expect(document.querySelector('#scan-result img, #scan-result script')).toBeNull();
    expect(document.body.textContent).not.toContain(hostile);
    expect(document.querySelector('#scan-result')!.textContent).not.toMatch(/[\u202E\u200B\u2028\u2029]/u);
    button('Scan another').click();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('keeps empty values and literal (empty) strings distinct in signed details and raw data', () => {
    const payload = decodeAirGapPayload(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData.types.Request.push({ name: 'literal', type: 'string' });
    payload.typedData.message = { ...payload.typedData.message, literal: '(empty)', details: { text: '', nonce: '0x0' }, items: [] };
    scan(encodeAirGapMessage(payload));
    expect(field('"literal"')).toBe('"(empty)"');
    expect(field('"text"')).toBe('(empty)');
    expect(field('"items"')).toBe('(empty)');
    expect(Array.from(document.querySelectorAll('.value-placeholder'), (node) => node.textContent)).toEqual(['(empty)', '(empty)']);
    button('Raw data').click();
    expect(JSON.parse(document.querySelector('pre')!.textContent)).toEqual(payload);
    button('Structured').click();
    expect(field('"literal"')).toBe('"(empty)"');
    expect(field('"text"')).toBe('(empty)');
    expect(field('"items"')).toBe('(empty)');
    expect(Array.from(document.querySelectorAll('.value-placeholder'), (node) => node.textContent)).toEqual(['(empty)', '(empty)']);
  });

  it('explains viewing-key setup and checks user intent for vault private key approvals', () => {
    scan(vectors.valid.find((vector) => vector.payload.kind === 'vaultPrivateKeyApproval')!.encoded);
    const details = document.querySelector('.signed-details')!.textContent;
    expect(details).toContain('A matching approval of this kind does not move funds.');
    expect(details).toContain("This approval seals and submits an encrypted viewing-key share for the vault's members.");
    expect(details).toContain('Approve only if you started this setup.');
  });

  it('keeps unused unsigned type definitions out of the signed readout and includes them in raw data', () => {
    const payload = decodeAirGapPayload(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData.types.UnsignedNotice = [{ name: 'Sponsored by Xverse', type: 'string' }];
    scan(encodeAirGapMessage(payload));
    expect(document.querySelector('#result-panel-0')!.textContent).not.toContain('Sponsored by Xverse');
    button('Raw data').click();
    expect(document.querySelector('pre')!.textContent).toContain('Sponsored by Xverse');
  });

  it('shows full unrecognised call details and the exact unknown-token amount', () => {
    scan(vectors.valid.find((vector) => vector.id === 'outsideExecution-unrestricted-large-validity-unknown-call')!.encoded);
    expect(document.body.textContent).toContain('Unrecognised call');
    const { readout } = verifyScannedText(vectors.valid.find((vector) => vector.id === 'outsideExecution-unrestricted-large-validity-unknown-call')!.encoded);
    for (const row of readout.fields) if (typeof row.value === 'string') expect(field(row.label)).toBe(row.value + (row.sub ?? ''));
    expect(field('Allowed caller')).toBe('Any caller');
    scan();
    expect(field('Token contract')).toBe('Unknown token');
    expect(field('Amount')).toBe('115792089237316195423570985008687907853269984665640564039457584007913129639935 raw units');
    expect(document.querySelector('.field-detail')!.textContent).toBe('0x456');
    expect(document.querySelector('.token-fallback')!.textContent).toBe('?');
  });

  it('keeps all controls in reading order with native keyboard behavior and visible focus', () => {
    scan();
    for (const [label, tabIndex] of [['Structured', 0], ['Raw data', -1], ['Scan another', 0]] as const) {
      const control = button(label);
      expect(control.tagName).toBe('BUTTON');
      expect(control.tabIndex).toBe(tabIndex);
      expect(control.disabled).toBe(false);
      control.focus();
      expect(document.activeElement).toBe(control);
    }
    expect(document.querySelector('[tabindex="1"]')).toBeNull();
    button('Raw data').click();
    expect(button('Raw data').tabIndex).toBe(0);
    expect(button('Structured').tabIndex).toBe(-1);
  });

  it('allows full long addresses and raw strings to wrap without truncation', () => {
    scan(vectors.valid.find((vector) => vector.id === 'deployAccountV3-sepolia')!.encoded);
    const address = field('Vault address')!;
    expect(address.length).toBeGreaterThan(60);
    const value = [...document.querySelectorAll('dd')].find((node) => node.textContent === address)!;
    expect(getComputedStyle(value).overflowWrap).toBe('anywhere');
    expect(getComputedStyle(value).whiteSpace).toBe('pre-wrap');
    expect(getComputedStyle(value).fontFamily).toContain('monospace');
    expect(getComputedStyle(value).wordBreak).toBe('break-all');
    expect(getComputedStyle(value).textOverflow).not.toBe('ellipsis');
    button('Raw data').click();
    expect(getComputedStyle(document.querySelector('pre')!).overflowWrap).toBe('anywhere');
  });

  it.each(vectors.rejected)('announces and focuses the error for $id without showing a prior result', (vector) => {
    scan();
    const oldHash = document.querySelector('.hash-grid')!.textContent;
    camera.start.mockImplementationOnce(async () => {
      expect(document.querySelector('.hash-card')).toBeNull();
      expect(document.querySelector('#scan-result')!.textContent).toBe('');
      camera.callbacks!.onState('starting');
    });
    button('Scan another').click();
    scan(vector.encoded);
    const alert = document.querySelector('[role="alert"]')!;
    const expected = vector.error === 'notXverseCode' ? "This isn't an Xverse verification code."
      : vector.error === 'newerVersion' ? 'This code needs a newer verifier.'
      : ['unsupportedKind', 'unsupportedNetwork'].includes(vector.error) ? "This code isn't supported."
      : "Couldn't read this code. Try again.";
    expect(alert.textContent).toBe(expected);
    expect(document.querySelector('#scan-result h2')!.textContent).toBe("Can't verify this code");
    expect(document.activeElement).toBe(alert);
    expect(document.querySelector('.hash-card')).toBeNull();
    expect(document.body.textContent).not.toContain(oldHash);
    expect(document.querySelector('pre')).toBeNull();
    expect(document.querySelector('video')).toBeNull();
    if (vector.error === 'newerVersion') {
      expect(document.body.textContent).toContain('Download the latest verifier');
      // The full address, as plain text, so users type it instead of searching for a lookalike.
      expect(document.body.textContent).toContain('https://github.com/secretkeylabs/xverse-airgap-verifier/releases');
      expect(document.querySelector('#scan-result a')).toBeNull();
      expect(document.body.textContent).toContain('Compute its SHA-256 on your offline device');
      expect(document.body.textContent).toContain('read on a second trusted device');
    }
    button('Scan another').click();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('does not style a signed primary type named Unknown token as a token warning', () => {
    const payload = decodeAirGapPayload(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData.types['Unknown token'] = payload.typedData.types[payload.typedData.primaryType];
    payload.typedData.primaryType = 'Unknown token';
    const hash = hashAirGapPayload(payload);
    scan(encodeAirGapMessage(payload));
    expect(field('Primary type')).toBe('Unknown token');
    expect(document.querySelector('.caution-value')).toBeNull();
    expect(document.querySelector('.hash-grid')!.textContent).toBe(formatAirGapHash(hash));
  });

  it('marks unknown tokens and unrecognised calls with caution styling only', () => {
    scan();
    expect([...document.querySelectorAll('.caution-value')].map((node) => node.textContent)).toEqual([
      '115792089237316195423570985008687907853269984665640564039457584007913129639935 raw units', 'Unknown token',
    ]);
    expect(document.querySelector('.cards')!.firstElementChild!.textContent).toBe('Call 1 of 1Transfer');
    scan(vectors.valid.find((vector) => vector.id === 'outsideExecution-unrestricted-large-validity-unknown-call')!.encoded);
    expect([...document.querySelectorAll('.caution-value')].map((node) => node.textContent)).toContain('Unrecognised call');
  });

  it.each(vectors.valid)('preserves exact numeric text and associates units for $id', (vector) => {
    scan(vector.encoded);
    const { readout } = verifyScannedText(vector.encoded);
    const numericFields = readout.fields.filter((row) => row.numeric);
    expect(document.querySelectorAll('.numeric-value')).toHaveLength(numericFields.length);
    for (const [index, row] of numericFields.entries()) {
      const value = document.querySelectorAll('.numeric-value')[index];
      expect(labelOf(value.previousElementSibling!)).toBe(row.label);
      expect(value.classList.contains('numeric-value')).toBe(true);
      expect(value.textContent).toBe(row.value);
      if ((row.value as string).includes(' ')) {
        expect(getComputedStyle(value.querySelector('.numeric-unit')!).whiteSpace).toBe('nowrap');
      }
    }
  });

  it('retains no result across a reload and never writes to browser storage or sends payloads', () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const localWrite = vi.spyOn(localStorage, 'setItem');
    const sessionWrite = vi.spyOn(sessionStorage, 'setItem');
    scan();
    button('Raw data').click();
    app.dispose();
    loadShell();
    app = mountVerifier();
    expect(document.querySelector('.hash-card, pre')).toBeNull();
    expect(localWrite).not.toHaveBeenCalled();
    expect(sessionWrite).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(document.querySelector('input, textarea')).toBeNull();
  });
  it('names the hash and signed-detail regions', () => {
    scan();
    const hashCard = document.querySelector('.hash-card')!;
    const heading = document.getElementById(hashCard.getAttribute('aria-labelledby')!);
    expect(heading).not.toBeNull();
    expect(hashCard.contains(heading)).toBe(true);
    expect(document.querySelector('.signed-details')!.getAttribute('aria-label')).toBe('Signed details');
    for (const [index, tab] of [...document.querySelectorAll('[role="tab"]')].entries()) {
      const panel = document.getElementById(tab.getAttribute('aria-controls')!)!;
      expect(panel.getAttribute('role')).toBe('tabpanel');
      expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
      expect(tab.id).toBe(`result-tab-${index}`);
    }
  });

  it('separates hex entries while preserving exact text and explicit monospace fields', () => {
    scan(vectors.valid.find((vector) => vector.payload.kind === 'vaultPrivateKeyApproval')!.encoded);
    const keys = [...document.querySelectorAll('dt')].find((term) => labelOf(term) === 'Member public keys')!.nextElementSibling!;
    const { readout } = verifyScannedText(vectors.valid.find((vector) => vector.payload.kind === 'vaultPrivateKeyApproval')!.encoded);
    const expected = readout.fields.find((row) => row.label === 'Member public keys')!.value as string;
    expect(keys.classList.contains('hex-value')).toBe(true);
    expect(keys.querySelector('.hex-list')!.getAttribute('role')).toBe('list');
    expect([...keys.querySelectorAll('.hex-list > li')].map((node) => node.textContent)).toEqual(expected.split('\n'));
    expect(keys.textContent).toBe(expected);
    expect(document.querySelector('.info-callout')!.textContent).toBe(readout.statement);
    scan(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    const quotedHex = [...document.querySelectorAll('dd')].find((value) => /^"0x[\da-f]+"$/i.test(value.textContent));
    expect(quotedHex).toBeDefined();
    expect(quotedHex!.classList.contains('hex-value')).toBe(true);
  });

});
