import jsQR from 'jsqr';

export type CameraState =
  | 'starting' | 'scanning' | 'insecure' | 'unavailable' | 'denied'
  | 'missing' | 'failed' | 'scan-error' | 'complete' | 'stopped';

export function createCameraScanner(
  video: HTMLVideoElement,
  callbacks: { onState: (state: CameraState) => void; onCode: (code: string) => void },
) {
  let attempt = 0;
  let stream: MediaStream | undefined;
  let frame: number | undefined;
  let removeListeners = () => {};

  function release() {
    attempt++;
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
      const interrupted = () => finish(current, 'failed');
      const tracks = opened.getTracks();
      tracks.forEach((track) => track.addEventListener('ended', interrupted));
      video.addEventListener('error', interrupted);
      removeListeners = () => {
        tracks.forEach((track) => track.removeEventListener('ended', interrupted));
        video.removeEventListener('error', interrupted);
      };
      video.srcObject = opened;
      await video.play();
      if (current !== attempt) return;
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Canvas unavailable');
      callbacks.onState('scanning');

      const scanFrame = () => {
        if (current !== attempt) return;
        try {
          if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            context.drawImage(video, 0, 0);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(pixels.data, pixels.width, pixels.height);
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
          }
          frame = requestAnimationFrame(scanFrame);
        } catch {
          finish(current, 'scan-error');
        }
      };
      frame = requestAnimationFrame(scanFrame);
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      const state = ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(name)
        ? 'denied'
        : ['NotFoundError', 'DevicesNotFoundError'].includes(name) ? 'missing' : 'failed';
      finish(current, state);
    }
  }

  return {
    start,
    stop() { release(); callbacks.onState('stopped'); },
  };
}
