import { expect, test } from 'vitest';
import { read, write } from './files.ts';
import { embedded, isParagraph, paragraph, run } from '../core/text/text.ts';
import { createDocument } from './create.ts';
import { shortName, withShortName } from './bookmark-names.ts';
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

test('shortened names agree despite case, cannot split a non-BMP letter and use valid bookmark characters', () => {
  const name = 'Section' + 'x'.repeat(23) + '𐐀' + 'continued';
  const made = shortName(name);
  expect(made).toMatch(/^Sectionx{23}_[0-9a-f]{8}$/);
  expect(shortName(name.toLowerCase())).toBe(made.toLowerCase());
  expect(shortName('1 bad name' + 'x'.repeat(36))).toMatch(/^__bad_name/);
});

test('a reference can be a quoted word, a sequence argument or a switch value', () => {
  const name = 'WM(CMD\'insertFormValue\' ID \'IhrSchreibenVom\')', short = shortName(name);
  for (const instruction of [
    'REF "MARK" \\h', 'pageref “MARK”', 'TOC \\o "1-3" \\h \\b "MARK"', 'INDEX \\b "MARK"', 'TOA \\b "MARK"',
    'HYPERLINK "" \\o "tip" \\l "MARK"', 'XE "one entry" \\r "MARK"', 'TA \\l "some title" \\r "MARK"', 'SEQ Figure "MARK" \\* ARABIC',
  ]) expect(withShortName(instruction.replace('MARK', name))).toBe(instruction.replace('MARK', short));
  for (const untouched of [
    'HYPERLINK "book.docx" \\l "MARK"', 'HYPERLINK \\l "MARK" "book.docx"', 'HYPERLINK \\o "MARK" \\l "short"',
    'SEQ "MARK" \\r 4', 'MERGEFIELD A \\b "MARK"', 'XE "MARK"', 'REF short \\d "MARK"',
  ]) expect(withShortName(untouched.replace('MARK', name))).toBe(untouched.replace('MARK', name));
});

test.each(['docx', 'rtf', 'doc'] as const)('a formatted button in %s keeps its label when the destination is shortened', async (format) => {
  const [name] = NAMES, code = { blocks: [{ ...paragraph([run('GOTOBUTTON ' + name.slice(0, 8)), run(name.slice(8) + ' '), run('go', { bold: true })]), open: true as const }] };
  const field: FieldStart = { type: 'fieldStart', instruction: 'GOTOBUTTON ' + name + ' go', code };
  const document = createDocument([paragraph([embedded(field), embedded({ type: 'fieldEnd' })])]);
  const { body } = await read(await write(document, format)), [start] = [...embedsIn(body)].map(({ embed }) => embed as FieldStart);
  expect(start?.instruction).toBe('GOTOBUTTON ' + shortName(name) + ' go');
  const first = start?.code?.blocks[0];
  expect(isParagraph(first) && first.content.at(-1)).toMatchObject({ text: 'go', props: { bold: true } });
});
