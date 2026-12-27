// Cutting, copying and pasting from a menu. By the browser's own commands where it has them, for these ask nobody. Pasting is only
// for keys in some, and that is said.
export interface ClipboardUi {
  focus(): void;
  readonly kit: { say(text: string): void };
  readonly input: { readonly field: HTMLElement | undefined }; // that has the keyboard
}

export async function clipboard(ui: ClipboardUi, command: 'cut' | 'copy' | 'paste'): Promise<void> {
  ui.focus();
  if (document.execCommand(command)) return;
  if (command !== 'paste') { ui.kit.say(`Press Ctrl+${command === 'cut' ? 'X' : 'C'} for this`); return; }
  try {
    const items = await navigator.clipboard.read(), data = new DataTransfer();
    for (const item of items) {
      for (const type of item.types) {
        const blob = await item.getType(type);
        if (type.startsWith('image/')) data.items.add(new File([blob], `picture.${type.slice(6)}`, { type }));
        else data.setData(type, await blob.text());
      }
    }
    ui.input.field?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  } catch { ui.kit.say('Press Ctrl+V to paste'); }
}
