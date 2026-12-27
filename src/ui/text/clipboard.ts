// Cutting, copying and pasting from a menu. By the browser's own commands where it has them, for these ask nobody. Pasting is only
// for keys in some, and that is said.
import { h } from '../kit/dom.ts';

export interface ClipboardUi {
  focus(): void;
  readonly kit: { say(text: string): void };
  readonly input: { readonly field: HTMLElement | undefined }; // that has the keyboard
}

// Text that is nowhere to be selected, in the same way: it is for a moment.
export function copyText(text: string): boolean {
  const before = document.activeElement, field = h('textarea', { readonly: true, 'aria-hidden': 'true', style: { position: 'fixed', top: '0', opacity: '0' } });
  field.value = text;
  field.addEventListener('copy', (event) => { event.stopPropagation(); }); // whose text it is not
  document.body.append(field);
  field.focus({ preventScroll: true });
  field.select();
  const isDone = document.execCommand('copy');
  field.remove();
  if (before instanceof HTMLElement) before.focus({ preventScroll: true });
  return isDone;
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
