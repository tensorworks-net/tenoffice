import { expect, test } from 'vitest';
import { paragraph, run } from '../../core/text/text.ts';
import { clearFormatting, formattingOf, formatText, indentParagraphs, isOn, resizeText, toggleText } from './format.ts';
import { at, document, done, table } from './testing.ts';

test('bold is on for all scripts, and off again', () => {
  const start = document('abc');
  const on = done(start, toggleText(start, at(start, 'a[bc]'), 'bold'));
  expect(on.document.body).toEqual({ blocks: [paragraph([run('a'), run('bc', { bold: true, boldComplex: true })])] });
  expect(isOn(on.document, on.selection, 'bold')).toBe(true);
  expect(done(on.document, toggleText(on.document, on.selection, 'bold')).document.body).toEqual(start.body);
});

test('bold in a heading that is bold already is switched off, not taken away', () => {
  const start = document([paragraph('abc', { style: 'H' })], { styles: { H: { type: 'paragraph', name: 'H', character: { bold: true, boldComplex: true } } } });
  expect(done(start, toggleText(start, at(start, 'a[b]c'), 'bold')).document.body.blocks[0])
    .toEqual(paragraph([run('a'), run('b', { bold: false, boldComplex: false }), run('c')], { style: 'H' }));
});

test('formatting a rectangle of cells leaves the others', () => {
  const start = document([table([['a', 'b', 'c'], ['d', 'e', 'f']])]);
  const { document: after } = done(start, formatText(start, at(start, '[b', 'f]'), { size: 20 }));
  expect([...'abcdef'].map((letter) => formattingOf(after, at(after, `|${letter}`)).character.props.size)).toEqual([12, 20, 20, 12, 20, 20]);
});

test('what differs is reported as mixed', () => {
  const start = document([paragraph([run('a'), run('b', { size: 20 })]), paragraph('c', { align: 'center' })]);
  const { character, paragraph: paragraphs } = formattingOf(start, at(start, '[ab\nc]'));
  expect([character.mixed, paragraphs.mixed]).toEqual([['size'], ['align']]);
});

test('sizes go up and down in steps', () => {
  const start = document([paragraph([run('abc', { size: 11 })])]);
  const size = (direction: -1 | 1, from: number): unknown => {
    const it = document([paragraph([run('abc', { size: from })])]);
    return formattingOf(done(it, resizeText(it, at(it, '[abc]'), direction)).document, at(start, '[abc]')).character.props.size;
  };
  expect([size(1, 11), size(-1, 11), size(1, 72), size(-1, 92), size(-1, 80), size(-1, 7)]).toEqual([12, 10.5, 82, 82, 72, 6]);
});

test('indents go to the next stop', () => {
  const start = document([paragraph('a', { indentStart: 20 }), paragraph('b')]);
  const more = done(start, indentParagraphs(start, at(start, '[a\nb]'), 1));
  expect(more.document.body.blocks.map((block) => (block as ReturnType<typeof paragraph>).props)).toEqual([{ indentStart: 36 }, { indentStart: 36 }]);
  expect(done(more.document, indentParagraphs(more.document, more.selection, -1)).document.body.blocks.map((block) => (block as ReturnType<typeof paragraph>).props)).toEqual([{ indentStart: 0 }, { indentStart: 0 }]);
});

test('clearing goes back to Normal', () => {
  const start = document([paragraph([run('abc', { size: 20, bold: true })], { style: 'Heading1', align: 'center' })]);
  expect(done(start, clearFormatting(start, at(start, 'a|bc'))).document.body).toEqual(document('abc').body);
});
