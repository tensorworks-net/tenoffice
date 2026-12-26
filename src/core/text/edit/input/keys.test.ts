import { expect, test } from 'vitest';
import { pressOf, type KeyPress } from './keys.ts';

const key = (name: string, held = ''): KeyPress => ({ key: name, code: /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : name, shiftKey: held.includes('shift'), ctrlKey: held.includes('ctrl'), altKey: held.includes('alt'), metaKey: held.includes('meta') });

test('arrows go by letters, and further with Ctrl', () => {
  expect(pressOf(key('ArrowLeft'), false)).toEqual({ does: 'move', to: 'left', extend: false });
  expect(pressOf(key('ArrowDown', 'ctrl shift'), false)).toEqual({ does: 'move', to: 'down', reach: 'far', extend: true });
  expect(pressOf(key('Home', 'ctrl'), false)).toEqual({ does: 'move', to: 'home', reach: 'far', extend: false });
});

test('on a Mac Option goes by words, Command to the end, and Control is not for texts', () => {
  expect(pressOf(key('ArrowRight', 'alt'), true)).toEqual({ does: 'move', to: 'right', reach: 'far', extend: false });
  expect(pressOf(key('ArrowRight', 'meta shift'), true)).toEqual({ does: 'move', to: 'right', reach: 'end', extend: true });
  expect(pressOf(key('ArrowRight', 'ctrl'), true)).toBeUndefined();
  expect(pressOf(key('z', 'meta'), true)).toEqual({ does: 'undo' });
  expect(pressOf(key('z', 'ctrl'), true)).toBeUndefined();
});

test('Alt with an arrow is the browser\'s', () => { expect(pressOf(key('ArrowLeft', 'alt'), false)).toBeUndefined(); });

test('commands by their letters, whatever the keyboard writes', () => {
  expect(pressOf(key('b', 'ctrl'), false)).toEqual({ does: 'toggle', what: 'bold' });
  expect(pressOf(key('Z', 'ctrl shift'), false)).toEqual({ does: 'redo' });
  expect(pressOf(key('Z', 'ctrl'), false)).toEqual({ does: 'undo' }); // with Caps Lock
  expect(pressOf({ ...key('z', 'ctrl'), key: 'я' }, false)).toEqual({ does: 'undo' });
  expect(pressOf(key('B', 'ctrl shift'), false)).toBeUndefined();
});

test('letters are typing, also those with AltGr', () => {
  expect(pressOf(key('a'), false)).toBeUndefined();
  expect(pressOf(key('a', 'ctrl alt'), false)).toBeUndefined();
});

test('Tab and Escape', () => {
  expect(pressOf(key('Tab', 'shift'), false)).toEqual({ does: 'tab', back: true });
  expect(pressOf(key('Tab', 'ctrl'), false)).toBeUndefined();
  expect(pressOf(key('Escape'), false)).toEqual({ does: 'escape' });
});

test('Enter by itself is for the field, with Ctrl or Alt it is a command', () => {
  expect(pressOf(key('Enter'), false)).toBeUndefined();
  expect(pressOf(key('Enter', 'ctrl'), false)).toEqual({ does: 'enter', held: 'command' });
  expect(pressOf(key('Enter', 'alt'), true)).toEqual({ does: 'enter', held: 'alt' });
  expect(pressOf(key('Backspace'), false)).toEqual({ does: 'delete', back: true });
});

test('Ctrl+Alt+5 goes to the drawings, unless it types something', () => {
  expect(pressOf(key('5', 'ctrl alt'), false)).toEqual({ does: 'drawings' });
  expect(pressOf({ ...key('∞', 'meta alt'), code: 'Digit5' }, true)).toEqual({ does: 'drawings' });
  expect(pressOf({ ...key('[', 'ctrl alt'), code: 'Digit5' }, false)).toBeUndefined();
});
