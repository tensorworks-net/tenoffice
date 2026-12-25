import { describe, expect, test } from 'vitest';
import { parse, show } from '../../../../test/notation.ts';
import { applyAll } from '../../document/op.ts';
import { Editor } from '../../edit/editor.ts';
import { paragraph, richText, run, type Paragraph, type RichText } from '../text.ts';
import { PLAIN, type TextContext } from './context.ts';
import { clearFormatting, formatParagraphs, formatText, formattingOf, toggleText } from './format.ts';
import { caret, select, type TextSelection } from './selection.ts';

const toggled = (before: string): string => {
  const { text, selection } = parse(before);
  const edit = toggleText(text, selection, PLAIN, { bold: true });
  return show(applyAll(text, edit.ops), edit.selection);
};

describe('switching bold', () => {
  test.each([
    ['a[bc]d\n', 'a[*bc*]d\n'],
    ['a[*b*c]d\n', 'a[*bc*]d\n'],
    ['a*[b]c*d\n', 'a[b]*c*d\n'],
    ['one t|wo\n', 'one *t|wo*\n'],
    ['[a\n#b]\n', '[*a*\n#*b*]\n'],
  ])('%j becomes %j', (before, after) => expect(toggled(before)).toBe(after));

  test('at a caret that is not in a word, for what is typed next', () => {
    const { text, selection } = parse('ab|\n');
    const on = toggleText(text, selection, PLAIN, { bold: true });
    expect(on).toEqual({ ops: [], selection: { ...selection, pending: { bold: true } } });
    expect(toggleText(text, on.selection, PLAIN, { bold: true }).selection.pending).toEqual({ bold: null });
  });
  test('in an empty paragraph, on its mark', () => {
    const document = richText('');
    expect(applyAll(document, toggleText(document, caret([], 0), PLAIN, { bold: true }).ops)).toEqual(richText([paragraph('', {}, { bold: true })]));
  });

  // A style that makes all text bold.
  const styled: TextContext<unknown> = { ...PLAIN, character: (_document, _path, _paragraph, props) => ({ bold: true, ...props }) };
  test('off where the style has it on, and back to the style', () => {
    const document = richText('ab');
    const off = applyAll(document, toggleText(document, select([], 0, 2), styled, { bold: true }).ops);
    expect(off).toEqual(richText([paragraph([run('ab', { bold: false })])]));
    expect(applyAll(off, toggleText(off, select([], 0, 2), styled, { bold: true }).ops)).toEqual(document);
  });
});

describe('what is in force', () => {
  const document = richText([paragraph([run('a', { bold: true, size: 9 }), run('b', { size: 9 })], { align: 'end' }), paragraph('c', { align: 'center' })]);
  const of = (selection: TextSelection) => formattingOf(document, selection, PLAIN);

  test('what is the same, and what is mixed', () => {
    expect(of(select([], 0, 2)).character).toEqual({ props: { size: 9 }, mixed: ['bold'] });
    expect(of(select([], 0, 4)).character).toEqual({ props: {}, mixed: ['bold', 'size'] });
    expect(of(select([], 0, 4)).paragraph).toEqual({ props: {}, mixed: ['align'] });
    expect(of(select([], 0, 3)).paragraph).toEqual({ props: { align: 'end' }, mixed: [] });
  });
  test('at a caret, what would be typed', () => {
    expect(of(caret([], 1)).character).toEqual({ props: { bold: true, size: 9 }, mixed: [] });
    expect(of({ ...caret([], 1), pending: { bold: null, italic: true } }).character.props).toEqual({ size: 9, italic: true });
  });
});

describe('edits that merge', () => {
  const both = (start: RichText, one: (text: RichText) => ReturnType<typeof formatText>, other: (text: RichText) => ReturnType<typeof formatText>): RichText => {
    const ann = new Editor(start, { client: 1 }), bob = new Editor(start, { client: 2 });
    ann.apply(one(ann.document).ops);
    bob.apply(other(bob.document).ops);
    ann.merge(bob.changes());
    bob.merge(ann.changes());
    expect(ann.document).toEqual(bob.document);
    return ann.document;
  };
  test('a paragraph that is divided while it is centered is centered in both parts', () => {
    const merged = both(richText('abcd'), (text) => formatParagraphs(text, caret([], 0), PLAIN, { align: 'center' }), () => ({ ops: [{ path: [], delta: [{ retain: 2 }, { insert: '\n' }] }], selection: caret([], 0) }));
    expect(merged).toEqual(richText([paragraph('ab', { align: 'center' }), paragraph('cd', { align: 'center' })]));
  });
  test('what is typed into a selection that is made bold is bold', () => {
    const merged = both(richText([paragraph([run('ab', { bold: true }), run('cd')])]), (text) => formatText(text, select([], 0, 4), PLAIN, { bold: true }), () => ({ ops: [{ path: [], delta: [{ retain: 1 }, { insert: 'x' }] }], selection: caret([], 0) }));
    expect(merged).toEqual(richText([paragraph([run('axbcd', { bold: true })])]));
  });
});

test('nothing to change is no operation', () => {
  const { text, selection } = parse('*[ab]*\n');
  expect(formatText(text, selection, PLAIN, { bold: true }).ops).toEqual([]);
  expect(formatParagraphs(text, selection, PLAIN, { align: null }).ops).toEqual([]);
});

test('paragraphs may each be changed in their own way', () => {
  const document = richText([paragraph('a', { indentStart: 10 }), paragraph('b')]);
  const { ops } = formatParagraphs(document, select([], 0, 3), PLAIN, ({ paragraph: { props } }) => ({ indentStart: (props.indentStart ?? 0) + 5 }));
  expect(applyAll(document, ops).blocks.map((block) => (block as Paragraph).props.indentStart)).toEqual([15, 5]);
});

test('clearing leaves links, sections and the text', () => {
  const link = { url: 'x' }, section = { width: 1 };
  const document = richText([paragraph([run('a', { bold: true, link }), run('b', { size: 9 })], { align: 'end', section }, { bold: true })]);
  expect(applyAll(document, clearFormatting(document, caret([], 0), PLAIN).ops)).toEqual(richText([paragraph([run('a', { link }), run('b')], { section })]));
  expect(applyAll(document, clearFormatting(document, select([], 0, 1), PLAIN, 'character').ops).blocks[0]).toMatchObject({ props: { align: 'end' }, content: [{ props: { link } }, { props: { size: 9 } }] });
});
