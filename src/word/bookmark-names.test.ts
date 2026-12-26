import { expect, test } from 'vitest';
import { read, write } from './files.ts';
import { embedded, paragraph, run } from '../core/text/text.ts';
import { createDocument } from './create.ts';
import { withShortName } from './bookmark-names.ts';
import type { BookmarkStart, FieldStart, WordEmbed } from './model.ts';
import { embedsIn } from './walk.ts';

// Word 16 cuts these to 40 characters, which makes them one: it keeps the first, and nothing leads to either.
const NAMES = ['one', 'two'].map((name) => `a_bookmark_with_a_name_of_forty_letters_${name}`) as [string, string];

test.each(['docx', 'rtf', 'doc'] as const)('names that are too long stay apart in a file of kind %s, and what refers to them finds them', async (format) => {
  const of = (embed: WordEmbed) => embedded(embed);
  const marked = (name: string, i: number) => paragraph([of({ type: 'bookmarkStart', id: `${i}`, name }), run('x'), of({ type: 'bookmarkEnd', id: `${i}` })]);
  const document = createDocument([
    ...NAMES.map(marked), paragraph([of({ type: 'fieldStart', instruction: `REF ${NAMES[1]} \\h` }), run('x'), of({ type: 'fieldEnd' }), run('there', { link: { anchor: NAMES[1] } })]),
  ]);
  const { body } = await read(await write(document, format)), embeds = [...embedsIn(body)].map(({ embed }) => embed);
  const [one = '', two = ''] = embeds.flatMap((embed) => (embed.type === 'bookmarkStart' ? [(embed as BookmarkStart).name] : []));
  expect([one.length, two.length, one === two]).toEqual([40, 40, false]);
  const codes = embeds.flatMap((embed) => (embed.type === 'fieldStart' ? [(embed as FieldStart).instruction] : []));
  expect(codes).toContain(`REF ${two} \\h`);
  expect(codes.includes(`HYPERLINK \\l "${two}"`) || JSON.stringify(body).includes(`"anchor":"${two}"`)).toBe(true); // a .doc has links as fields
});

test('only what refers to a bookmark of the document has another name', () => {
  const [name] = NAMES, short = withShortName(`REF ${name}`).slice(4);
  expect(withShortName(`HYPERLINK \\l "${name}"`)).toBe(`HYPERLINK \\l "${short}"`);
  expect(withShortName(`IF \x13 PAGEREF ${name} \x14 1 \x15 = 1 "a"`)).toBe(`IF \x13 PAGEREF ${short} \x14 1 \x15 = 1 "a"`);
  for (const code of [`HYPERLINK "https://example.com/" \\l "${name}"`, `SEQ ${name}`, 'REF short']) expect(withShortName(code)).toBe(code);
});
