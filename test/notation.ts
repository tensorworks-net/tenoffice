// Texts and selections as one can read them, for tests of editing:
//
//   ab|cd     a caret                      #     an object between paragraphs, such as a table
//   a[bc]d    a selection, ]a[ backwards   @     an object in the line, such as a picture
//   \n        a paragraph's end            < >   a comment's start and end      ( )  a field's
//   *ab*      bold                         { }   a bookmark's                   « »  a content control's, between paragraphs
//
// A text without \n at its end has an open last paragraph.
import { select, caret, type TextSelection } from '../src/core/text/edit/selection.ts';
import { applyDelta, type DeltaItem } from '../src/core/text/delta.ts';
import { isParagraph, type Embed, type RichText } from '../src/core/text/text.ts';

const EMBEDS: Readonly<Record<string, Embed>> = {
  '#': { type: 'table', block: true }, '@': { type: 'drawing' },
  '<': { type: 'commentStart', id: 'c' } as Embed, '>': { type: 'commentEnd', id: 'c' } as Embed,
  '{': { type: 'bookmarkStart', id: 'b' } as Embed, '}': { type: 'bookmarkEnd', id: 'b' } as Embed,
  '(': { type: 'fieldStart' }, ')': { type: 'fieldEnd' },
  '«': { type: 'controlStart', block: true }, '»': { type: 'controlEnd', block: true },
};
const signs = new Map(Object.entries(EMBEDS).map(([sign, { type, block }]) => [type + (block ?? ''), sign]));

export function parse(notation: string): { text: RichText; selection: TextSelection } {
  const delta: DeltaItem[] = [];
  let offset = 0, anchor = 0, focus = 0, bold = false;
  for (const char of notation) {
    if (char === '|') anchor = focus = offset;
    else if (char === '[') anchor = offset;
    else if (char === ']') focus = offset;
    else if (char === '*') bold = !bold;
    else {
      const embed = EMBEDS[char];
      delta.push({ insert: embed ?? char, ...(bold && !embed && { props: { bold } }) });
      offset += char.length;
    }
  }
  return { text: applyDelta({ blocks: [] }, delta), selection: select([], anchor, focus) };
}

export function show(text: RichText, selection?: TextSelection): string {
  let out = '', offset = 0, bold = false;
  const ends = (): void => {
    if (!selection) return;
    const { anchor, focus } = selection;
    if (anchor.offset === focus.offset) out += offset === anchor.offset ? '|' : '';
    else out += offset === anchor.offset ? '[' : offset === focus.offset ? ']' : '';
  };
  const add = (sign: string, isBold: boolean, length = 1): void => {
    if (bold && !isBold) out += '*';
    ends();
    if (!bold && isBold) out += '*';
    bold = isBold;
    out += sign;
    offset += length;
  };
  for (const block of text.blocks) {
    if (!isParagraph(block)) add(signs.get(block.type + true) ?? '?', false);
    else {
      for (const { text: letters, embed, props } of block.content) {
        if (embed) add(signs.get(embed.type + (embed.block ?? '')) ?? '?', false);
        else for (const char of letters!) add(char, props.bold === true, char.length);
      }
      if (!block.open) add('\n', false);
    }
  }
  if (bold) out += '*';
  ends();
  return out;
}

export { caret };
