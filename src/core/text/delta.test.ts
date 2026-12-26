import { describe, expect, test } from 'vitest';
import { dice, pick } from '../../../test/dice.ts';
import { applyDelta, mapOffset, offsetsAfter, patch, sliceText, toDelta, type Delta } from './delta.ts';
import type { CharacterProps } from './properties.ts';
import { blockStarts, embedAt, embedded, embeds, locate, paragraph, plainText, changeEmbeds, richText, run, textLength, type Embed, type RichText } from './text.ts';

const table = { type: 'table', block: true } as const;
const image: Embed = { type: 'image' };
const mixed: RichText = richText([
  paragraph([run('ab'), run('cd', { bold: true })], { align: 'center' }, { italic: true }),
  table,
  paragraph([run('x'), embedded(image, { bold: true }), run('y')]),
]);

describe('positions', () => {
  test('count characters, objects and paragraph marks', () => {
    expect(textLength(mixed)).toBe(5 + 1 + 4);
    expect([...blockStarts(mixed)]).toEqual([0, 5, 6, 10]);
    expect(locate(mixed, 4)).toEqual({ index: 0, offset: 4 });
    expect(locate(mixed, 5)).toEqual({ index: 1, offset: 0 });
    expect(locate(mixed, 9)).toEqual({ index: 2, offset: 3 });
  });

  test('objects are found and replaced by offset', () => {
    expect(embedAt(mixed, 5)).toBe(table);
    expect(embedAt(mixed, 7)).toBe(image);
    expect(embedAt(mixed, 6)).toBeUndefined();
    expect(embedAt(richText([paragraph([run(''), embedded(image)])]), 0)).toBe(image);
    expect([...embeds(mixed)].map((found) => found.offset)).toEqual([5, 7]);
    const other = { type: 'image', width: 3 };
    const replaced = changeEmbeds(mixed, [[7, () => other]]);
    expect(embedAt(replaced, 7)).toBe(other);
    expect(replaced.blocks[0]).toBe(mixed.blocks[0]);
    expect(changeEmbeds(mixed, [[5, (table) => ({ ...table, rows: 1 })], [7, () => other], [5, (table) => ({ ...table, columns: 2 })]]).blocks[1]).toEqual({ ...table, rows: 1, columns: 2 });
    expect(changeEmbeds(mixed, [[5, (table) => table], [7, (image) => image]])).toBe(mixed);
    expect(() => changeEmbeds(mixed, [[6, () => other]])).toThrow(RangeError);
  });

  test('plain text', () => {
    expect(plainText(mixed, (embed) => `[${embed.type}]`)).toBe('abcd\n[table]x[image]y');
  });
});

