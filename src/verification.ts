import { AirGapDecodeError, airGapHashGroups, formatAirGapHash } from './airgap';
import { COPY } from './copy';
import { button, element, focus, warningIcon } from './dom';
import { decodeErrorMessage, escapeDisplayText, verifyScannedText, type ReadoutField, type SignedReadout } from './readout';

const COPY_FEEDBACK_MS = 2000;
const PATH_LABEL_DEPTH = 2;
const CAPPED_DEPTH = 3;

function fields(rows: ReadoutField[], parentPath: number[] = []) {
  const list = element('dl', undefined, parentPath.length >= CAPPED_DEPTH ? 'capped-depth' : undefined);
  for (const [index, row] of rows.entries()) {
    const path = [...parentPath, index + 1];
    const term = element('dt');
    term.dataset.fieldPath = path.join('.');
    term.append(document.createTextNode(escapeDisplayText(row.label)));
    if (parentPath.length >= PATH_LABEL_DEPTH) term.append(element('span', path.join('.'), 'field-path'));
    const value = element('dd');
    if (Array.isArray(row.value)) value.append(fields(row.value, path));
    else {
      const text = escapeDisplayText(row.value);
      if (row.mono) value.classList.add('hex-value');
      if (row.numeric) value.classList.add('numeric-value');
      if (row.mono && text.includes('\n')) {
        const lines = element('ul', undefined, 'hex-list');
        lines.setAttribute('role', 'list');
        for (const [lineIndex, line] of text.split('\n').entries()) {
          if (lineIndex) lines.append(document.createTextNode('\n'));
          lines.append(element('li', line));
        }
        value.append(lines);
      } else if (row.placeholder) value.append(element('span', text, 'value-placeholder'));
      else if (row.caution) value.append(element('span', text, 'unknown-token'));
      else if (row.numeric && text.includes(' ')) {
        const unitStart = text.indexOf(' ');
        value.append(document.createTextNode(text.slice(0, unitStart)), element('span', text.slice(unitStart), 'numeric-unit'));
      } else value.append(document.createTextNode(text));
    }
    list.append(term, value);
  }
  return list;
}

function renderErrorView(container: HTMLElement, error: unknown) {
  const message = element('p', decodeErrorMessage(error), 'error');
  message.setAttribute('role', 'alert');
  message.prepend(warningIcon());
  container.append(element('h2', COPY.cannotVerify), message);
  if (error instanceof AirGapDecodeError && error.code === 'newerVersion') {
    container.append(element('p', 'Download the latest verifier from the Xverse release or support site on a connected device. Check its SHA-256 against both published channels on your offline device before opening it.'));
  }
  focus(message);
}

function createCopyButton(text: string) {
  const feedback = element('span', undefined, 'copy-status');
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-atomic', 'true');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let copying = false;
  let generation = 0;
  let lastFeedback = '';
  const node = button('Copy hash', () => { void copyHash(); }, 'secondary');
  function clear() {
    generation++;
    clearTimeout(timer);
    feedback.textContent = '';
    feedback.className = 'copy-status';
  }
  async function copyHash() {
    if (copying) return;
    copying = true;
    const current = generation;
    clearTimeout(timer);
    let message: string;
    let success = false;
    try {
      await navigator.clipboard.writeText(text);
      message = 'Copied';
      success = true;
    } catch {
      message = "Couldn't copy";
    } finally {
      copying = false;
    }
    if (!node.isConnected || current !== generation) return;
    // VoiceOver can skip consecutive identical live-region messages.
    if (message === lastFeedback) message += '\u00a0';
    lastFeedback = message;
    feedback.textContent = message;
    feedback.className = `copy-status ${success ? 'is-success' : 'is-error'}`;
    timer = setTimeout(clear, COPY_FEEDBACK_MS);
  }
  return { node, feedback, clear };
}

function renderHashCard(hash: string, network: SignedReadout['network'], hashLabel: string) {
  const card = element('section', undefined, 'hash-card');
  card.id = 'hash-card';
  const heading = element('h3', escapeDisplayText(hashLabel));
  heading.id = 'hash-heading';
  card.setAttribute('aria-labelledby', heading.id);
  const networkLabel = element('p', escapeDisplayText(network), 'network');
  networkLabel.dataset.network = network;
  const grid = element('ol', undefined, 'hash-grid');
  // Keep each four-character group distinct in the reading order.
  grid.setAttribute('role', 'list');
  for (const group of airGapHashGroups(hash)) grid.append(element('li', group));
  const copy = createCopyButton(hash);
  card.append(
    networkLabel, heading, grid,
    element('p', 'Compare with your Ledger screen. Sign only if every character matches.'),
    copy.node, copy.feedback,
  );
  return { card, clearFeedback: copy.clear };
}

function renderSignedDetails(readout: SignedReadout) {
  const details = element('section', undefined, 'signed-details');
  details.id = 'signed-details';
  const heading = element('h3', 'Signed details');
  heading.id = 'details-heading';
  details.setAttribute('aria-labelledby', heading.id);
  details.append(heading, fields(readout.fields.filter((row) => !row.disclosure)));
  if (readout.calls.length) {
    const calls = element('ol', undefined, 'calls');
    calls.setAttribute('role', 'list');
    for (const [index, call] of readout.calls.entries()) {
      const item = element('li', undefined, 'call');
      const header = element('div', undefined, 'call-header');
      const number = element('span', `${index + 1}.`, 'call-index');
      number.setAttribute('aria-hidden', 'true');
      const title = element('h4', escapeDisplayText(call.action), `call-action ${call.caution ? 'is-caution' : 'is-neutral'}`);
      header.append(number, title);
      item.append(header, fields(call.fields));
      calls.append(item);
    }
    details.append(calls);
  }
  for (const row of readout.fields) {
    if (!row.disclosure) continue;
    const disclosure = element('details');
    disclosure.append(element('summary', escapeDisplayText(row.label)));
    disclosure.append(fields(row.value));
    details.append(disclosure);
  }
  if (readout.statement) details.append(element('p', escapeDisplayText(readout.statement), 'info-callout'));
  return details;
}

export function renderScannedCode(container: HTMLElement, scanned: string, scanAnother?: HTMLButtonElement): (() => void) | undefined {
  container.replaceChildren();
  let result: ReturnType<typeof verifyScannedText>;
  try {
    result = verifyScannedText(scanned);
  } catch (error) {
    renderErrorView(container, error);
    return;
  }
  const title = element('h2', escapeDisplayText(result.readout.title));
  const { card, clearFeedback } = renderHashCard(formatAirGapHash(result.hash), result.readout.network, result.readout.hashLabel);
  const details = renderSignedDetails(result.readout);
  const actions = element('div', undefined, 'result-actions');
  const raw = button(COPY.rawData, showRaw, 'secondary');
  const back = button('Back', () => { showSummary(); raw.focus(); }, 'secondary');

  function showSummary() {
    actions.replaceChildren(raw);
    if (scanAnother) actions.append(scanAnother);
    container.replaceChildren(title, card, details, actions);
  }
  function showRaw() {
    clearFeedback();
    const rawTitle = element('h2', COPY.rawData);
    container.replaceChildren(
      rawTitle, back, element('p', COPY.rawSubtitle),
      element('pre', escapeDisplayText(JSON.stringify(result.payload, null, 2))),
    );
    if (scanAnother) {
      actions.replaceChildren(scanAnother);
      container.append(actions);
    }
    focus(rawTitle);
  }
  showSummary();
  focus(title);
  return clearFeedback;
}
