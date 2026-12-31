import { expect, test } from 'vitest';
import { embedded, paragraph, plainText, richText, run } from '../../core/text/text.ts';
import type { VisioField } from '../model.ts';
import { cellsOf, drawingOf, shapeOf, viewIn } from '../testing.ts';
import { resolvedText } from './text.ts';

const shape = shapeOf('1', {}, { sections: { Character: { rows: {
  0: { cells: cellsOf({ Case: 2 }) }, 1: { cells: cellsOf({ Case: 0 }) }, 2: { cells: cellsOf({ Case: 2, Style: 1 }) },
} } } });
const view = viewIn(drawingOf([shape]), '1');

test('initial capitals follow the word boundaries used by Visio', () => {
  const show = (text: string) => plainText(resolvedText(view, richText(text)));
  expect(show('a!b a?b a|b a}b a(b a.b a/b a-b')).toBe('A!B A?B A|B A}B A(b A.b A/b A-B');
  expect(show('a！b a？b a｜b a｝b a－b a（b')).toBe('A！B A？B A｜B A｝B A－B A（b');
  expect(show('a\u200bb a\u00adb a\u200cb a\u1680b a\ufeffb')).toBe('A\u200bB A\u00adB A\u200cb A\u1680b A\ufeffb');
  expect(show("ßa ﬁx ǆa don't 'tis")).toBe("ßa ﬁx Ǆa Don't 'tis");
});

test('a field or paragraph starts a new word, and formatting splits keep the current word', () => {
  const field: VisioField = { type: 'field', field: '0', text: 'one' };
  const source = richText([
    paragraph([run('exa'), run('mple!', { style: '2' }), run('ok'), embedded(field), run('next')]),
    paragraph([run('two words'), run('low', { style: '1' }), run('er case')]),
  ]);
  expect(plainText(resolvedText(view, source))).toBe('Example!OkoneNext\nTwo Wordslower Case');
});