describe('edits', () => {
  const edit = (text: string, delta: Delta) => plainText(applyDelta(richText(text), delta));

  test('insert, delete and replace', () => {
    expect(edit('hello', [{ retain: 5 }, { insert: '!' }])).toBe('hello!');
    expect(edit('hello', [{ retain: 1 }, { delete: 3 }, { insert: 'ipp' }])).toBe('hippo');
  });

  test('a mark splits a paragraph, and the first part gets the properties given with it', () => {
    const text = applyDelta(richText([paragraph('abcd', { align: 'end' })]), [{ retain: 2 }, { insert: '\n', paragraph: { align: 'start' } }]);
    expect(text.blocks).toEqual([paragraph('ab', { align: 'start' }), paragraph('cd', { align: 'end' })]);
  });

  test('deleting a mark joins paragraphs, and the properties of the last remain', () => {
    const text = richText([paragraph('ab', { align: 'start' }), paragraph('cd', { align: 'end' })]);
    expect(applyDelta(text, [{ retain: 2 }, { delete: 1 }]).blocks).toEqual([paragraph('abcd', { align: 'end' })]);
  });

  test('formatting splits runs and joins those that become equal', () => {
    const bold = applyDelta(richText('abcd'), [{ retain: 1 }, { retain: 2, props: { bold: true } }]);
    expect(bold.blocks).toEqual([paragraph([run('a'), run('bc', { bold: true }), run('d')])]);
    expect(applyDelta(bold, [{ retain: 4, props: { bold: null } }])).toEqual(richText('abcd'));
  });

  test('paragraph properties go to the marks passed over, character properties to marks and text', () => {
    const text = applyDelta(richText('ab\ncd'), [{ retain: 3, props: { bold: true }, paragraph: { align: 'center' } }]);
    expect(text.blocks).toEqual([paragraph([run('ab', { bold: true })], { align: 'center' }, { bold: true }), paragraph('cd')]);
  });

  test('blocks that are not touched stay the same objects', () => {
    const text = richText('one\ntwo\nthree\nfour');
    const after = applyDelta(text, [{ retain: 4 }, { insert: 'X' }]);
    expect(after.blocks.map((block, i) => block === text.blocks[i])).toEqual([true, false, true, true]);
    expect(applyDelta(text, [{ retain: 8 }]).blocks.every((block, i) => block === text.blocks[i])).toBe(true);
  });

  test('text left before a table without its mark is an open paragraph, and closes again', () => {
    const text = applyDelta(mixed, [{ retain: 4 }, { delete: 1 }]);
    expect(text.blocks[0]).toMatchObject({ open: true });
    expect(textLength(text)).toBe(9);
    expect(applyDelta(text, [{ retain: 4 }, { insert: '\n', props: { italic: true }, paragraph: { align: 'center' } }])).toEqual(mixed);
  });

  test('an edit past the end is an error', () => {
    expect(() => edit('ab', [{ retain: 4 }])).toThrow(RangeError);
    expect(() => edit('ab', [{ retain: 2 }, { delete: 2 }])).toThrow(RangeError);
  });

  test('a text is the edit that writes it, and a slice is a part of it', () => {
    expect(applyDelta({ blocks: [] }, toDelta(mixed))).toEqual(mixed);
    const whole = sliceText(mixed, 0, textLength(mixed));
    expect(whole).toEqual(mixed);
    const part = sliceText(mixed, 3, 8);
    expect(textLength(part)).toBe(5);
    expect(applyDelta(applyDelta(mixed, [{ retain: 3 }, { delete: 5 }]), [{ retain: 3 }, ...toDelta(part)])).toEqual(mixed);
  });

  test('a paragraph of many pieces can be cut anywhere', () => {
    const text = richText([paragraph(Array.from({ length: 200 }, (_, i) => run('abc'.slice(i % 3), { size: i }))), paragraph('end')]), length = textLength(text);
    for (let from = 0; from < length; from += 7) for (const to of [from + 1, from + 40, length - 4, length].filter((to) => to > from && to <= length)) {
      expect(sliceText(text, from, to)).toEqual(applyDelta(text, [...(from ? [{ delete: from }] : []), { retain: to - from }, ...(to < length ? [{ delete: length - to }] : [])]));
    }
  });
});

test('patch leaves properties alone when nothing changes', () => {
  const props: CharacterProps = { bold: true, size: 12 };
  expect(patch(props, { bold: true })).toBe(props);
  expect(patch(props, { bold: null, italic: true })).toEqual({ size: 12, italic: true });
});

describe('offsets through an edit', () => {
  const delta: Delta = [{ retain: 2 }, { insert: 'xyz' }, { retain: 1 }, { delete: 2 }];
  test('before, at, inside and after', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((offset) => mapOffset(delta, offset))).toEqual([0, 1, 5, 6, 6, 6, 7]);
    expect(mapOffset(delta, 2, -1)).toBe(2);
  });
  test('strictly, what is deleted has no place', () => {
    expect([2, 3, 4, 5].map((offset) => mapOffset(delta, offset, 1, true))).toEqual([5, undefined, undefined, 6]);
  });
  test('many offsets at once', () => {
    const roll = dice(3);
    for (let round = 0; round < 200; round++) {
      const delta: Delta = Array.from({ length: roll(8) }, () => pick(roll, [{ insert: 'ab' }, { delete: 1 + roll(3) }, { retain: 1 + roll(3) }])), after = offsetsAfter(delta);
      for (let offset = 0; offset < 20; offset++) for (const side of [-1, 1] as const) expect(after(offset, side)).toBe(mapOffset(delta, offset, side));
    }
  });
});
