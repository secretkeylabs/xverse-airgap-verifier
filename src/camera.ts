import jsQR from 'jsqr';

export type CameraState =
  | 'starting' | 'scanning' | 'insecure' | 'unavailable' | 'denied'
  | 'missing' | 'failed' | 'interrupted' | 'scan-error' | 'complete' | 'stopped';

function createFrameReader(video: HTMLVideoElement) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas unavailable');
  return () => {
    if (!(video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight)) return null;
    if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
    if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;
    context.drawImage(video, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' });
  };
}

function mapCameraError(error: unknown): CameraState {
  const name = error instanceof Error ? error.name : '';
  return ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(name)
    ? 'denied'
    : ['NotFoundError', 'DevicesNotFoundError'].includes(name) ? 'missing' : 'failed';
}

export function createCameraScanner(
  video: HTMLVideoElement,
  // The complete state is delivered after release and before onCode.
  callbacks: { onState: (state: CameraState) => void; onCode: (code: string) => void },
) {
  let attempt = 0;
  let stream: MediaStream | undefined;
  let frame: number | undefined;
  let scanning = false;
  let removeListeners = () => {};

  function release() {
    attempt++;
    scanning = false;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    removeListeners();
    removeListeners = () => {};
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    video.pause();
    video.srcObject = null;
  }

  function finish(current: number, state: CameraState) {
    if (current !== attempt) return;
    release();
    callbacks.onState(state);
  }

  function watchStream(current: number, opened: MediaStream) {
    const interrupted = () => finish(current, scanning ? 'interrupted' : 'failed');
    const tracks = opened.getTracks();
    tracks.forEach((track) => track.addEventListener('ended', interrupted));
    video.addEventListener('error', interrupted);
    return () => {
      tracks.forEach((track) => track.removeEventListener('ended', interrupted));
      video.removeEventListener('error', interrupted);
    };
  }

  function scanLoop(current: number, read: ReturnType<typeof createFrameReader>) {
    const scanFrame = () => {
      if (current !== attempt) return;
      try {
        const code = read();
        if (current !== attempt) return;
        if (code) {
          finish(current, 'complete');
          try {
            callbacks.onCode(code.data);
          } catch {
            callbacks.onState('scan-error');
          }
          return;
        }
        frame = requestAnimationFrame(scanFrame);
      } catch {
        finish(current, 'scan-error');
      }
    };
    frame = requestAnimationFrame(scanFrame);
  }

  async function start() {
    release();
    const current = attempt;
    callbacks.onState('starting');
    if (!globalThis.isSecureContext) {
      finish(current, 'insecure');
      return;
    }
    if (typeof navigator.mediaDevices?.getUserMedia !== 'function') {
      finish(current, 'unavailable');
      return;
    }
    try {
      const opened = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: 'environment' } },
      });
      if (current !== attempt) {
        opened.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = opened;
      removeListeners = watchStream(current, opened);
      video.srcObject = opened;
      await video.play();
      if (current !== attempt) return;
      const read = createFrameReader(video);
      scanning = true;
      callbacks.onState('scanning');
      scanLoop(current, read);
    } catch (error) {
      finish(current, mapCameraError(error));
    }
  }

  return { start, stop: release };
}
