// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cameraMock as camera, mount, findButton as button, scan } from './support/verifierHarness';

vi.mock('../src/camera', async () => {
  const { cameraMock } = await import('./support/verifierHarness');
  return { createCameraScanner: cameraMock.create };
});

describe('verifier shell', () => {
  let app: { scanAnother: () => void; dispose: () => void };
  let mountVerifier: typeof import('../src/main')['mountVerifier'];

  beforeEach(async () => { ({ app, mountVerifier } = await mount()); });
  afterEach(() => { app.dispose(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('shows the wordmark, scan instructions, viewfinder, privacy statement and package version', () => {
    expect(document.querySelector('h1')!.textContent).toBe('Xverse Verifier');
    expect(document.body.textContent).toContain('Scan QR Code');
    expect(document.body.textContent).toContain("Point this device's camera at the QR code on your computer.");
    expect(document.querySelector('video')!.playsInline).toBe(true);
    expect(document.querySelector('video')!.muted).toBe(true);
    expect(document.querySelectorAll('.viewfinder-window > .corner')).toHaveLength(4);
    const screen = document.querySelector('#screen')!;
    expect([...screen.children].map((node) => node.className || node.tagName)).toEqual([
      'viewfinder', 'H2', 'instruction', 'status-line', 'safety-note',
    ]);
    expect(document.querySelector('.safety-note')!.textContent).toBe('This page holds no keys and never asks for a seed phrase. It makes no network requests.');
    expect(document.querySelector('.safety-note svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('footer')!.textContent!.trim()).toBe(document.querySelector('#version')!.textContent);
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(document.querySelector('#version')!.textContent).toBe(`Version ${version}`);
    expect(document.body.textContent).not.toMatch(/calibration|paste|checksum/i);
  });

  it('hints after eight seconds of starting and clears the hint when scanning starts', async () => {
    vi.useFakeTimers();
    app.scanAnother();
    await vi.advanceTimersByTimeAsync(7999);
    expect(document.body.textContent).not.toContain("Check your browser's camera permission prompt.");
    await vi.advanceTimersByTimeAsync(1);
    expect(document.querySelector('#camera-status')!.textContent).toContain('Starting camera…');
    expect(document.querySelector('#camera-status')!.textContent).toContain("Check your browser's camera permission prompt.");
    expect(document.querySelector('#screen')!.getAttribute('data-camera-state')).toBe('starting');
    camera.callbacks!.onState('scanning');
    expect(document.body.textContent).not.toContain("Check your browser's camera permission prompt.");
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['denied', 'stopped', 'complete'] as const)('cancels the permission hint on %s and on disposal', async (state) => {
    vi.useFakeTimers();
    app.scanAnother();
    expect(vi.getTimerCount()).toBe(1);
    camera.callbacks!.onState(state);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(8000);
    expect(document.body.textContent).not.toContain("Check your browser's camera permission prompt.");
    app.scanAnother();
    expect(vi.getTimerCount()).toBe(1);
    app.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows connection status as a browser hint and updates without network requests', () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    const connection = document.querySelector('#connection')!;
    // The live region announces its text, so the qualifier is visually hidden text rather than an aria-label.
    expect(connection.textContent).toBe('Online (as reported by this browser)');
    expect(connection.querySelector('.sr-only')!.textContent).toBe(' (as reported by this browser)');
    expect(connection.hasAttribute('aria-label')).toBe(false);
    expect(connection.className).toBe('pill online');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    expect(connection.textContent).toBe('Offline (as reported by this browser)');
    expect(connection.firstChild!.textContent).toBe('Offline');
    expect(connection.className).toBe('pill');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['insecure', 'The camera needs a secure page. Open this file directly, or over HTTPS.', false],
    ['unavailable', 'This browser cannot access a camera.', false],
    ['denied', 'Allow camera access', true],
    ['missing', 'No camera found. Connect a camera and try again.', true],
    ['interrupted', 'Camera disconnected. Check the camera and try again.', true],
    ['failed', "Couldn't start the camera. Close other apps using it and try again.", true],
  ] as const)('explains %s with its required recovery action', (state, message, retry) => {
    camera.callbacks!.onState(state);
    expect(document.querySelector('[role="alert"]')!.textContent).toContain(message);
    expect(document.activeElement).toBe(document.querySelector('[role="alert"]'));
    expect(document.querySelector('h2')!.textContent).toBe(state === 'denied' ? 'Camera access needed' : 'Camera unavailable');
    expect(document.body.textContent).not.toContain("Point this device's camera");
    expect(document.querySelector('[role="alert"] svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(Boolean(button('Try again'))).toBe(retry);
    if (retry) {
      const previous = camera.start.mock.calls.length;
      button('Try again')!.click();
      expect(camera.start).toHaveBeenCalledTimes(previous + 1);
      expect(document.querySelector('[role="alert"]')).toBeNull();
    }
  });

  it('provides local, native keyboard-accessible permission help only after denial', () => {
    camera.callbacks!.onState('denied');
    const alert = document.querySelector('[role="alert"]')!;
    const help = document.querySelector<HTMLDetailsElement>('.camera-permission-help')!;
    const summary = help.querySelector('summary')!;
    expect(help.tagName).toBe('DETAILS');
    expect(alert.nextElementSibling).toBe(help);
    expect(help.open).toBe(false);
    expect(help.firstElementChild).toBe(summary);
    expect(summary.textContent).toBe('How to allow camera access');
    expect(summary.hasAttribute('tabindex')).toBe(false);
    summary.focus();
    expect(document.activeElement).toBe(summary);
    expect(getComputedStyle(summary).minHeight).toBe('48px');
    expect([...help.querySelectorAll('dt')].map((node) => node.textContent)).toEqual([
      'Chrome', 'Firefox', 'Safari', 'macOS', 'Windows', 'iOS', 'Android',
    ]);
    expect(help.querySelector('a, script, iframe')).toBeNull();
    expect(help.textContent).toContain('Return to this page and select Try again.');
    expect(button('Try again')).toBeDefined();
  });

  it.each(['starting', 'scanning', 'insecure', 'unavailable', 'missing', 'failed', 'interrupted', 'scan-error', 'complete', 'stopped'] as const)(
    'omits permission help for %s, including after leaving denial', (state) => {
      camera.callbacks!.onState('denied');
      camera.callbacks!.onState(state);
      expect(document.querySelector('.camera-permission-help')).toBeNull();
    },
  );

  it('shows active scanning and waits for Scan another after a result', () => {
    const video = document.querySelector('video')!;
    const status = document.querySelector('#camera-status');
    const observer = new MutationObserver(() => {});
    observer.observe(document.querySelector('#screen')!, { childList: true, subtree: true });
    camera.callbacks!.onState('scanning');
    expect(document.body.classList.contains('camera-active')).toBe(true);
    expect(document.body.textContent).toContain('Looking for a QR code');
    expect(document.querySelector('video')).toBe(video);
    expect(document.querySelector('#camera-status')).toBe(status);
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

  it('preserves the result when leaving the page after the camera has completed', () => {
    app.dispose();
    app = mountVerifier((container) => { container.textContent = 'Previous result'; });
    scan();
    const starts = camera.start.mock.calls.length;
    window.dispatchEvent(new Event('pagehide'));
    expect(camera.stop).toHaveBeenCalled();
    expect(document.body.textContent).toContain('Previous result');
    expect(button('Scan another')).toBeDefined();
    expect(camera.start).toHaveBeenCalledTimes(starts);
  });

  it('shows the stopped recovery action when a completed result is reset while hidden', () => {
    app.dispose();
    app = mountVerifier((container) => { container.textContent = 'Previous result'; });
    scan();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const starts = camera.start.mock.calls.length;
    app.scanAnother();
    expect(document.body.textContent).not.toContain('Previous result');
    expect(document.querySelector('#screen')!.getAttribute('data-camera-state')).toBe('stopped');
    expect(document.body.textContent).toContain('Camera stopped.');
    expect(camera.start).toHaveBeenCalledTimes(starts);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(camera.start).toHaveBeenCalledTimes(starts);
    button('Scan another')!.click();
    expect(camera.start).toHaveBeenCalledTimes(starts + 1);
  });

  it('disposes the rendered result even when stopping emits no state change', () => {
    app.dispose();
    const cleanup = vi.fn();
    app = mountVerifier((container) => {
      container.textContent = 'Previous result';
      return cleanup;
    });
    scan();
    app.dispose();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(document.querySelector('#scan-result')).toBeNull();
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

  it('waits for an explicit restart when mounted while hidden', () => {
    app.dispose();
    camera.start.mockClear();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    app = mountVerifier();
    expect(camera.start).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Camera stopped.');
    expect(button('Scan another')).toBeDefined();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    button('Scan another')!.click();
    expect(camera.start).toHaveBeenCalledOnce();
  });

  it('does not start the camera through the shared restart path while hidden', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    camera.start.mockClear();
    app.scanAnother();
    expect(camera.start).not.toHaveBeenCalled();
    button('Scan another')!.click();
    expect(camera.start).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    button('Scan another')!.click();
    expect(camera.start).toHaveBeenCalledOnce();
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

  it.each(['insecure', 'unavailable', 'denied', 'missing', 'failed', 'interrupted', 'scan-error'] as const)(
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
  it('imports the mount module without starting a camera', async () => {
    app.dispose();
    camera.start.mockClear();
    vi.resetModules();
    await import('../src/main');
    expect(camera.start).not.toHaveBeenCalled();
  });

  it('keeps state in the shell even if a data attribute is changed', () => {
    document.querySelector<HTMLElement>('#screen')!.dataset.cameraState = 'complete';
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(document.body.textContent).toContain('Camera stopped.');
    expect(document.body.textContent).not.toContain("Point this device's camera");
  });

  it('makes disposal idempotent and ignores callbacks and retained actions after teardown', () => {
    camera.callbacks!.onState('denied');
    const retry = button('Try again')!;
    const starts = camera.start.mock.calls.length;
    app.dispose();
    app.dispose();
    retry.click();
    app.scanAnother();
    camera.callbacks!.onState('starting');
    scan();
    expect(document.querySelector('#screen')!.childNodes).toHaveLength(0);
    expect(document.querySelector('#screen button')).toBeNull();
    expect(camera.start).toHaveBeenCalledTimes(starts);
    expect(camera.stop).toHaveBeenCalledOnce();
  });

});
