export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function button(label: string, action: () => void, className?: string) {
  const node = element('button', label, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export function focus(node: HTMLElement) {
  node.tabIndex = -1;
  node.focus();
}

function icon(className: string, paths: string[], stroke = true) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add(className);
  for (const d of paths) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    if (stroke) {
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', '2');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('stroke-linecap', 'round');
    } else path.setAttribute('fill', 'currentColor');
    svg.append(path);
  }
  return svg;
}

/** Filled circle with an "i", as in the design's callout. */
export function infoIcon() {
  return icon('info-icon', ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 5.25a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5ZM11 11h2v6h-2v-6Z'], false);
}

export function warningIcon() {
  return icon('warning-icon', ['M12 3 2 21h20L12 3Z M12 9v5 M12 17v1']);
}
