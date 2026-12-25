import { expect, test } from 'vitest';
import { blockStarts, embedded, paragraph, run, type Block, type RichText } from '../text.ts';
import { markersIn } from './markers.ts';

const mark = (type: string, id?: string) => embedded({ type, ...(id && { id }) } as never);
const seen = (text: RichText) => {
  const { pairs, loose } = markersIn(text);
  return [pairs.map(({ start, end, embed }) => [embed.type, start, end]), loose.map(({ offset }) => offset)];
};

test('those with an id go together by it, others are nested, and halves are loose', () => {
  const text = { blocks: [paragraph([mark('commentStart', '1'), mark('fieldStart'), run('a'), mark('commentEnd', '1')]), paragraph([mark('fieldEnd'), mark('fieldEnd')])] };
  expect(seen(text)).toEqual([[['commentStart', 0, 3], ['fieldStart', 1, 5]], [6]]);
});

test('in a long text, those that were found before an edit are found after it', () => {
  const plain = Array.from({ length: 2000 }, () => paragraph('x')), start = paragraph([mark('fieldStart')]), end = paragraph([mark('fieldEnd')]);
  let blocks: readonly Block[] = plain.map((block, i) => (i % 500 === 100 ? start : i % 500 === 200 ? end : block));
  const edits: (readonly [at: number, out: number, ...Block[]])[] = [[0, 1], [150, 0, paragraph('new')], [100, 1, paragraph('new')], [1999, 1], [0, 0, start, paragraph('new'), end], [600, 700], [1200, 0, end], [0, 5], [500, 1, start]];
  for (const [at, out, ...into] of edits) {
    blocks = blocks.toSpliced(at, out, ...into);
    const starts = blockStarts({ blocks }), { at: paired, loose } = markersIn({ blocks });
    expect([...paired.keys(), ...loose.map(({ offset }) => offset)].sort((a, b) => a - b))
      .toEqual(blocks.flatMap((block, i) => (block === start || block === end ? [starts[i]] : [])));
  }
});
