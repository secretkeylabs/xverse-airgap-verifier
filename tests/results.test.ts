// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeAirGapPayload, encodeAirGapMessage } from '../src/airgap';
import { formatAirGapHash, verifyScannedText } from '../src/readout';
import type { CameraState } from '../src/camera';
import vectors from '../vendor/core/airgap/vectors.json';

const camera = vi.hoisted(() => ({
  callbacks: undefined as { onState: (state: CameraState) => void; onCode: (code: string) => void } | undefined,
  start: vi.fn(), stop: vi.fn(),
}));
vi.mock('../src/camera', () => ({
  createCameraScanner: (_video: HTMLVideoElement, callbacks: NonNullable<typeof camera.callbacks>) => {
    camera.callbacks = callbacks;
    return { start: camera.start, stop: camera.stop };
  },
}));

describe('verification results', () => {
  let app: ReturnType<typeof import('../src/main')['mountVerifier']>;
  let mountVerifier: typeof import('../src/main')['mountVerifier'];

  beforeEach(async () => {
    camera.start.mockReset().mockImplementation(async () => camera.callbacks!.onState('starting'));
    camera.stop.mockReset().mockImplementation(() => camera.callbacks!.onState('stopped'));
    document.body.replaceChildren();
    ({ mountVerifier } = await import('../src/main'));
    document.documentElement.innerHTML = readFileSync('index.html', 'utf8');
    const style = document.createElement('style');
    style.textContent = readFileSync('src/style.css', 'utf8');
    document.head.append(style);
    app = mountVerifier();
  });
  afterEach(() => { app.dispose(); vi.useRealTimers(); vi.restoreAllMocks(); });

  function button(label: string) {
    const node = [...document.querySelectorAll('button')].find((node) => node.textContent === label);
    expect(node, `Missing ${label} button`).toBeDefined();
    return node!;
  }
  function scan(code = vectors.valid[0].encoded) {
    camera.callbacks!.onState('complete');
    camera.callbacks!.onCode(code);
  }
  function field(label: string) {
    return [...document.querySelectorAll('dt')].find((node) => node.textContent === label)?.nextElementSibling?.textContent;
  }
  function copyStatus() { return document.querySelector('.hash-card [role="status"]')!; }

  it.each(vectors.valid)('shows the signed readout for $id with the hash card first and title focused', (vector) => {
    scan(vector.encoded);
    const { readout } = verifyScannedText(vector.encoded);
    const result = document.querySelector('#scan-result')!;
    const title = result.querySelector('h2')!;
    expect(title.textContent).toBe(readout.title);
    expect(document.activeElement).toBe(title);
    expect(title.tabIndex).toBe(-1);
    expect(title.nextElementSibling!.className).toBe('hash-card');
    expect(result.querySelector('.hash-card h3')!.textContent).toBe(readout.hashLabel);
    expect(result.querySelector('.network')!.textContent).toBe(readout.network);
    for (const row of readout.fields) expect(field(row.label)).toBe(row.value);
    for (const [index, call] of readout.calls.entries()) {
      const rendered = result.querySelectorAll('.call')[index];
      expect(rendered.querySelector('h4')!.textContent).toBe(call.action);
      expect([...rendered.querySelectorAll('dd')].map((node) => node.textContent)).toEqual(call.fields.map((row) => row.value));
    }
    if (readout.statement) expect(result.textContent).toContain(readout.statement);
    expect([...document.querySelectorAll('button')].map((node) => node.textContent)).toEqual(['Copy hash', 'Raw data', 'Scan another']);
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

  it('copies exactly the displayed hash and announces Copied for two seconds without moving focus', async () => {
    vi.useFakeTimers();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    scan();
    const copy = button('Copy hash');
    copy.focus();
    copy.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(copyStatus().textContent).toBe('Copied');
    expect(write).toHaveBeenCalledExactlyOnceWith(formatAirGapHash(vectors.valid[0].expectedHash));
    expect(document.activeElement).toBe(copy);
    await vi.advanceTimersByTimeAsync(1999);
    expect(copyStatus().textContent).toBe('Copied');
    await vi.advanceTimersByTimeAsync(1);
    expect(copyStatus().textContent).toBe('');
  });

  it.each(['missing', 'denied'] as const)('reports Couldn\'t copy when clipboard access is %s', async (outcome) => {
    if (outcome === 'missing') vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(undefined as unknown as Clipboard);
    else vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Permission denied'));
    scan();
    button('Copy hash').click();
    await vi.waitFor(() => expect(copyStatus().textContent).toBe("Couldn't copy"));
  });

  it('announces repeated copies and restarts the two-second feedback window', async () => {
    vi.useFakeTimers();
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    scan();
    button('Copy hash').click();
    await vi.advanceTimersByTimeAsync(0);
    const firstAnnouncement = copyStatus().textContent;
    await vi.advanceTimersByTimeAsync(1000);
    button('Copy hash').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(copyStatus().textContent.trim()).toBe('Copied');
    expect(copyStatus().textContent).not.toBe(firstAnnouncement);
    await vi.advanceTimersByTimeAsync(1999);
    expect(copyStatus().textContent.trim()).toBe('Copied');
    await vi.advanceTimersByTimeAsync(1);
    expect(copyStatus().textContent).toBe('');
  });

  it('shows the decoded payload as text and Back restores the same result and focus to Raw data', () => {
    scan();
    const title = document.querySelector('#scan-result h2');
    const hash = document.querySelector('.hash-grid');
    const raw = button('Raw data');
    raw.click();
    expect(document.querySelector('#scan-result h2')!.textContent).toBe('Raw data');
    expect(document.activeElement).toBe(document.querySelector('#scan-result h2'));
    expect(document.body.textContent).toContain('The decoded payload, exactly as received.');
    expect(document.querySelector('#scan-result pre')!.textContent).toBe(JSON.stringify(decodeAirGapPayload(vectors.valid[0].encoded), null, 2));
    expect(document.querySelector('.hash-card')).toBeNull();
    button('Back').click();
    expect(document.querySelector('#scan-result h2')).toBe(title);
    expect(document.querySelector('.hash-grid')).toBe(hash);
    expect(document.activeElement).toBe(raw);
    expect(camera.start).toHaveBeenCalledOnce();
  });

  it('shows hostile message strings as plain text in both the readout and raw data', () => {
    const payload = decodeAirGapPayload(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    const hostile = '<img src=x onerror=alert(1)><script>window.injected=true</script>';
    payload.typedData.message = { ...payload.typedData.message, items: [{ text: hostile, nonce: '0x1' }] };
    scan(encodeAirGapMessage(payload));
    expect(field('Message')).toContain(hostile);
    expect(document.querySelector('#scan-result img, #scan-result script')).toBeNull();
    button('Raw data').click();
    expect(document.querySelector('pre')!.textContent).toContain(hostile);
    expect(document.querySelector('#scan-result img, #scan-result script')).toBeNull();
    button('Back').click();
    button('Scan another').click();
    expect(document.body.textContent).not.toContain(hostile);
  });

  it('keeps unused unsigned type definitions out of the signed readout and includes them in raw data', () => {
    const payload = decodeAirGapPayload(vectors.valid.find((vector) => vector.id === 'message-sepolia')!.encoded);
    if (payload.kind !== 'message') throw new Error('Expected message');
    payload.typedData.types.UnsignedNotice = [{ name: 'Sponsored by Xverse', type: 'string' }];
    scan(encodeAirGapMessage(payload));
    expect(document.querySelector('#scan-result')!.textContent).not.toContain('Sponsored by Xverse');
    button('Raw data').click();
    expect(document.querySelector('pre')!.textContent).toContain('Sponsored by Xverse');
  });

  it('shows full unrecognised call details and the exact unknown-token amount', () => {
    scan(vectors.valid.find((vector) => vector.id === 'outsideExecution-unrestricted-large-validity-unknown-call')!.encoded);
    expect(document.body.textContent).toContain('Unrecognised call');
    const { readout } = verifyScannedText(vectors.valid.find((vector) => vector.id === 'outsideExecution-unrestricted-large-validity-unknown-call')!.encoded);
    for (const row of readout.calls[0].fields) expect(field(row.label)).toBe(row.value);
    expect(field('Allowed caller')).toBe('Any caller');
    scan();
    expect(field('Token')).toBe('Unknown token');
    expect(field('Amount')).toBe('115792089237316195423570985008687907853269984665640564039457584007913129639935 raw units');
    expect(field('Contract address')).toBe('0x456');
  });

  it('keeps all controls in reading order with native keyboard behavior and visible focus', () => {
    scan();
    for (const label of ['Copy hash', 'Raw data', 'Scan another']) {
      const control = button(label);
      expect(control.tagName).toBe('BUTTON');
      expect(control.tabIndex).toBe(0);
      expect(control.disabled).toBe(false);
      control.focus();
      expect(document.activeElement).toBe(control);
    }
    expect(document.querySelector('[tabindex="1"]')).toBeNull();
    button('Raw data').click();
    button('Back').focus();
    expect(document.activeElement).toBe(button('Back'));
  });

  it('allows full long addresses and raw strings to wrap without truncation', () => {
    scan(vectors.valid.find((vector) => vector.id === 'deployAccountV3-sepolia')!.encoded);
    const address = field('Vault address')!;
    expect(address.length).toBeGreaterThan(60);
    const value = [...document.querySelectorAll('dd')].find((node) => node.textContent === address)!;
    expect(getComputedStyle(value).overflowWrap).toBe('anywhere');
    expect(getComputedStyle(value).whiteSpace).toBe('pre-wrap');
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
    expect(document.activeElement).toBe(alert);
    expect(document.querySelector('.hash-card')).toBeNull();
    expect(document.body.textContent).not.toContain(oldHash);
    expect(document.querySelector('pre')).toBeNull();
    expect(document.querySelector('video')).toBeNull();
    if (vector.error === 'newerVersion') expect(document.body.textContent).toContain('Download the latest verifier');
    button('Scan another').click();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('does not let a delayed clipboard response alter a subsequent error', async () => {
    let finish!: () => void;
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    scan();
    button('Copy hash').click();
    button('Scan another').click();
    scan('invalid');
    finish();
    await Promise.resolve();
    expect(document.querySelector('.hash-card')).toBeNull();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe("This isn't an Xverse verification code.");
    expect(document.body.textContent).not.toContain('Copied');
  });

  it('retains no result across a reload and never writes to browser storage or sends payloads', () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const localWrite = vi.spyOn(localStorage, 'setItem');
    const sessionWrite = vi.spyOn(sessionStorage, 'setItem');
    scan();
    button('Raw data').click();
    app.dispose();
    document.documentElement.innerHTML = readFileSync('index.html', 'utf8');
    app = mountVerifier();
    expect(document.querySelector('.hash-card, pre')).toBeNull();
    expect(localWrite).not.toHaveBeenCalled();
    expect(sessionWrite).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(document.querySelector('input, textarea')).toBeNull();
  });
});
