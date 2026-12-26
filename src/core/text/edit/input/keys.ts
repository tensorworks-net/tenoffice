// What a key means that types nothing: where the caret is to go, or what is to be done. On a Mac other keys mean the same.
import { entryOf } from '../../../entries.ts';
import type { Input } from './kinds.ts';

export type Goal = 'left' | 'right' | 'up' | 'down' | 'home' | 'end' | 'pageUp' | 'pageDown';

export type Press =
  // `reach`: with Ctrl, or Option on a Mac, 'far', to the next word or paragraph; with Command 'end', as far as it goes.
  | { readonly does: 'move'; readonly to: Goal; readonly reach?: 'far' | 'end'; readonly extend: boolean }
  | { readonly does: 'tab' | 'delete'; readonly back: boolean } // 'delete' and Enter only for who does not leave them to the field
  | { readonly does: 'enter'; readonly held: 'command' | 'alt' }
  | { readonly does: 'escape' | 'all' | 'undo' | 'redo' | 'edit' }
  | { readonly does: 'drawings' }          // Ctrl+Alt+5, as in Office: to the first drawing there is, and from there on with Tab
  | Extract<Input, { readonly does: 'toggle' }>;

export type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>;

const GOALS: Readonly<Record<string, Goal>> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Home: 'home', End: 'end', PageUp: 'pageUp', PageDown: 'pageDown',
};
// Those of them that a browser tells as an `InputEvent` it does not tell always: Firefox knows nothing of bold, and none
// says undo to a field in which there is nothing to undo.
const LETTERS: Readonly<Record<string, Press>> = {
  a: { does: 'all' }, z: { does: 'undo' }, y: { does: 'redo' }, Z: { does: 'redo' },
  b: { does: 'toggle', what: 'bold' }, i: { does: 'toggle', what: 'italic' }, u: { does: 'toggle', what: 'underline' },
};

export const isMac = (): boolean => /^(?:Mac|iP)/.test(globalThis.navigator?.platform ?? '');

// Undefined: it is typing, or for the browser or the application to know.
export function pressOf({ key, code, shiftKey, ctrlKey, altKey, metaKey }: KeyPress, mac = isMac()): Press | undefined {
  const goal = entryOf(GOALS, key), command = mac ? metaKey && !ctrlKey : ctrlKey && !metaKey, far = mac ? altKey : command;
  if (goal) return (mac ? ctrlKey : altKey || metaKey) ? undefined : { does: 'move', to: goal, extend: shiftKey, ...(mac && command ? { reach: 'end' } : far && { reach: 'far' }) };
  if (key === 'Tab' && !ctrlKey && !altKey && !metaKey) return { does: 'tab', back: shiftKey };
  if ((key === 'Delete' || key === 'Backspace') && !command && !altKey) return { does: 'delete', back: key === 'Backspace' };
  if (key === 'Enter' && (command || altKey)) return { does: 'enter', held: command ? 'command' : 'alt' };
  if (key === 'Escape') return { does: 'escape' };
  if (key === 'F2') return { does: 'edit' };
  if (altKey && (mac ? code === 'Digit5' && metaKey : key === '5' && ctrlKey)) return { does: 'drawings' }; // where AltGr types another sign with it, it does that
  if (!command || altKey) return undefined;  // Ctrl and Alt together are AltGr, which types
  // On a keyboard for another script the key says a letter of that, and only its place which one of these it is.
  const letter = /^[a-z]$/i.test(key) ? key.toLowerCase() : /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase() ?? '';
  return entryOf(LETTERS, shiftKey ? letter.toUpperCase() : letter);
}
