// Copying and pasting by the browser's own events, which need nobody's leave and come from its menus as well as from keys.

import { entryOf } from '../../../entries.ts';

export type Clipboard = Readonly<Record<string, string>>; // the same thing in several types: 'text/plain', 'text/html'…

export interface ClipboardOptions {
  // What is selected. An event does not wait, so it is to be there at once. A promise: it is on its way to `writeClipboard`.
  readonly copy: () => Clipboard | Promise<unknown> | undefined;
  readonly cut: () => void;                // takes away what has been copied
  readonly paste: (clipboard: Clipboard, files: readonly File[]) => void;
}

export function listenToClipboard(element: HTMLElement, { copy, cut, paste }: ClipboardOptions, signal?: AbortSignal): void {
  const onCopy = (event: ClipboardEvent): void => {
    const clipboard = copy();
    if (!clipboard || !event.clipboardData) return;
    event.preventDefault();
    if (!(clipboard instanceof Promise)) for (const [type, text] of Object.entries(clipboard)) event.clipboardData.setData(type, text);
    if (event.type === 'cut') cut();
  };
  const options = signal ? { signal } : {};
  element.addEventListener('copy', onCopy, options);
  element.addEventListener('cut', onCopy, options);
  element.addEventListener('paste', (event) => {
    const data = event.clipboardData;
    if (!data) return;
    event.preventDefault();
    // All of it now, for when the event is over the browser takes it away.
    paste(Object.fromEntries(data.types.filter((type) => type !== 'Files').map((type) => [type, data.getData(type)])), [...data.files]);
  }, options);
}

// Without an event, for what was not there yet when it came. Browsers take these types so, and only from a page that is safe (https).
const LATER = ['text/plain', 'text/html'];
export const writeClipboard = (clipboard: Clipboard): Promise<void> =>
  navigator.clipboard.write([new ClipboardItem(Object.fromEntries(LATER.flatMap((type) => {
    const text = entryOf(clipboard, type);
    return text === undefined ? [] : [[type, new Blob([text], { type })]];
  })))]);
