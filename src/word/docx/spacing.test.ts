import { expect, test } from 'vitest';
import type { ParagraphProps, Spacing } from '../../core/text/properties.ts';
import { isParagraph } from '../../core/text/text.ts';
import { paragraph } from '../content.ts';
import { createDocument } from '../create.ts';
import { bodyOf, documentOf, partOf, readPackage, written } from './testing.ts';

const STYLES = `<w:styles><w:docDefaults><w:pPrDefault><w:pPr><w:spacing w:after="160"/></w:pPr></w:pPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:before="40"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Web"><w:name w:val="Web"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:beforeAutospacing="1" w:afterAutospacing="1"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Points"><w:name w:val="Points"/><w:basedOn w:val="Web"/><w:pPr><w:spacing w:before="200" w:after="200"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Lines"><w:name w:val="Lines"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:beforeLines="50" w:before="156"/></w:pPr></w:style>
</w:styles>`;
const paragraphsOf = (document: ReturnType<typeof documentOf>): ParagraphProps[] => document.body.blocks.filter(isParagraph).map(({ props }) => props);
function space(style: string, attributes: string): (Spacing | undefined)[] {
  const [props] = paragraphsOf(documentOf(`<w:p><w:pPr><w:pStyle w:val="${style}"/><w:spacing ${attributes}/></w:pPr></w:p>`, { styles: STYLES }));
  return [props!.spaceBefore, props!.spaceAfter];
}

test('what a paragraph says replaces what its style says', () => {
  expect(space('Web', 'w:before="0" w:after="100"')).toEqual([0, 5]);
  expect(space('Web', 'w:beforeLines="50" w:after="100" w:afterAutospacing="1"')).toEqual([{ lines: 0.5 }, 'auto']);
  expect(space('Lines', 'w:before="60"')).toEqual([3, undefined]);
  expect(space('Lines', 'w:beforeAutospacing="1"')).toEqual(['auto', undefined]);
  expect(space('Web', 'w:line="240"')).toEqual([undefined, undefined]);
  expect(documentOf('', { styles: STYLES }).styles.Points!.paragraph).toEqual({ spaceBefore: 10, spaceAfter: 10 });
});

test('space that is only said not to be automatic is that of the style', () => {
  expect(space('Web', 'w:beforeAutospacing="0" w:after="0" w:afterAutospacing="0"')).toEqual([2, 0]); // 2 is from Normal
  expect(space('Web', 'w:afterAutospacing="0"')).toEqual([undefined, 8]);                             // and 8 from the defaults
  expect(space('Normal', 'w:beforeAutospacing="0" w:after="60"')).toEqual([undefined, 3]);
  expect(space('Lines', 'w:beforeAutospacing="0"')).toEqual([undefined, undefined]);
});

test('what is written means the same whatever the style has', () => {
  const spaces: Spacing[] = [0, 6, { lines: 0.5 }, 'auto'], start = createDocument();
  const styles = Object.fromEntries(spaces.map((spaceBefore, i) => [`S${i}`, { type: 'paragraph', name: `S${i}`, paragraph: { spaceBefore, spaceAfter: spaceBefore } } as const]));
  const body = spaces.flatMap((_, i) => spaces.map((spaceBefore) => paragraph('', { style: `S${i}`, spaceBefore, spaceAfter: spaceBefore })));
  const back = readPackage(written({ ...start, styles: { ...start.styles, ...styles }, body: { blocks: body } }));
  expect(paragraphsOf(back)).toEqual(body.map(({ props }) => props));
  expect(Object.keys(styles).map((id) => back.styles[id]!.paragraph)).toEqual(Object.values(styles).map(({ paragraph: props }) => props));
  // Nothing more is said than there is a reason for.
  expect(bodyOf({ ...start, body: { blocks: [paragraph('', { spaceBefore: 6 })] } })).toContain('<w:spacing w:before="120"/>');
});

// LibreOffice draws lists without any space where it is said that it is not automatic.
test('automatic space is switched off only on the side where the styles have it', () => {
  const start = createDocument(), styles = {
    ...start.styles, Web: { type: 'paragraph', name: 'Web', paragraph: { spaceAfter: 'auto' } }, Child: { type: 'paragraph', name: 'Child', basedOn: 'Web', paragraph: { spaceAfter: 6 } },
    Other: { type: 'paragraph', name: 'Other', paragraph: { spaceAfter: 6 } },
  } as const;
  const space = { spaceBefore: 6, spaceAfter: 6 }, document = { ...start, styles, body: { blocks: [paragraph('', space), ...['Web', 'Child', 'Other'].map((style) => paragraph('', { style, ...space, list: { id: '1', level: 0 } }))] } };
  const said = (part: string): string[] => partOf(document, part).match(/<w:spacing [^>]*w:after="120"[^>]*>/g)!;
  const plain = '<w:spacing w:before="120" w:after="120"/>', off = '<w:spacing w:before="120" w:after="120" w:afterAutospacing="0"/>';
  expect(said('/word/document.xml')).toEqual([plain, off, plain, plain]);
  expect(said('/word/styles.xml')).toEqual(['<w:spacing w:after="120" w:afterAutospacing="0"/>', '<w:spacing w:after="120"/>']);
});
