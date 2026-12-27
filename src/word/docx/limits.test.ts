import { expect, test } from 'vitest';
import { embedded, paragraph, plainText, richText, run, type Inline, type Paragraph } from '../../core/text/text.ts';
import { createDocument } from '../create.ts';
import type { Style, WordEmbed } from '../model.ts';
import { docx } from './index.ts';
import { bodyOf, partOf, readPackage, written } from './testing.ts';

test('when styles exceed Word’s limit, defaults and referenced styles come first (tdf#162370)', async () => {
  const styles: Record<string, Style> = Object.fromEntries(Array.from({ length: 4100 }, (_, i) =>
    ['S' + i, { type: 'paragraph', name: 'Paragraph ' + i }]));
  styles['Default'] = { name: 'Normal', type: 'paragraph', default: true };
  styles['InUse'] = { name: 'Used', type: 'paragraph', basedOn: 'S4099' };
  const doc = createDocument([paragraph('text', { style: 'InUse' })], { styles });
  const warnings: string[] = [];
  const bytes = await docx.write!(doc, { onWarning: (warning) => warnings.push(warning.message) });
  const back = await docx.read!(bytes);
  expect(Object.keys(back.styles)).toHaveLength(4079);
  expect(Object.keys(back.styles).slice(0, 3)).toEqual(['Default', 'InUse', 'S4099']);
  expect(back.styles['InUse']?.basedOn).toBe('S4099');
  expect(Object.keys(doc.styles)).toHaveLength(4102);
  expect(warnings).toEqual(['Word accepts at most 4079 styles. Omitted 23 styles.']);
});

test('font names use the same 31 UTF-16 units in the table and runs, without half of a surrogate pair', () => {
  const prefix = 'f'.repeat(30), font = prefix + '🖋x';
  const doc = createDocument([paragraph([run('abc', { font: { latin: font, other: font } })])], {
    fonts: { [font]: { family: 'swiss' } }, styles: { A: { type: 'paragraph', name: 's'.repeat(300) } },
  });
  const back = readPackage(written(doc));
  expect(back.fonts).toEqual({ [prefix]: { family: 'swiss' } });
  expect((back.body.blocks[0] as Paragraph).content[0]?.props.font).toEqual({ latin: prefix, other: prefix });
  expect(back.styles['A']?.name).toBe('s'.repeat(253));
});

test('notes in headers and footers become bracketed text while notes in the body still work', () => {
  const note = (words: string): Inline => ({ embed: { type: 'footnote', content: richText(words) } as WordEmbed, props: {} });
  const doc = createDocument([paragraph([run('text'), note('actual note')])], {
    header: [paragraph([run('header'), note('above')])], footer: [paragraph([run('footer'), note('below')])],
  });
  const back = readPackage(written(doc));
  expect(plainText(back.headers[back.section.headers!.default!]!)).toBe('header [above]');
  expect(plainText(back.headers[back.section.footers!.default!]!)).toBe('footer [below]');
  const notes = partOf(doc, '/word/footnotes.xml');
  expect(notes).toContain('actual note');
  expect(notes).not.toMatch(/above|below/);
});

test('the distances from an inline drawing cannot be negative unlike its effect extents', () => {
  const drawing = { type: 'shape', id: '1', frame: { x: 0, y: 0, width: 50, height: 20 } } as const;
  const item = { type: 'drawing', drawing, margin: { top: -1, right: 2, bottom: -1, left: 3 }, overhang: { top: -1, right: 2, bottom: 0, left: 1 } } as const;
  const xml = bodyOf(createDocument([paragraph([embedded(item)])]));
  expect(xml).toContain('<wp:inline distT="0" distB="0" distL="38100" distR="25400">');
  expect(xml).toContain('<wp:effectExtent l="12700" t="-12700" r="25400" b="0"/>');
});
