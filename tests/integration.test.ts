// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jsQR from 'jsqr';
import { mountVerifier } from '../src/main';
import { loadShell, button } from './support/verifierHarness';
import vectors from '../vendor/core/airgap/vectors.json';

vi.mock('jsqr', () => ({ default: vi.fn() }));

describe('real scanner and verifier shell lifecycle', () => {
  let app: ReturnType<typeof mountVerifier>;
  let frames: Map<number, FrameRequestCallback>;
  let track: EventTarget & { stop: ReturnType<typeof vi.fn> };
  let stream: MediaStream;
  let getUserMedia: ReturnType<typeof vi.fn>;

  function scan(code = vectors.valid[0].encoded) {
    vi.mocked(jsQR).mockReturnValueOnce({ data: code } as ReturnType<typeof jsQR>);
    const [id, callback] = [...frames][0];
    frames.delete(id);
    callback(0);
  }
  async function scanning() {
    await vi.waitFor(() => expect(document.querySelector('#screen')!.getAttribute('data-camera-state')).toBe('scanning'));
  }

  beforeEach(async () => {
    loadShell();
    frames = new Map();
    let nextFrame = 0;
    track = Object.assign(new EventTarget(), { stop: vi.fn() });
    stream = Object.assign(new MediaStream(), { getTracks: () => [track as unknown as MediaStreamTrack] });
    getUserMedia = vi.fn().mockResolvedValue(stream);
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia }, onLine: false });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame; });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLVideoElement) {
      Object.defineProperties(this, {
        videoWidth: { configurable: true, value: 2 },
        videoHeight: { configurable: true, value: 2 },
      });
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(16), width: 2, height: 2 }),
    } as unknown as CanvasRenderingContext2D);
    // Happy DOM omits the media readiness constants.
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
    vi.mocked(jsQR).mockReset().mockReturnValue(null);
    app = mountVerifier();
    await scanning();
  });
  afterEach(() => { app?.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('releases the stream before rendering and preserves a completed result on pagehide', () => {
    scan();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    const title = document.querySelector('#scan-result h2');
    expect(document.activeElement).toBe(title);
    window.dispatchEvent(new Event('pagehide'));
    expect(document.querySelector('#scan-result h2')).toBe(title);
    expect(button('Scan another')).toBeDefined();
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it('clears a completed result and shows stopped when Scan another is used while hidden', () => {
    scan();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    button('Scan another').click();
    expect(document.querySelector('.hash-card')).toBeNull();
    expect(document.querySelector('#screen')!.getAttribute('data-camera-state')).toBe('stopped');
    expect(document.body.textContent).toContain('Camera stopped.');
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it.each(['visibilitychange', 'pagehide'])('shows stopped on %s while scanning and requires explicit restart', async (event) => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    (event === 'pagehide' ? window : document).dispatchEvent(new Event(event));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(document.querySelector('video')).toBeNull();
    expect(document.body.textContent).toContain('Camera stopped.');
    expect(frames.size).toBe(0);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(getUserMedia).toHaveBeenCalledOnce();
    button('Scan another').click();
    await scanning();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('focuses and announces a refusal with the stream stopped and can recover', async () => {
    scan('invalid');
    const alert = document.querySelector('[role="alert"]')!;
    expect(document.activeElement).toBe(alert);
    expect(alert.textContent).toBe("This isn't an Xverse verification code.");
    expect(track.stop).toHaveBeenCalledOnce();
    expect(document.querySelector('video, .hash-card')).toBeNull();
    button('Scan another').click();
    await scanning();
    scan();
    expect(document.querySelector('.hash-card')).not.toBeNull();
  });

  it.each(['ended', 'error'])('announces %s during scanning as an interruption and retries once', async (event) => {
    const video = document.querySelector('video')!;
    const lateFrame = [...frames.values()][0];
    (event === 'ended' ? track : video).dispatchEvent(new Event(event));
    const alert = document.querySelector('[role="alert"]')!;
    expect(document.querySelector('h2')!.textContent).toBe('Camera unavailable');
    expect(alert.textContent).toBe('Camera disconnected. Check the camera and try again.');
    expect(document.activeElement).toBe(alert);
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    vi.mocked(jsQR).mockReturnValueOnce({ data: vectors.valid[0].encoded } as ReturnType<typeof jsQR>);
    lateFrame(0);
    expect(document.querySelector('.hash-card')).toBeNull();
    expect(getUserMedia).toHaveBeenCalledOnce();
    (event === 'ended' ? track : video).dispatchEvent(new Event(event));
    expect(document.querySelector('[role="alert"]')).toBe(alert);
    button('Try again').click();
    await scanning();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it.each(['ended', 'error'])('announces %s during startup as a start failure', async (event) => {
    let finishPlayback!: () => void;
    // The scanner retains the video even when its view is temporarily detached.
    const video = document.querySelector('video')!;
    vi.mocked(video.play).mockImplementationOnce(() => new Promise<void>((resolve) => { finishPlayback = resolve; }));
    app.scanAnother();
    await vi.waitFor(() => expect(finishPlayback).toBeTypeOf('function'));
    (event === 'ended' ? track : video).dispatchEvent(new Event(event));
    const alert = document.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe("Couldn't start the camera. Close other apps using it and try again.");
    expect(document.activeElement).toBe(alert);
    expect(frames.size).toBe(0);
    finishPlayback();
    await Promise.resolve();
    expect(document.querySelector('[role="alert"]')).toBe(alert);
    expect(document.querySelector('video, .hash-card')).toBeNull();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it.each(['ended', 'error'])('ignores %s after completion and disposal', (event) => {
    const video = document.querySelector('video')!;
    scan();
    const title = document.querySelector('#scan-result h2');
    (event === 'ended' ? track : video).dispatchEvent(new Event(event));
    expect(document.querySelector('#scan-result h2')).toBe(title);
    expect(document.activeElement).toBe(title);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    app.dispose();
    (event === 'ended' ? track : video).dispatchEvent(new Event(event));
    expect(document.querySelector('#screen')!.childNodes).toHaveLength(0);
    expect(frames.size).toBe(0);
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it.each(['ended', 'error'])('ignores %s when disposed during scanning', (event) => {
    const video = document.querySelector('video')!;
    app.dispose();
    (event === 'ended' ? track : video).dispatchEvent(new Event(event));
    expect(document.querySelector('#screen')!.childNodes).toHaveLength(0);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it('releases a pending stream after disposal without recreating a view or restart action', async () => {
    let resolve!: (value: MediaStream) => void;
    getUserMedia.mockImplementationOnce(() => new Promise<MediaStream>((yes) => { resolve = yes; }));
    app.scanAnother();
    app.dispose();
    const lateTrack = Object.assign(new EventTarget(), { stop: vi.fn() });
    const lateStream = Object.assign(new MediaStream(), { getTracks: () => [lateTrack as unknown as MediaStreamTrack] });
    resolve(lateStream);
    await vi.waitFor(() => expect(lateTrack.stop).toHaveBeenCalledOnce());
    expect(document.querySelector('#screen')!.childNodes).toHaveLength(0);
    expect(frames.size).toBe(0);
    const starts = getUserMedia.mock.calls.length;
    app.scanAnother();
    expect(getUserMedia).toHaveBeenCalledTimes(starts);
  });
});
