import { version } from '../package.json';
import { createCameraScanner, type CameraState } from './camera';
import { COPY } from './copy';
import { button, element, focus, infoIcon, warningIcon } from './dom';
import { renderScannedCode } from './verification';

export type ResultRenderer = (container: HTMLElement, scanned: string, scanAnother?: HTMLButtonElement) => (() => void) | undefined;

const CAMERA_PERMISSION_HINT_DELAY_MS = 8000;

const CAMERA_STATE_VIEW: Record<Exclude<CameraState, 'complete'>, {
  heading: string;
  message: string;
  role: 'status' | 'alert';
  active?: boolean;
  action?: typeof COPY.tryAgain | typeof COPY.scanAnother;
}> = {
  starting: { heading: COPY.scanTitle, message: 'Starting camera…', role: 'status', active: true },
  scanning: { heading: COPY.scanTitle, message: 'Looking for a QR code…', role: 'status', active: true },
  insecure: { heading: COPY.cameraUnavailable, message: 'The camera needs a secure page. Open this file directly, or over HTTPS.', role: 'alert' },
  unavailable: { heading: COPY.cameraUnavailable, message: 'This browser cannot access a camera. Open this file in current desktop Chrome, Firefox or Safari.', role: 'alert' },
  denied: { heading: COPY.cameraAccessNeeded, message: 'Allow camera access for this page in your browser settings, then try again. Check camera permissions in your system settings too.', role: 'alert', action: COPY.tryAgain },
  missing: { heading: COPY.cameraUnavailable, message: 'No camera found. Connect a camera and try again.', role: 'alert', action: COPY.tryAgain },
  interrupted: { heading: COPY.cameraUnavailable, message: COPY.cameraInterrupted, role: 'alert', action: COPY.tryAgain },
  failed: { heading: COPY.cameraUnavailable, message: "Couldn't start the camera. Close other apps using it and try again.", role: 'alert', action: COPY.tryAgain },
  'scan-error': { heading: COPY.cannotVerify, message: COPY.unreadableCode, role: 'alert', action: COPY.scanAnother },
  stopped: { heading: COPY.scanTitle, message: 'Camera stopped.', role: 'status', action: COPY.scanAnother },
};

function renderCameraPermissionHelp() {
  const help = element('details', undefined, 'camera-permission-help');
  const steps = element('dl');
  for (const [platform, instruction] of COPY.cameraPermissionSteps) {
    steps.append(element('dt', platform), element('dd', instruction));
  }
  help.append(element('summary', COPY.cameraPermissionHelp), steps, element('p', COPY.cameraPermissionRetry));
  return help;
}

export function mountVerifier(renderResult: ResultRenderer = renderScannedCode) {
  const screen = document.querySelector<HTMLElement>('#screen')!;
  const connection = document.querySelector<HTMLElement>('#connection')!;
  document.querySelector<HTMLElement>('#version')!.textContent = `Version ${version}`;
  let current: CameraState = 'stopped';
  let disposed = false;

  const video = element('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('aria-label', 'Camera viewfinder');
  const viewfinder = element('div', undefined, 'viewfinder');
  const viewfinderWindow = element('div', undefined, 'viewfinder-window');
  viewfinderWindow.setAttribute('aria-hidden', 'true');
  for (const corner of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) viewfinderWindow.append(element('span', undefined, `corner ${corner}`));
  const safetyNote = element('p', COPY.safetyNote, 'safety-note');
  safetyNote.prepend(infoIcon());
  viewfinder.append(video, viewfinderWindow);
  const status = element('p');
  status.id = 'camera-status';
  const results = element('section');
  results.id = 'scan-result';
  let clearResult: (() => void) | undefined;
  let permissionHintTimer: ReturnType<typeof setTimeout> | undefined;
  const scanner = createCameraScanner(video, {
    onState: showState,
    onCode(code) {
      if (disposed) return;
      const rescan = button(COPY.scanAnother, scanAnother);
      clearResult = renderResult(results, code, rescan);
      // Custom renderers and refusal views may leave the action to the shell.
      if (!results.contains(rescan)) screen.append(rescan);
      if (!results.contains(document.activeElement)) focus(screen);
    },
  });

  function resetResult() {
    clearResult?.();
    clearResult = undefined;
    results.replaceChildren();
  }

  function scanAnother() {
    if (disposed) return;
    resetResult();
    if (document.hidden) {
      scanner.stop();
      showState('stopped');
      return;
    }
    void scanner.start();
  }

  function showState(state: CameraState) {
    if (disposed) return;
    clearTimeout(permissionHintTimer);
    const wasActive = current === 'starting' || current === 'scanning';
    current = state;
    screen.dataset.cameraState = state;
    const view = state === 'complete' ? undefined : CAMERA_STATE_VIEW[state];
    if (state === 'scanning' && wasActive) {
      status.textContent = CAMERA_STATE_VIEW.scanning.message;
      return;
    }
    resetResult();
    screen.replaceChildren();
    document.body.classList.toggle('camera-active', Boolean(view?.active));
    document.body.classList.toggle('showing-result', !view);
    if (!view) {
      screen.append(results);
      return;
    }
    if (view.active) screen.append(viewfinder);
    screen.append(element('h2', view.heading));
    if (view.active) screen.append(element('p', COPY.scanInstruction, 'instruction'));
    status.setAttribute('role', view.role);
    status.className = view.role === 'status' ? 'status-line' : '';
    status.textContent = view.message;
    if (view.role === 'alert') status.prepend(warningIcon());
    screen.append(status);
    if (state === 'denied') screen.append(renderCameraPermissionHelp());
    if (view.action) screen.append(button(view.action, scanAnother));
    screen.append(safetyNote);
    if (view.role === 'alert') focus(status);
    else if (!view.active) focus(screen);
    if (state === 'starting') {
      permissionHintTimer = setTimeout(() => {
        status.textContent = `${view.message} Check your browser's camera permission prompt.`;
      }, CAMERA_PERMISSION_HINT_DELAY_MS);
    }
  }

  function updateConnection() {
    // Live regions announce their text, not aria-label, so the qualifier is hidden text, not a label.
    connection.replaceChildren(navigator.onLine ? 'Online' : 'Offline', element('span', COPY.connectionQualifier, 'sr-only'));
    connection.className = navigator.onLine ? 'pill online' : 'pill';
  }
  function stop() {
    scanner.stop();
    if (current === 'starting' || current === 'scanning') showState('stopped');
  }
  function stopWhenHidden() {
    if (document.hidden && (current === 'starting' || current === 'scanning')) stop();
  }
  window.addEventListener('online', updateConnection);
  window.addEventListener('offline', updateConnection);
  window.addEventListener('pagehide', stop);
  document.addEventListener('visibilitychange', stopWhenHidden);
  updateConnection();
  scanAnother();

  return {
    scanAnother,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(permissionHintTimer);
      resetResult();
      window.removeEventListener('online', updateConnection);
      window.removeEventListener('offline', updateConnection);
      window.removeEventListener('pagehide', stop);
      document.removeEventListener('visibilitychange', stopWhenHidden);
      scanner.stop();
      screen.replaceChildren();
      document.body.classList.remove('camera-active');
    },
  };
}
