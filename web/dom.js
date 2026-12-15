import { clean } from '../src/format.js';

export const $ = selector => document.querySelector(selector);

export function el(tag, className, value) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (value !== undefined) item.textContent = clean(value);
  return item;
}

export function symbol(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#' + name + '-icon');
  svg.append(use);
  return svg;
}

export function iconButton(name, title, click) {
  const button = el('button', 'square');
  button.setAttribute('aria-label', title);
  button.title = title;
  button.append(symbol(name));
  button.onclick = click;
  return button;
}

export function press(button, on) {
  button.setAttribute('aria-pressed', String(on));
}

let toastTimer;
export function notify(message) {
  const toast = $('#toast');
  ($('#sheet[open]') || document.body).append(toast);
  toast.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.textContent = ''; }, 2400);
}

export function download(data, name, type) {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export async function copyOrSave(data, filename, type) {
  try {
    await navigator.clipboard.writeText(data);
    notify('Copied to clipboard');
  } catch {
    download(data, filename, type);
    notify('Clipboard unavailable. Saved ' + filename + ' instead.');
  }
}
