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

test('PDF notes keep nested and early replies, orphans and loops, and follow shapes inside groups', () => {
  const made = createPresentation(), note = (id: string, parent?: string) => ({ id, text: richText(id), author: 'a', ...(parent && { parent }) });
  const comments = [
    note('answer', 'question'), note('again', 'answer'), { ...note('question'), shape: 'inside' },
    note('orphan', 'missing'), note('start', 'end'), note('end', 'start'),
  ];
  const group = {
    type: 'group', id: 'group', frame: { x: 120, y: 80, width: 100, height: 100 }, inner: { x: 0, y: 0, width: 50, height: 50 },
    children: [{ type: 'shape', id: 'inside', frame: { x: 20, y: 10, width: 5, height: 5 } }],
  } as const;
  const slide = { ...made.slides[0]!, comments, shapes: [group] }, document = { ...made, commentAuthors: { a: { name: 'A' } }, slides: [slide] };
  const page = { width: 600, height: 450, scene: [] }, live = livePage({ notes: true });
  expect(live(document, slide, page).notes).toMatchObject([
    { text: 'question\n\nA: answer\n\nA: again', x: 160, y: 100 }, { text: 'orphan' }, { text: 'start\n\nA: end' },
  ]);
  expect(live(document, slide, { ...page, width: 12, height: 12 }).notes?.[0]).toMatchObject({ x: 0, y: 0 });
  expect(livePage({ notes: false })(document, slide, page)).toBe(page);
});
