import { expect, test } from 'vitest';
import type { Control } from './control.ts';
import { controlFor, keysOf, keysText, type Pressed } from './keys.ts';

const press = (key: string, held = '', code = ''): Pressed => ({ key, code, ctrlKey: held.includes('c'), metaKey: held.includes('m'), shiftKey: held.includes('s'), altKey: held.includes('a') });

test('keys as they are read', () => {
  expect(keysText('Mod+Shift+L', false)).toBe('Ctrl+Shift+L');
  expect(keysText('Mod+Shift+L', true)).toBe('⌘⇧L');
  expect(keysText('Mod++', false)).toBe('Ctrl++');
});

test('keys as they are pressed', () => {
  expect(keysOf(press('l', 'cs', 'KeyL'), false)).toBe('Mod+Shift+L');
  expect(keysOf(press('*', 'cs', 'Digit8'), false)).toBe('Mod+Shift+8');
  expect(keysOf(press('≤', 'ma', 'Comma'), true)).toBe('Mod+Alt+≤');
  expect(keysOf(press('ArrowUp', 'm'), true)).toBe('Mod+Up');
});

test('the control of keys, in whatever order they are written, unless typing does it already', () => {
  const run = (): void => {}, controls = new Map<string, Control<undefined>>([
    ['bold', { id: 'bold', label: 'Bold', group: 'Text', keys: 'Mod+B', typed: true, run }], ['align', { id: 'align', label: 'Left', group: 'Text', keys: 'Shift+Mod+L', run }],
  ]);
  expect(controlFor(controls, press('L', 'cs', 'KeyL'), false)?.id).toBe('align');
  expect(controlFor(controls, press('b', 'c', 'KeyB'), false)).toBeUndefined();
  expect(controlFor(controls, press('l', '', 'KeyL'), false)).toBeUndefined();
});
