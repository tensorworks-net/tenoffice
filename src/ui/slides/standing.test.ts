import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import type { Shape } from '../../core/drawing/model.ts';
import { select } from '../../core/text/edit/selection.ts';
import { formatParagraphs, formatText, formattingOf } from '../../slides/edit/text.ts';
import { createPresentation, plainText } from '../../slides/index.ts';
import { standingLooks } from './standing.ts';

const deck = createPresentation({ slides: [{ title: 'One', content: 'Text' }] }), [master] = deck.masterOrder as [string];
const at = deck.masters[master]!.shapes.findIndex(({ placeholder }) => placeholder?.type === 'title'), path = ['masters', master, 'shapes', at, 'text'], title = deck.masters[master]!.shapes[at] as Shape, length = plainText(title.text!).length;

test('what is said of a whole paragraph on a master is said to the slides', () => {
  const after = applyAll(deck, standingLooks(deck, formatText(deck, select(path, 0, length), { bold: true, size: 50 })).ops), now = after.masters[master]!.shapes[at] as Shape;
  expect(now.listStyle?.levels[0]?.character).toEqual({ ...title.listStyle?.levels[0]?.character, bold: true, size: 50 });
  expect(JSON.stringify(now.text)).toBe(JSON.stringify(title.text));
  const { character } = formattingOf(after, select(['slides', 0, 'shapes', 0, 'text'], 0, 3));
  expect([character.props.bold, character.props.size]).toEqual([true, 50]);
});

test('so is how the paragraph stands', () => {
  const after = applyAll(deck, standingLooks(deck, formatParagraphs(deck, select(path, 2), { align: 'end' })).ops);
  expect(formattingOf(after, select(['slides', 0, 'shapes', 0, 'text'], 0, 3)).paragraph.props.align).toBe('end');
});

test('a part of it stays what it is, and so does all on slides', () => {
  const part = formatText(deck, select(path, 0, 5), { bold: true }), slide = formatText(deck, select(['slides', 0, 'shapes', 0, 'text'], 0, 3), { bold: true });
  expect(standingLooks(deck, part)).toBe(part);
  expect(standingLooks(deck, slide)).toBe(slide);
});
