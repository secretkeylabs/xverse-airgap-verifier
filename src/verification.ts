import { AirGapDecodeError, airGapHashGroups, formatAirGapHash } from './airgap';
import { COPY } from './copy';
import { element, focus, warningIcon } from './dom';
import { TOKEN_ICONS } from './icons';
import { decodeErrorMessage, escapeDisplayText, verifyScannedText, type ReadoutField, type ScalarReadoutField, type SignedReadout } from './readout';

const PATH_LABEL_DEPTH = 2;
const CAPPED_DEPTH = 3;

function tokenBadge(symbol: string | null) {
  const url = symbol ? TOKEN_ICONS[symbol as keyof typeof TOKEN_ICONS] : undefined;
  if (url) {
    const image = element('img', undefined, 'token-icon');
    image.src = url;
    image.alt = '';
    return image;
  }
  const badge = element('span', symbol ? symbol.slice(0, 1) : '?', 'token-icon token-fallback');
  badge.setAttribute('aria-hidden', 'true');
  return badge;
}

function fieldValue(row: ScalarReadoutField, value: HTMLElement) {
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
  else {
    const target = row.caution ? element('span', undefined, 'caution-value') : value;
    if (row.numeric && text.includes(' ')) {
      const unitStart = text.lastIndexOf(' ');
      target.append(document.createTextNode(text.slice(0, unitStart)), element('span', text.slice(unitStart), 'numeric-unit'));
    } else target.append(document.createTextNode(text));
    if (target !== value) value.append(target);
  }
  if (row.sub) value.append(element('span', escapeDisplayText(row.sub), 'value-sub'));
}

/** Top-level rows become cards; nested message fields stay a plain list inside their card. */
function fields(rows: ReadoutField[], parentPath: number[] = [], asCards = parentPath.length === 0) {
  const topLevel = asCards;
  const list = element('dl', undefined, topLevel ? 'cards' : parentPath.length >= CAPPED_DEPTH ? 'capped-depth' : undefined);
  for (const [index, row] of rows.entries()) {
    const path = [...parentPath, index + 1];
    const term = element('dt');
    term.dataset.fieldPath = path.join('.');
    if (!Array.isArray(row.value) && row.icon !== undefined) term.append(tokenBadge(row.icon));
    term.append(document.createTextNode(escapeDisplayText(row.label)));
    if (parentPath.length >= PATH_LABEL_DEPTH) term.append(element('span', path.join('.'), 'field-path'));
    const value = element('dd');
    if (Array.isArray(row.value)) value.append(fields(row.value, path, false));
    else fieldValue(row as ScalarReadoutField, value);
    const parts: HTMLElement[] = [term, value];
    if (!Array.isArray(row.value) && row.detail) parts.push(element('dd', escapeDisplayText(row.detail), 'field-detail hex-value'));
    if (topLevel) {
      const card = element('div', undefined, `card${row.row ? ' is-row' : ''}`);
      card.append(...parts);
      list.append(card);
    } else list.append(...parts);
  }
  return list;
}

function renderErrorView(container: HTMLElement, error: unknown) {
  const message = element('p', decodeErrorMessage(error), 'error');
  message.setAttribute('role', 'alert');
  message.prepend(warningIcon());
  container.append(element('h2', COPY.cannotVerify), message);
  if (error instanceof AirGapDecodeError && error.code === 'newerVersion') {
    container.append(element('p', 'Download the latest verifier on a connected device from https://github.com/secretkeylabs/xverse-airgap-verifier/releases (type this address rather than searching for it). Compute its SHA-256 on your offline device and compare it with the one in the release description, read on a second trusted device, before opening it.'));
  }
  focus(message);
}

function renderHashCard(hash: string, hashLabel: string) {
  const card = element('section', undefined, 'hash-card');
  card.id = 'hash-card';
  const heading = element('h3', escapeDisplayText(hashLabel));
  heading.id = 'hash-heading';
  card.setAttribute('aria-labelledby', heading.id);
  const grid = element('ol', undefined, 'hash-grid');
  // Keep each four-character group distinct in the reading order.
  grid.setAttribute('role', 'list');
  for (const group of airGapHashGroups(hash)) grid.append(element('li', group));
  card.append(heading, grid, element('p', 'Compare with your Ledger screen. Sign only if every character matches.', 'hint'));
  return card;
}

function renderSignedDetails(readout: SignedReadout) {
  const details = element('section', undefined, 'signed-details');
  details.id = 'signed-details';
  details.setAttribute('aria-label', 'Signed details');
  details.append(fields(readout.fields.filter((row) => !row.disclosure)));
  for (const row of readout.fields) {
    if (!row.disclosure) continue;
    const disclosure = element('details');
    disclosure.append(element('summary', escapeDisplayText(row.label)));
    disclosure.append(fields(row.value, [], false));
    details.append(disclosure);
  }
  if (readout.statement) details.append(element('p', escapeDisplayText(readout.statement), 'info-callout'));
  return details;
}

function dock(scanAnother?: HTMLButtonElement) {
  const actions = element('div', undefined, 'dock');
  if (scanAnother) actions.append(scanAnother);
  return actions;
}

export function renderScannedCode(container: HTMLElement, scanned: string, scanAnother?: HTMLButtonElement): (() => void) | undefined {
  container.replaceChildren();
  let result: ReturnType<typeof verifyScannedText>;
  try {
    result = verifyScannedText(scanned);
  } catch (error) {
    renderErrorView(container, error);
    container.append(dock(scanAnother));
    return;
  }
  const title = element('h2', escapeDisplayText(result.readout.title));
  const tabs = element('div', undefined, 'tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Result view');
  const summary = element('div', undefined, 'tab-panel');
  summary.append(renderHashCard(formatAirGapHash(result.hash), result.readout.hashLabel), renderSignedDetails(result.readout));
  const raw = element('div', undefined, 'tab-panel');
  raw.append(element('p', COPY.rawSubtitle, 'hint'), element('pre', escapeDisplayText(JSON.stringify(result.payload, null, 2))));
  const views = [
    { tab: element('button', COPY.structured), panel: summary, title: result.readout.title },
    { tab: element('button', COPY.rawData), panel: raw, title: COPY.rawData },
  ];
  function select(index: number, moveFocus = false) {
    for (const [viewIndex, view] of views.entries()) {
      const selected = viewIndex === index;
      view.tab.setAttribute('aria-selected', String(selected));
      view.tab.tabIndex = selected ? 0 : -1;
      view.panel.hidden = !selected;
    }
    title.textContent = escapeDisplayText(views[index].title);
    if (moveFocus) views[index].tab.focus();
  }
  for (const [index, view] of views.entries()) {
    view.tab.type = 'button';
    view.tab.id = `result-tab-${index}`;
    view.tab.setAttribute('role', 'tab');
    view.panel.id = `result-panel-${index}`;
    view.panel.setAttribute('role', 'tabpanel');
    view.panel.setAttribute('aria-labelledby', view.tab.id);
    view.tab.setAttribute('aria-controls', view.panel.id);
    view.tab.addEventListener('click', () => select(index));
    view.tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      select((index + 1) % views.length, true);
    });
    tabs.append(view.tab);
  }
  select(0);
  container.append(title, tabs, summary, raw, dock(scanAnother));
  focus(title);
  return undefined;
}
