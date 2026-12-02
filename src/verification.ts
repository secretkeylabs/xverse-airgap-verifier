import { AirGapDecodeError } from './airgap';
import { decodeErrorMessage, formatAirGapHash, verifyScannedText, type ReadoutField } from './readout';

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

function fields(rows: ReadoutField[]) {
  const list = element('dl');
  for (const row of rows) list.append(element('dt', row.label), element('dd', row.value));
  return list;
}

function focus(node: HTMLElement) {
  node.tabIndex = -1;
  node.focus();
}

export function renderScannedCode(container: HTMLElement, scanned: string): void {
  container.replaceChildren();
  let result: ReturnType<typeof verifyScannedText>;
  try {
    result = verifyScannedText(scanned);
  } catch (error) {
    const message = element('p', decodeErrorMessage(error), 'error');
    message.setAttribute('role', 'alert');
    container.append(message);
    if (error instanceof AirGapDecodeError && error.code === 'newerVersion') {
      container.append(element('p', 'Download the latest verifier from the Xverse release or support site on a connected device. Check its SHA-256 against both published channels on your offline device before opening it.'));
    }
    focus(message);
    return;
  }

  const { readout, network, payload } = result;
  const hash = formatAirGapHash(result.hash);
  const title = element('h2', readout.title);
  const hashCard = element('section', undefined, 'hash-card');
  const grid = element('ol', undefined, 'hash-grid');
  // Keep each four-character group distinct in the reading order.
  grid.setAttribute('role', 'list');
  for (let offset = 0; offset < hash.length; offset += 4) {
    grid.append(element('li', hash.slice(offset, offset + 4)));
  }
  const feedback = element('span', undefined, 'copy-status');
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-atomic', 'true');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let copying = false;
  let lastFeedback = '';
  const copy = button('Copy hash', () => { void copyHash(); });
  async function copyHash() {
    if (copying) return;
    copying = true;
    clearTimeout(timer);
    let message: string;
    try {
      await navigator.clipboard.writeText(hash);
      message = 'Copied';
    } catch {
      message = "Couldn't copy";
    } finally {
      copying = false;
    }
    if (!copy.isConnected) return;
    // VoiceOver can skip consecutive identical live-region messages.
    if (message === lastFeedback) message += '\u00a0';
    lastFeedback = message;
    feedback.textContent = message;
    timer = setTimeout(() => { feedback.textContent = ''; }, 2000);
  }
  hashCard.append(
    element('p', network, 'network'),
    element('h3', readout.hashLabel),
    grid,
    element('p', 'Compare with your Ledger screen. Sign only if every character matches.'),
    copy, feedback,
  );

  const details = element('section', undefined, 'signed-details');
  details.append(element('h3', 'Signed details'), fields(readout.fields));
  if (readout.calls.length) {
    const calls = element('ol', undefined, 'calls');
    for (const call of readout.calls) {
      const item = element('li', undefined, 'call');
      item.append(element('h4', call.action), fields(call.fields));
      calls.append(item);
    }
    details.append(calls);
  }
  if (readout.statement) details.append(element('p', readout.statement));

  const raw = button('Raw data', () => {
    const rawTitle = element('h2', 'Raw data');
    container.replaceChildren(
      rawTitle,
      element('p', 'The decoded payload, exactly as received.'),
      element('pre', JSON.stringify(payload, null, 2)),
      button('Back', () => {
        container.replaceChildren(title, hashCard, details, raw);
        raw.focus();
      }),
    );
    focus(rawTitle);
  });
  container.append(title, hashCard, details, raw);
  focus(title);
}
