import { version } from '../package.json';
import { createCameraScanner, type CameraState } from './camera';
import { renderScannedCode } from './verification';
import './style.css';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label: string, action: () => void) {
  const node = element('button', label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export type ResultRenderer = (container: HTMLElement, scanned: string) => void;

export function mountVerifier(renderResult: ResultRenderer = renderScannedCode) {
  const screen = document.querySelector<HTMLElement>('#screen')!;
  const connection = document.querySelector<HTMLElement>('#connection')!;
  document.querySelector<HTMLElement>('#version')!.textContent = `Version ${version}`;

  const video = element('video');
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('aria-label', 'Camera viewfinder');
  const viewfinder = element('div', undefined, 'viewfinder');
  const viewfinderWindow = element('div', undefined, 'viewfinder-window');
  viewfinderWindow.setAttribute('aria-hidden', 'true');
  viewfinder.append(video, viewfinderWindow);
  const status = element('p');
  status.id = 'camera-status';
  const results = element('section');
  results.id = 'scan-result';
  const scanner = createCameraScanner(video, {
    onState: showState,
    onCode(code) {
      renderResult(results, code);
      if (!results.contains(document.activeElement)) screen.focus();
    },
  });

  function scanAnother() {
    results.replaceChildren();
    void scanner.start();
  }

  function showState(state: CameraState) {
    if (state === 'scanning' && viewfinder.isConnected) {
      screen.dataset.cameraState = state;
      status.textContent = 'Looking for a QR code…';
      return;
    }
    results.replaceChildren();
    screen.replaceChildren();
    screen.dataset.cameraState = state;
    document.body.classList.toggle('camera-active', state === 'starting' || state === 'scanning');
    if (state === 'complete') {
      screen.append(results, button('Scan another', scanAnother));
      return;
    }
    screen.append(
      element('h2', 'Scan QR Code'),
      element('p', "Point this device's camera at the QR code on your computer."),
    );
    status.setAttribute('role', state === 'starting' || state === 'scanning' || state === 'stopped' ? 'status' : 'alert');
    switch (state) {
      case 'starting': status.textContent = 'Starting camera…'; break;
      case 'scanning': status.textContent = 'Looking for a QR code…'; break;
      case 'insecure': status.textContent = 'The camera needs a secure page. Open this file directly, or over HTTPS.'; break;
      case 'unavailable': status.textContent = 'This browser cannot access a camera. Open this file in current desktop Chrome, Firefox or Safari.'; break;
      case 'denied': status.textContent = 'Allow camera access for this page in your browser settings, then try again. Check camera permissions in your system settings too.'; break;
      case 'missing': status.textContent = 'No camera found. Use a device with a camera.'; break;
      case 'failed': status.textContent = "Couldn't start the camera. Close other apps using it and try again."; break;
      case 'scan-error': status.textContent = "Couldn't read this code. Try again."; break;
      case 'stopped': status.textContent = 'Camera stopped.'; break;
    }
    if (state === 'starting' || state === 'scanning') screen.append(viewfinder);
    screen.append(status);
    if (state === 'denied' || state === 'failed') screen.append(button('Try again', scanAnother));
    if (state === 'scan-error' || state === 'stopped') screen.append(button('Scan another', scanAnother));
    if (status.getAttribute('role') === 'alert') {
      status.tabIndex = -1;
      status.focus();
    } else if (state !== 'starting' && state !== 'scanning') screen.focus();
  }

  function updateConnection() {
    connection.textContent = navigator.onLine ? 'Online' : 'Offline (as reported by this browser)';
    connection.className = navigator.onLine ? 'pill warning' : 'pill';
  }
  function stop() { scanner.stop(); }
  function stopWhenHidden() {
    const state = screen.dataset.cameraState;
    if (document.hidden && (state === 'starting' || state === 'scanning')) scanner.stop();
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
      window.removeEventListener('online', updateConnection);
      window.removeEventListener('offline', updateConnection);
      window.removeEventListener('pagehide', stop);
      document.removeEventListener('visibilitychange', stopWhenHidden);
      scanner.stop();
    },
  };
}

if (document.querySelector('#screen')) mountVerifier();
