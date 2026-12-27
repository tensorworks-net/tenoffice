// Keys for controls: `Mod+Shift+L`, where Mod is Ctrl, and Command on a Mac.
import { isMac } from '../../core/text/edit/input/keys.ts';
import { entryOf } from '../../core/entries.ts';
import type { Control, Controls } from './control.ts';

const SIGNS: Readonly<Record<string, string>> = { Mod: '⌘', Shift: '⇧', Alt: '⌥', Enter: '↩', Up: '↑', Down: '↓', Left: '←', Right: '→' };

// As a person reads them.
export function keysText(keys: string, mac = isMac()): string {
  const parts = keys.split('+').map((part) => part || '+'); // `Mod++`
  if (keys.endsWith('++')) parts.splice(-2, 2, '+');
  return mac ? parts.map((part) => entryOf(SIGNS, part) ?? part).join('') : parts.map((part) => (part === 'Mod' ? 'Ctrl' : part)).join('+');
}

const NAMED: Readonly<Record<string, string>> = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', ' ': 'Space' };

export type Pressed = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

// The same for keys that were pressed. Letters and digits go by where they are on the keyboard if Alt or Shift makes something else of
// them, so that Ctrl+Shift+8 is not Ctrl+Shift+*.
export function keysOf({ key, code, ctrlKey, metaKey, shiftKey, altKey }: Pressed, mac = isMac()): string {
  const plain = /^[a-z]$/i.test(key) ? key.toUpperCase() : (shiftKey || altKey) && /^(Key|Digit)./.test(code) ? code.replace(/^(Key|Digit)/, '') : entryOf(NAMED, key) ?? key;
  return `${(mac ? metaKey : ctrlKey) ? 'Mod+' : ''}${mac && ctrlKey ? 'Ctrl+' : ''}${altKey ? 'Alt+' : ''}${shiftKey ? 'Shift+' : ''}${plain}`;
}

const ORDER = ['Mod', 'Ctrl', 'Alt', 'Shift'];
const inOrder = (keys: string): string => {
  const last = keys.endsWith('++') ? '+' : keys.slice(keys.lastIndexOf('+') + 1), held = keys.slice(0, -last.length).split('+').filter(Boolean);
  return [...ORDER.filter((key) => held.includes(key)), last].join('+');
};

export function controlFor<A>(controls: Controls<A>, event: Pressed, mac = isMac()): Control<A> | undefined {
  const pressed = keysOf(event, mac);
  for (const control of controls.values()) if (control.keys && !control.typed && inOrder(control.keys) === pressed) return control;
  return undefined;
}
