import { describe, expect, test } from 'vitest';
import { parse, show } from '../../../../test/notation.ts';
import { applyAll } from '../../document/op.ts';
import type { CharacterProps, ParagraphProps } from '../properties.ts';
import { embedded, isParagraph, paragraph, richText, run as text, type RichText } from '../text.ts';
import { caret, select, type TextEdit, type TextSelection } from './selection.ts';
import { insertEmbed, insertFragment, propsAt, splitParagraph, typeText } from './type.ts';

const run = (notation: string, command: (document: unknown, selection: TextSelection) => TextEdit): string => {
  const { text, selection } = parse(notation);
  const edit = command(text, selection);
  return show(applyAll(text, edit.ops), edit.selection);
};
const typing = (letters: string) => (document: unknown, selection: TextSelection) => typeText(document, selection, letters);

test('text that stands before a table without a mark gets one when somebody goes on at its end', () => {
  const box = { type: 'table', block: true, rows: [] } as const, open = (text: string) => ({ ...paragraph(text), open: true }) as const, document: RichText = { blocks: [open('ab'), box, paragraph('')] };
  const after = ({ ops, selection }: TextEdit) => [...applyAll(document, ops).blocks.map((block) => (isParagraph(block) ? `${block.content.map((inline) => inline.text).join('')}${block.open ? '' : '¶'}` : block.type)), selection.focus.offset];
  expect(after(typeText(document, caret([], 2), 'c'))).toEqual(['abc¶', 'table', '¶', 3]);
  expect(after(splitParagraph(document, caret([], 2)))).toEqual(['ab¶', '¶', 'table', '¶', 3]);
  expect(after(insertFragment(document, caret([], 2), { blocks: [paragraph('x'), open('y')] }))).toEqual(['abx¶', 'y¶', 'table', '¶', 5]);
  expect(after(typeText(document, caret([], 1), 'c'))).toEqual(['acb', 'table', '¶', 2]);
});

describe('typing', () => {
  test.each([
    ['a|b\n', 'x', 'ax|b\n'],
    ['a[bc]d\n', 'x', 'ax|d\n'],
    ['a[b\nc]d\n', 'x', 'ax|d\n'],
    ['*a|*b\n', 'x', '*ax*|b\n'],
    ['*|a*b\n', 'x', '*x|a*b\n'],
    ['a[*b*]c\n', 'x', 'a*x*|c\n'],
    ['a|b\n', 'x\ny', 'ax\ny|b\n'],
    ['a|b\n', 'x\r\ny\r', 'ax\ny\n|b\n'],
    ['[#]a\n', 'x', 'x|a\n'],
    ['#|#a\n', 'x', '##x|a\n'],
    ['a\n[#]#b\n', 'x', 'ax|\n#b\n'],
    ['', 'x', 'x|\n'],
    ['#|', 'x', '#x|\n'],
    ['a|', 'x', 'ax|'],
    ['a|', '\n', 'a\n|\n'],
  ])('%j and %j is %j', (before, letters, after) => expect(run(before, typing(letters))).toBe(after));

  test('nothing over a selection deletes it', () => expect(run('a[b]c\n', typing(''))).toBe('a|c\n'));
});

describe('new text looks like', () => {
  const link: CharacterProps = { link: { url: 'x' }, style: 'Hyperlink' };
  const props = (content: Parameters<typeof paragraph>[0], offset: number, mark?: CharacterProps) => propsAt(richText([paragraph(content, {}, mark)]), offset);

  test('the letter before it, or at the start the one after it', () => {
    expect(props([text('ab', { bold: true }), text('cd')], 2)).toEqual({ bold: true });
    expect(props([text('ab', { bold: true }), text('cd')], 0)).toEqual({ bold: true });
  });
  test('the mark, in an empty paragraph', () => expect(props([], 0, { size: 20 })).toEqual({ size: 20 }));
  test('text, not the objects beside it', () => {
    expect(props([text('ab', { bold: true }), embedded({ type: 'footnote' }, { script: 'super' })], 3)).toEqual({ bold: true });
  });
  test('what is around a link, unless it is inside', () => {
    const content = [text('a', { size: 9 }), text('link', link), text('b')];
    expect(props(content, 3)).toEqual(link);
    expect(props(content, 5)).toEqual({ size: 9 });
    expect(props(content, 1)).toEqual({ size: 9 });
    expect(props([text('link', { ...link, size: 9 })], 4)).toEqual({ size: 9 });
    expect(props([text('link', link), text('b', { bold: true })], 0)).toEqual({ bold: true });
  });
  test('text that is nobody’s change', () => {
    expect(props([text('a', { bold: true, deleted: { author: 'x' } })], 1)).toEqual({ bold: true });
  });
  test('what was chosen at the caret', () => {
    const edit = typeText(richText([paragraph([text('a', { bold: true, size: 9 })])]), { ...caret([], 1), pending: { bold: null, italic: true } }, 'b');
    expect(edit.ops).toEqual([{ path: [], delta: [{ retain: 1 }, { insert: 'b', props: { size: 9, italic: true } }] }]);
    expect(edit.selection.pending).toBeUndefined();
  });
});

