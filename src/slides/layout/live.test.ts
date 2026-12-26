import { expect, test } from 'vitest';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { richText } from '../../core/text/text.ts';
import { createPresentation } from '../index.ts';
import { pages } from './index.ts';
import { livePage } from './live.ts';

test('comments are notes where they stand, or on the shape that they are about, with what was answered', () => {
  const made = createPresentation({ slides: [{ title: 'One' }, { title: 'Two' }] }), [slide, other] = made.slides, title = slide!.shapes[0]!;
  const comments = [
    { id: 'a', author: 'ann', date: '2026-01-01T00:00:00Z', x: 100, y: 5000, text: richText('Why?') },
    { id: 'b', author: 'bob', parent: 'a', text: richText('Because.') },
    { id: 'c', author: 'bob', shape: title.id, text: richText('Shorter') },
  ];
  const document = { ...made, commentAuthors: { ann: { name: 'Ann' }, bob: { name: 'Bob' } }, slides: [{ ...slide!, comments }, other!] };
  const [first, second] = [...pages(document, { fonts: fixedFonts(), live: livePage({ notes: true }) })];
  expect(first!.notes).toMatchObject([{ text: 'Why?\n\nBob: Because.', author: 'Ann', date: '2026-01-01T00:00:00Z', x: 100, y: 520 }, { text: 'Shorter', author: 'Bob' }]);
  expect([first!.notes![1]!.x > 24, second!.notes]).toEqual([true, undefined]);
  expect([...pages(document, { fonts: fixedFonts() })][0]!.notes).toBeUndefined();
});
