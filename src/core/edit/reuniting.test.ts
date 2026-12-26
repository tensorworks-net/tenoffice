import { expect, test } from 'vitest';
import type { DeltaItem } from '../text/delta.ts';
import { paragraph, plainText, richText } from '../text/text.ts';
import { Editor } from './editor.ts';

const START = { body: richText([paragraph('one'), paragraph('two', { align: 'center' }), paragraph('three')]) };
const edit = (at: number, ...items: DeltaItem[]) => ({ path: ['body'], delta: at ? [{ retain: at }, ...items] : items });

// Ann has worked by herself, and comes back to the others.
function apart(hers: (ann: Editor<typeof START>) => void, theirs: (bob: Editor<typeof START>) => void) {
  const ann = new Editor(START, { client: 1 }), bob = new Editor(START, { client: 2 }), known = ann.version;
  hers(ann);
  theirs(bob);
  ann.merge(bob.changes(ann.version));
  const merged = plainText(ann.document.body);
  ann.reunite(known);
  bob.merge(ann.changes(bob.version));
  expect(bob.document).toEqual(ann.document);
  return { ann, merged, text: plainText(ann.document.body) };
}
const deletes = (one: Editor<typeof START>): void => one.apply(edit(4, { delete: 4 }));
const writes = (one: Editor<typeof START>): void => one.apply(edit(7, { insert: ' and' }));

test('what somebody has written into a paragraph that somebody else has deleted is a paragraph', () => {
  for (const { ann, merged, text } of [apart(deletes, writes), apart(writes, deletes)]) {
    expect([merged, text]).toEqual(['one\n andthree', 'one\n and\nthree']);
    expect(ann.document.body.blocks[1]).toMatchObject({ props: { align: 'center' } });
    ann.undo();
    expect(plainText(ann.document.body)).toBe(merged);
  }
});

test('but nothing happens to what somebody has joined on purpose, or knew of', () => {
  expect(apart((ann) => ann.apply(edit(5, { delete: 5 })), writes).text).toBe('one\nt andree');
  expect(apart((ann) => { writes(ann); ann.apply(edit(4, { delete: 3 }, { retain: 4 }, { delete: 1 })); }, () => {}).text).toBe('one\n andthree');
  expect(apart(deletes, (bob) => bob.apply(edit(0, { insert: 'zero ' }))).text).toBe('zero one\nthree');
});
