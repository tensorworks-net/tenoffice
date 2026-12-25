// Copying and pasting by the browser's own events, which need nobody's leave and come from its menus as well as from keys.

export type Clipboard = Readonly<Record<string, string>>; // the same thing in several types: 'text/plain', 'text/html'…

export interface ClipboardOptions {
  readonly copy: () => Clipboard | undefined; // what is selected. An event does not wait, so it is to be there at once
  readonly cut: () => void;                // takes away what has been copied
  readonly paste: (clipboard: Clipboard, files: readonly File[]) => void;
}

export function listenToClipboard(element: HTMLElement, { copy, cut, paste }: ClipboardOptions, signal?: AbortSignal): void {
  const onCopy = (event: ClipboardEvent): void => {
    const clipboard = copy();
    if (!clipboard || !event.clipboardData) return;
    event.preventDefault();
    for (const [type, text] of Object.entries(clipboard)) event.clipboardData.setData(type, text);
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
