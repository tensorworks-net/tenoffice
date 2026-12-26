import { expect, test } from 'vitest';
import { applyDelta, type Delta } from '../delta.ts';
import { paragraph, plainText, richText, textLength, type RichText } from '../text.ts';
import { changeFor } from './apart.ts';

const lines = (...all: string[]): RichText => richText(all.map((text) => paragraph(text)));
const run = (copy: RichText, from: RichText, to: RichText): RichText => { const delta = changeFor(copy, { from, to }); return delta ? applyDelta(copy, delta) : copy; };
const words = (copy: string, from: string, to: string): string => plainText(run(richText(copy), richText(from), richText(to)));

test('letters that came or went in one copy do so in the other', () => {
  expect([words('One two', 'One two', 'One and two'), words('One two', 'One two', 'One'), words('One two', 'One two', 'Two')]).toEqual(['One and two', 'One', 'Two']);
  expect(changeFor(richText('One'), { from: richText('One'), to: richText('One') })).toBeUndefined();
});

test('what was changed in the other copy meanwhile stays', () => {
  expect([words('ATwo', 'Two', 'TwoB'), words('TwoA', 'Two', 'BTwo'), words('ATwo', 'Two', 'BTwo')]).toEqual(['ATwoB', 'BTwoA', 'ABTwo']);
});

test('the same change in both is made once', () => {
  expect([words('new', 'old', 'new'), words('a new day', 'an old day', 'a new day'), words('', 'old', '')]).toEqual(['new', 'a new day', '']);
});

test('a paragraph can be put in and taken out, but for the last mark', () => {
  expect(plainText(run(lines('One', 'Two'), lines('One', 'Two'), lines('One', 'More', 'Two')))).toBe('One\nMore\nTwo');
  expect(run(lines('One', 'Two'), lines('One', 'Two'), lines('One')).blocks).toHaveLength(1);
});

test('only what was formatted is, and what is new looks like the letters beside it there', () => {
  const small = richText([paragraph([{ text: 'One two', props: { size: 9 } }])]), copy = richText([paragraph([{ text: 'One two', props: { bold: true } }])]);
  const italic = richText([paragraph([{ text: 'One', props: { size: 9 } }, { text: ' two', props: { size: 9, italic: true } }])]);
  expect(run(copy, small, italic).blocks).toMatchObject([{ content: [{ text: 'One', props: { bold: true } }, { text: ' two', props: { bold: true, italic: true } }] }]);
  const more = richText([paragraph([{ text: 'One and two', props: { size: 9 } }])]), written = run(copy, small, more).blocks[0] as unknown as { content: object[] };
  expect(written.content).toEqual([{ text: 'One and two', props: { bold: true } }]);
});

test('the look of a paragraph is taken over, that of the last one too', () => {
  const from = lines('One', 'Two'), centered: RichText = { blocks: from.blocks.map((block) => ({ ...block, props: { align: 'center' } })) as RichText['blocks'] };
  expect(run(lines('One', 'Two and more'), from, centered).blocks).toMatchObject([{ props: { align: 'center' } }, { props: { align: 'center' } }]);
});

test('the last mark keeps its look where only letters came', () => {
  const small = { size: 9 }, copy = lines('ADeploy', ''), from = richText([paragraph([{ text: 'Deploy', props: small }], {}, small)]), to = richText([paragraph([{ text: 'BDeploy', props: small }], {}, small)]);
  expect(run(copy, from, to)).toEqual(lines('ABDeploy', ''));
});

test('whatever two people did to a text, it can be put together', () => {
  let seed = 7;
  const roll = (most: number): number => (seed = (seed * 48271) % 2147483647) % most, looks = [{}, { bold: true }, { size: 9 }, { bold: true, size: 12 }];
  const changed = (text: RichText): RichText => {
    const length = textLength(text), at = roll(length), gone = Math.min(roll(4), length - 1 - at);
    return applyDelta(text, [{ retain: at }, { delete: gone }, { insert: ['a', 'xy', '\n'][roll(3)]!, props: looks[roll(4)]! }, { retain: Math.min(roll(4) + 1, length - at - gone), props: { italic: true } }].filter((item) => Object.values(item)[0] !== 0) as Delta);
  };
  for (let i = 0; i < 3000; i++) {
    const start = changed(changed(lines('One two', 'three', ''))), [mine, theirs] = [changed(changed(start)), changed(changed(start))], both = run(mine, start, theirs);
    expect(textLength(both)).toBeGreaterThan(0);
    expect(run(start, start, theirs)).toEqual(theirs);
  }
});
