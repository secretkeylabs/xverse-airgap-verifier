import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jsQR from 'jsqr';
import { createCameraScanner, type CameraState } from '../src/camera';

vi.mock('jsqr', () => ({ default: vi.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function media() {
  const track = Object.assign(new EventTarget(), { stop: vi.fn() });
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  return { stream, track };
}

describe('camera scanning', () => {
  let video: HTMLVideoElement;
  let states: CameraState[];
  let onCode: ReturnType<typeof vi.fn<(code: string) => void>>;
  let getUserMedia: ReturnType<typeof vi.fn>;
  let pixels: ReturnType<typeof vi.fn>;
  let frames: Map<number, FrameRequestCallback>;
  let scanner: ReturnType<typeof createCameraScanner>;
  let opened: ReturnType<typeof media>;

  function frame() {
    const [id, callback] = [...frames][0];
    frames.delete(id);
    callback(0);
    return callback;
  }

  beforeEach(() => {
    states = [];
    onCode = vi.fn();
    opened = media();
    getUserMedia = vi.fn().mockResolvedValue(opened.stream);
    pixels = vi.fn().mockReturnValue({ data: new Uint8ClampedArray(16), width: 2, height: 2 });
    frames = new Map();
    let nextFrame = 0;
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage: vi.fn(), getImageData: pixels }) }) });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame; });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    video = Object.assign(new EventTarget(), {
      srcObject: null, play: vi.fn().mockResolvedValue(undefined), pause: vi.fn(),
      readyState: 2, videoWidth: 2, videoHeight: 2,
    }) as unknown as HTMLVideoElement;
    vi.mocked(jsQR).mockReset().mockReturnValue(null);
    scanner = createCameraScanner(video, { onState: (state) => states.push(state), onCode });
  });

  afterEach(() => { scanner.stop(); vi.unstubAllGlobals(); });

  it('explains an insecure page before requesting permission, even when the API is present', async () => {
    vi.stubGlobal('isSecureContext', false);
    await scanner.start();
    expect(states).toEqual(['starting', 'insecure']);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('explains an insecure page when the browser also hides the camera API', async () => {
    vi.stubGlobal('isSecureContext', false);
    vi.stubGlobal('navigator', {});
    await scanner.start();
    expect(states.at(-1)).toBe('insecure');
  });

  it('distinguishes an unavailable camera API on a secure page', async () => {
    vi.stubGlobal('navigator', {});
    await scanner.start();
    expect(states.at(-1)).toBe('unavailable');
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it.each([
    ['NotAllowedError', 'denied'], ['PermissionDeniedError', 'denied'], ['SecurityError', 'denied'],
    ['NotFoundError', 'missing'], ['DevicesNotFoundError', 'missing'],
    ['NotReadableError', 'failed'], ['AbortError', 'failed'], ['OverconstrainedError', 'failed'],
  ] as const)('shows a distinct recovery state for %s', async (name, state) => {
    getUserMedia.mockRejectedValue(new DOMException('private camera details', name));
    await scanner.start();
    expect(states.at(-1)).toBe(state);
    expect(onCode).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
  });

  it('starts scanning without audio after permission and playback succeed', async () => {
    await scanner.start();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: false, video: { facingMode: { ideal: 'environment' } } });
    expect(states).toEqual(['starting', 'scanning']);
    expect(video.srcObject).toBe(opened.stream);
    frame();
    expect(frames.size).toBe(1);
  });

  it('resizes the canvas only when video dimensions change', async () => {
    let width = 300;
    let height = 150;
    const setWidth = vi.fn((value: number) => { width = value; });
    const setHeight = vi.fn((value: number) => { height = value; });
    const canvas = {
      get width() { return width; }, set width(value: number) { setWidth(value); },
      get height() { return height; }, set height(value: number) { setHeight(value); },
      getContext: () => ({ drawImage: vi.fn(), getImageData: pixels }),
    };
    vi.stubGlobal('document', { createElement: () => canvas });
    await scanner.start();
    frame();
    frame();
    expect(setWidth).toHaveBeenCalledExactlyOnceWith(2);
    expect(setHeight).toHaveBeenCalledExactlyOnceWith(2);
    Object.assign(video, { videoWidth: 4, videoHeight: 3 });
    frame();
    expect(setWidth.mock.calls).toEqual([[2], [4]]);
    expect(setHeight.mock.calls).toEqual([[2], [3]]);
    expect(pixels).toHaveBeenLastCalledWith(0, 0, 4, 3);
  });

  it('can retry permission denial without preserving the error', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'));
    await scanner.start();
    await scanner.start();
    expect(states).toEqual(['starting', 'denied', 'starting', 'scanning']);
  });

  it('stops the camera before delivering the first code and ignores later frames', async () => {
    vi.mocked(jsQR).mockReturnValue({ data: 'first' } as ReturnType<typeof jsQR>);
    onCode.mockImplementation(() => expect(opened.track.stop).toHaveBeenCalledOnce());
    await scanner.start();
    const lateFrame = frame();
    lateFrame(0);
    expect(onCode).toHaveBeenCalledExactlyOnceWith('first');
    expect(states.at(-1)).toBe('complete');
    expect(frames.size).toBe(0);
    expect(video.srcObject).toBeNull();
  });

  it('decodes each frame without the inverted pass', async () => {
    await scanner.start();
    frame();
    expect(vi.mocked(jsQR).mock.calls[0][3]).toEqual({ inversionAttempts: 'dontInvert' });
  });

  it('preserves a completed result when stopped and can explicitly scan again', async () => {
    vi.mocked(jsQR).mockReturnValueOnce({ data: 'first' } as ReturnType<typeof jsQR>);
    await scanner.start();
    frame();
    scanner.stop();
    scanner.stop();
    expect(states).toEqual(['starting', 'scanning', 'complete']);
    expect(onCode).toHaveBeenCalledExactlyOnceWith('first');
    expect(opened.track.stop).toHaveBeenCalledOnce();
    expect(video.srcObject).toBeNull();
    expect(frames.size).toBe(0);
    await scanner.start();
    expect(states.slice(-2)).toEqual(['starting', 'scanning']);
    scanner.stop();
    expect(states.at(-1)).toBe('scanning');
    expect(frames.size).toBe(0);
  });

  it('stops on a frame error and can scan another after that error', async () => {
    await scanner.start();
    pixels.mockImplementationOnce(() => { throw new Error('frame failed'); });
    frame();
    expect(states.at(-1)).toBe('scan-error');
    expect(opened.track.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    expect(onCode).not.toHaveBeenCalled();
    await scanner.start();
    expect(states.at(-1)).toBe('scanning');
  });

  it('stops on QR decoding errors instead of leaving a live camera', async () => {
    vi.mocked(jsQR).mockImplementation(() => { throw new Error('decode failed'); });
    await scanner.start();
    frame();
    expect(states.at(-1)).toBe('scan-error');
    expect(opened.track.stop).toHaveBeenCalledOnce();
  });

  it('stops when playback fails', async () => {
    vi.mocked(video.play).mockRejectedValue(new Error('play failed'));
    await scanner.start();
    expect(states.at(-1)).toBe('failed');
    expect(opened.track.stop).toHaveBeenCalledOnce();
  });

  it('stops if the browser cannot provide the scan canvas', async () => {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
    await scanner.start();
    expect(states.at(-1)).toBe('failed');
    expect(opened.track.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
  });

  it('waits for camera pixels rather than reading a blank frame', async () => {
    Object.assign(video, { readyState: 1, videoWidth: 0 });
    await scanner.start();
    frame();
    expect(jsQR).not.toHaveBeenCalled();
    expect(frames.size).toBe(1);
    Object.assign(video, { readyState: 2, videoWidth: 2 });
    frame();
    expect(jsQR).toHaveBeenCalledOnce();
  });

  it('keeps scanning stopped if the result handler refuses a code', async () => {
    vi.mocked(jsQR).mockReturnValue({ data: 'invalid' } as ReturnType<typeof jsQR>);
    onCode.mockImplementation(() => { throw new Error('not supported'); });
    await scanner.start();
    frame();
    expect(states.at(-1)).toBe('scan-error');
    expect(opened.track.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
  });

  it.each(['ended', 'error'])('stops if the active camera emits %s', async (event) => {
    await scanner.start();
    (event === 'ended' ? opened.track : video).dispatchEvent(new Event(event));
    expect(states).toEqual(['starting', 'scanning', 'interrupted']);
    expect(opened.track.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    expect(video.srcObject).toBeNull();
    expect(onCode).not.toHaveBeenCalled();
    (event === 'ended' ? opened.track : video).dispatchEvent(new Event(event));
    expect(states).toHaveLength(3);
    await scanner.start();
    expect(states.slice(-2)).toEqual(['starting', 'scanning']);
  });

  it.each(['ended', 'error'])('treats %s during playback startup as start failure', async (event) => {
    const pending = deferred<void>();
    vi.mocked(video.play).mockReturnValueOnce(pending.promise);
    const starting = scanner.start();
    await Promise.resolve();
    (event === 'ended' ? opened.track : video).dispatchEvent(new Event(event));
    expect(states).toEqual(['starting', 'failed']);
    expect(opened.track.stop).toHaveBeenCalledOnce();
    pending.resolve();
    await starting;
    expect(states).toEqual(['starting', 'failed']);
    expect(frames.size).toBe(0);
    expect(onCode).not.toHaveBeenCalled();
  });

  it.each(['ended', 'error'])('ignores %s after completion and after stop', async (event) => {
    await scanner.start();
    vi.mocked(jsQR).mockReturnValueOnce({ data: 'complete' } as ReturnType<typeof jsQR>);
    frame();
    (event === 'ended' ? opened.track : video).dispatchEvent(new Event(event));
    expect(states).toEqual(['starting', 'scanning', 'complete']);
    expect(onCode).toHaveBeenCalledExactlyOnceWith('complete');
    await scanner.start();
    scanner.stop();
    const previous = [...states];
    (event === 'ended' ? opened.track : video).dispatchEvent(new Event(event));
    expect(states).toEqual(previous);
    expect(frames.size).toBe(0);
    expect(video.srcObject).toBeNull();
  });

  it('releases a camera opened by an abandoned attempt without replacing the new camera', async () => {
    const pending = deferred<MediaStream>();
    const abandoned = media();
    getUserMedia.mockReturnValueOnce(pending.promise);
    const first = scanner.start();
    await scanner.start();
    pending.resolve(abandoned.stream);
    await first;
    expect(abandoned.track.stop).toHaveBeenCalledOnce();
    expect(opened.track.stop).not.toHaveBeenCalled();
    expect(video.srcObject).toBe(opened.stream);
    expect(states).toEqual(['starting', 'starting', 'scanning']);
  });

  it('ignores a permission rejection from an abandoned attempt', async () => {
    const pending = deferred<MediaStream>();
    getUserMedia.mockReturnValueOnce(pending.promise);
    const first = scanner.start();
    await scanner.start();
    pending.reject(new DOMException('', 'NotAllowedError'));
    await first;
    expect(states.at(-1)).toBe('scanning');
  });

  it('ignores old playback completion and old frames after a restart', async () => {
    const pending = deferred<void>();
    vi.mocked(video.play).mockReturnValueOnce(pending.promise);
    const first = scanner.start();
    await Promise.resolve();
    await scanner.start();
    pending.resolve();
    await first;
    expect(states).toEqual(['starting', 'starting', 'scanning']);
    const oldFrame = frame();
    await scanner.start();
    vi.mocked(jsQR).mockReturnValue({ data: 'stale' } as ReturnType<typeof jsQR>);
    oldFrame(0);
    expect(onCode).not.toHaveBeenCalled();
  });

  it('does not reopen the camera if a pending request resolves after the page stops', async () => {
    const pending = deferred<MediaStream>();
    getUserMedia.mockReturnValueOnce(pending.promise);
    const first = scanner.start();
    scanner.stop();
    pending.resolve(opened.stream);
    await first;
    expect(opened.track.stop).toHaveBeenCalledOnce();
    expect(states).toEqual(['starting']);
    expect(frames.size).toBe(0);
  });
});