describe('Enter', () => {
  test.each([
    ['a|b\n', 'a\n|b\n'],
    ['ab|\n', 'ab\n|\n'],
    ['|ab\n', '\n|ab\n'],
    ['{|ab}\n', '\n{|ab}\n'],
    ['|\n', '\n|\n'],
    ['a[b\nc]d\n', 'a\n|d\n'],
    ['a\n«b|\n»c\n', 'a\n«b\n|\n»c\n'],
    ['#|', '#\n|\n'],
  ])('%j becomes %j', (before, after) => expect(run(before, (document, selection) => splitParagraph(document, selection))).toBe(after));

  const enter = (props: ParagraphProps, offset: number, next?: ParagraphProps): ParagraphProps[] => {
    const document = richText([paragraph('ab', props)]);
    return applyAll(document, splitParagraph(document, caret([], offset), next && { props: next }).ops).blocks.map((block) => (block as { props: ParagraphProps }).props);
  };
  test('both parts are like the one that was', () => expect(enter({ align: 'center' }, 1, { style: 'Next' })).toEqual([{ align: 'center' }, { align: 'center' }]));
  test('at the end begins what comes next', () => expect(enter({ style: 'Title' }, 2, { style: 'Text' })).toEqual([{ style: 'Title' }, { style: 'Text' }]));
  test('a section goes on to its end', () => {
    for (const offset of [0, 1, 2]) expect(enter({ section: { width: 1 } }, offset)).toEqual([{}, { section: { width: 1 } }]);
  });
  test('only the first is on a new page', () => {
    expect(enter({ pageBreakBefore: true }, 1)).toEqual([{ pageBreakBefore: true }, {}]);
    expect(enter({ pageBreakBefore: true }, 2)).toEqual([{ pageBreakBefore: true }, {}]);
  });
  test('formatting goes on', () => {
    const document = richText([paragraph([text('ab', { bold: true })])]), edit = splitParagraph(document, caret([], 2));
    expect(applyAll(document, edit.ops).blocks[1]).toEqual(paragraph('', {}, { bold: true }));
  });
});

describe('putting in a piece of another text', () => {
  const insert = (into: string, fragment: string): string => run(into, (document, selection) => insertFragment(document, selection, parse(fragment).text));
  test.each([
    ['a|b\n', 'xy', 'axy|b\n'],
    ['a|b\n', 'x\ny', 'ax\ny|b\n'],
    ['a|b\n', 'x\n', 'ax\n|b\n'],
    ['|b\n', 'x\n', 'x\n|b\n'],
    ['{|b}\n', 'x\n', 'x\n{|b}\n'],
    ['a|b\n', '#', 'a\n#|b\n'],
    ['a|\n', '#', 'a\n#|\n'],
    ['|b\n', '#', '#|b\n'],
    ['#|b\n', '#', '#\n#|b\n'],
    ['a[b]c\n', 'x\n#y\n', 'ax\n#y\n|c\n'],
    ['a|b\n', 'x#y', 'ax\n#y|b\n'],
    ['', 'x', 'x|\n'],
    ['', '#x\n', '#x\n|\n'],
    ['[\n]#a\n', 'x', 'x|\n#a\n'],
    ['[\n]#a\n', 'x\n', 'x\n|\n#a\n'],
  ])('%j and %j is %j', (into, fragment, after) => expect(insert(into, fragment)).toBe(after));

  const styles = (document: RichText, fragment: RichText, offset: number) =>
    applyAll(document, insertFragment(document, caret([], offset), fragment).ops).blocks.map((block) => (block as { props: ParagraphProps }).props.style);
  const fragment = richText([paragraph('x', { style: 'X' }), paragraph('y', { style: 'Y' }), { ...paragraph('z'), open: true }]);
  test('paragraphs bring their look, but the one it begins in keeps its own', () => {
    const document = richText([paragraph('ab', { style: 'A' })]);
    expect(styles(document, fragment, 1)).toEqual(['A', 'Y', 'A']);
    expect(styles(document, fragment, 0)).toEqual(['X', 'Y', 'A']);
  });
  test('an object in the line looks like the text there', () => {
    const document = richText([paragraph([text('ab', { bold: true })])]);
    expect(insertEmbed(document, select([], 1, 1), { type: 'x' }).ops).toEqual([{ path: [], delta: [{ retain: 1 }, { insert: { type: 'x' }, props: { bold: true } }] }]);
  });
});
