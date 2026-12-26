import { expect, it } from 'vitest';
import { readForm, writeForm } from './forms.ts';

const bytes = (...parts: (string | number)[]): Uint8Array => Uint8Array.from(parts.flatMap((part) => (typeof part === 'number' ? [part] : [part.length, ...Buffer.from(part, 'latin1'), 0])));

it('reads the settings of a form field as they are written', () => {
  const form = { type: 'dropdown', name: 'Choice', enabled: true, default: 1, selected: 0, entries: ['a', 'b'] } as const;
  expect(readForm(writeForm(form))).toEqual(form);
});
it('reads those that a file has kept from Word 95', () => {
  expect(readForm(bytes(0, 2, 13, 0, 0, 0, 0, 0, 'number', '...', '', '', '', '', ''))).toEqual({ type: 'text', name: 'number', enabled: false, default: '...', maxLength: 13 });
  expect(readForm(bytes(0x65, 0, 0, 0, 20, 0, 0, 0, 'Caf\xe9', 1, 0, '', '', '', '', '')))
    .toEqual({ type: 'checkbox', name: 'Café', enabled: true, default: true });
});
it('takes nothing for a form field that is not one', () => {
  expect(readForm(bytes(0, 0, 0, 0, 0, 0, 0, 0, 7, 65, 66, 67, 68, 69, 70, 71, 72, 73))).toBeUndefined();
});
it('cuts off what is longer than it may be', () => {
  const entries = Array.from({ length: 30 }, (_, i) => String(i));
  expect(readForm(writeForm({ type: 'dropdown', name: 'n'.repeat(30), selected: 28, entries }))).toMatchObject({ name: 'n'.repeat(20), selected: 0, entries: entries.slice(0, 25) });
});
