import { expect, test } from 'vitest';
import { applyDelta } from '../delta.ts';
import { paragraph, plainText, richText, type RichText } from '../text.ts';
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
