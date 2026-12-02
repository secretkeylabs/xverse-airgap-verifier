// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CameraState } from '../src/camera';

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

describe('verifier shell', () => {
  let app: { scanAnother: () => void; dispose: () => void };
  let mountVerifier: typeof import('../src/main')['mountVerifier'];

  beforeEach(async () => {
    camera.start.mockReset().mockImplementation(async () => camera.callbacks!.onState('starting'));
    camera.stop.mockReset().mockImplementation(() => camera.callbacks!.onState('stopped'));
    vi.resetModules();
    document.body.replaceChildren();
    ({ mountVerifier } = await import('../src/main'));
    document.documentElement.innerHTML = readFileSync('index.html', 'utf8');
    app = mountVerifier();
  });

  afterEach(() => { app.dispose(); vi.restoreAllMocks(); });

  function button(label: string) {
    return [...document.querySelectorAll('button')].find((node) => node.textContent === label);
  }

  function scan(code = 'code') {
    camera.callbacks!.onState('complete');
    camera.callbacks!.onCode(code);
  }

  it('shows the wordmark, scan instructions, viewfinder, privacy statement and package version', () => {
    expect(document.querySelector('h1')!.textContent).toBe('Xverse Verifier');
    expect(document.body.textContent).toContain('Scan QR Code');
    expect(document.body.textContent).toContain("Point this device's camera at the QR code on your computer.");
    expect(document.querySelector('video')!.playsInline).toBe(true);
    expect(document.querySelector('video')!.muted).toBe(true);
    expect(document.querySelector('.viewfinder-window')).not.toBeNull();
    expect(document.body.textContent).toContain('This page holds no keys and makes no network requests.');
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(document.querySelector('#version')!.textContent).toBe(`Version ${version}`);
    expect(document.body.textContent).not.toMatch(/calibration|paste|checksum/i);
  });

  it('shows connection status as a browser hint and updates without network requests', () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(document.querySelector('#connection')!.textContent).toBe('Online');
    expect(document.querySelector('#connection')!.classList.contains('warning')).toBe(true);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    expect(document.querySelector('#connection')!.textContent).toBe('Offline (as reported by this browser)');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['insecure', 'The camera needs a secure page. Open this file directly, or over HTTPS.', false],
    ['unavailable', 'This browser cannot access a camera.', false],
    ['denied', 'Allow camera access', true],
    ['missing', 'No camera found. Use a device with a camera.', false],
    ['failed', "Couldn't start the camera. Close other apps using it and try again.", true],
  ] as const)('explains %s with its required recovery action', (state, message, retry) => {
    camera.callbacks!.onState(state);
    expect(document.querySelector('[role="alert"]')!.textContent).toContain(message);
    expect(document.activeElement).toBe(document.querySelector('[role="alert"]'));
    expect(Boolean(button('Try again'))).toBe(retry);
    if (retry) {
      const previous = camera.start.mock.calls.length;
      button('Try again')!.click();
      expect(camera.start).toHaveBeenCalledTimes(previous + 1);
      expect(document.querySelector('[role="alert"]')).toBeNull();
    }
  });

  it('shows active scanning and waits for Scan another after a result', () => {
    const video = document.querySelector('video')!;
    const observer = new MutationObserver(() => {});
    observer.observe(document.querySelector('#screen')!, { childList: true, subtree: true });
    camera.callbacks!.onState('scanning');
    expect(document.body.classList.contains('camera-active')).toBe(true);
    expect(document.body.textContent).toContain('Looking for a QR code');
    expect(document.querySelector('video')).toBe(video);
    const removed = observer.takeRecords().flatMap((record) => [...record.removedNodes]);
    expect(removed).not.toContain(video.parentElement);
    observer.disconnect();
    scan();
    expect(document.body.classList.contains('camera-active')).toBe(false);
    expect(button('Scan another')).toBeDefined();
    expect(document.querySelector('video')).toBeNull();
    expect(camera.start).toHaveBeenCalledOnce();
    button('Scan another')!.click();
    expect(camera.start).toHaveBeenCalledTimes(2);
  });

  it('clears the previous result before requesting the camera again, including after an error', () => {
    app.dispose();
    app = mountVerifier((container, code) => { container.textContent = `Result ${code}`; });
    scan('first');
    expect(document.body.textContent).toContain('Result first');
    camera.start.mockImplementationOnce(async () => {
      camera.callbacks!.onState('starting');
      expect(document.body.textContent).not.toContain('Result first');
    });
    button('Scan another')!.click();
    camera.callbacks!.onState('scan-error');
    expect(document.body.textContent).not.toContain('Result first');
    expect(document.body.textContent).toContain("Couldn't read this code. Try again.");
    button('Scan another')!.click();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    scan('second');
    expect(document.body.textContent).toContain('Result second');
    expect(document.body.textContent).not.toContain('Result first');
  });

  it('refuses a scanned markup string without rendering HTML', () => {
    scan('<img src="https://example.com" onerror="alert(1)">');
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).toContain("This isn't an Xverse verification code.");
    expect(document.body.textContent).not.toContain('verified');
  });

  it('stops and clears the result when leaving the page and requires an explicit restart', () => {
    app.dispose();
    app = mountVerifier((container) => { container.textContent = 'Previous result'; });
    scan();
    const starts = camera.start.mock.calls.length;
    window.dispatchEvent(new Event('pagehide'));
    expect(camera.stop).toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('Previous result');
    expect(button('Scan another')).toBeDefined();
    expect(camera.start).toHaveBeenCalledTimes(starts);
  });

  it.each(['starting', 'scanning'] as const)('stops when hidden while %s and requires an explicit restart', (state) => {
    camera.callbacks!.onState(state);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(camera.stop).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain('Camera stopped.');
    expect(button('Scan another')).toBeDefined();
    expect(document.body.classList.contains('camera-active')).toBe(false);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(camera.start).toHaveBeenCalledOnce();
    button('Scan another')!.click();
    expect(camera.start).toHaveBeenCalledTimes(2);
  });

  it('keeps scanning when a visibility change leaves the page visible', () => {
    camera.callbacks!.onState('scanning');
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(camera.stop).not.toHaveBeenCalled();
    expect(document.querySelector('#screen')!.getAttribute('data-camera-state')).toBe('scanning');
  });

  it('preserves a displayed result when hidden', () => {
    app.dispose();
    app = mountVerifier((container) => { container.textContent = 'Previous result'; });
    camera.stop.mockClear();
    scan();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(camera.stop).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Previous result');
    expect(button('Scan another')).toBeDefined();
  });

  it.each(['insecure', 'unavailable', 'denied', 'missing', 'failed', 'scan-error'] as const)(
    'preserves the %s error when hidden', (state) => {
      camera.callbacks!.onState(state);
      const alert = document.querySelector('[role="alert"]');
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(camera.stop).not.toHaveBeenCalled();
      expect(document.querySelector('[role="alert"]')).toBe(alert);
      expect(document.querySelector('#screen')!.getAttribute('data-camera-state')).toBe(state);
    },
  );

  it('removes its visibility listener when disposed', () => {
    app.dispose();
    const addListener = vi.spyOn(document, 'addEventListener');
    const removeListener = vi.spyOn(document, 'removeEventListener');
    app = mountVerifier();
    const listener = addListener.mock.calls.find(([event]) => event === 'visibilitychange')?.[1];
    expect(listener).toBeTypeOf('function');
    app.dispose();
    expect(removeListener).toHaveBeenCalledWith('visibilitychange', listener);
  });
});
