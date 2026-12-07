import { readFileSync } from 'node:fs';
import { expect, vi } from 'vitest';
type Callbacks = Parameters<typeof import('../../src/camera').createCameraScanner>[1];

export const cameraMock = {
  callbacks: undefined as Callbacks | undefined,
  start: vi.fn(),
  stop: vi.fn(),
  create(_video: HTMLVideoElement, callbacks: Callbacks) {
    cameraMock.callbacks = callbacks;
    return { start: cameraMock.start, stop: cameraMock.stop };
  },
};

export function loadShell() {
  document.documentElement.innerHTML = readFileSync('index.html', 'utf8');
  const style = document.createElement('style');
  style.textContent = readFileSync('src/style.css', 'utf8');
  document.head.append(style);
}

export async function mount() {
  cameraMock.start.mockReset().mockImplementation(async () => cameraMock.callbacks!.onState('starting'));
  // Match the real scanner: stopping releases resources without changing the view.
  cameraMock.stop.mockReset();
  loadShell();
  const { mountVerifier } = await import('../../src/main');
  return { app: mountVerifier(), mountVerifier };
}

export function findButton(label: string) {
  return [...document.querySelectorAll('button')].find((node) => node.textContent === label);
}

export function button(label: string) {
  const node = findButton(label);
  expect(node, `Missing ${label} button`).toBeDefined();
  return node!;
}

export function scan(code = 'code') {
  cameraMock.callbacks!.onState('complete');
  cameraMock.callbacks!.onCode(code);
}
