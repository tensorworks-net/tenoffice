import { expect, test } from 'vitest';
import { applePackage, ref, type Fields, type Obj } from '../../../test/iwa.ts';
import { DocumentError } from '../../core/error.ts';
import { sniff } from '../../core/package/sniff.ts';
import { isParagraph, plainText } from '../../core/text/text.ts';
import { sectionOf } from '../model.ts';
import { read } from './read.ts';

const runs = (...entries: readonly (readonly [at: number, object?: number])[]): Fields => ({ 1: entries.map(([at, id]) => ({ 1: at, ...(id !== undefined && { 2: ref(id) }) })) });
const TEXT = 'Hills\nGo to the site now\n\u0004Next part\fLast page';
const document = (more: readonly Obj[] = [], fields: Fields = {}): Uint8Array<ArrayBuffer> => applePackage([
  { id: 1, type: 10000, fields: { 4: ref(2), 30: { float: 600 }, 31: { float: 800 }, 32: { float: 50 }, ...fields } },
  { id: 2, type: 2001, fields: { 1: 0, 3: TEXT, 5: runs([0, 10], [6, 12], [25, 11]), 8: runs([0], [12, 13], [20]), 11: runs([0], [12, 14], [20]), 17: runs([0, 20], [26, 21]) } },
  { id: 10, type: 2022, fields: { 1: { 1: 'Heading 1' }, 11: { 1: 1, 3: { float: 20 }, 5: 'Helvetica' } } },
  { id: 11, type: 2022, fields: { 1: { 1: 'Body' }, 11: { 3: { float: 11 }, 5: 'Helvetica' } } },
  { id: 12, type: 2022, fields: { 1: { 3: ref(11), 4: 1 }, 12: { 1: 2 } } },
  { id: 13, type: 2021, fields: { 11: { 2: 1 } } },
  { id: 14, type: 2032, fields: { 2: 'https://example.com/' } },
  { id: 20, type: 10011, fields: {} }, { id: 21, type: 10011, fields: { 25: ref(22) } },
  { id: 22, type: 10143, fields: { 2: [ref(23), ref(24)] } },
  { id: 23, type: 2001, fields: { 1: 1, 3: 'Left' } }, { id: 24, type: 2001, fields: { 1: 1, 3: 'Middle' } },
  ...more,
]);

test('a text with its styles, a link, sections and pages', () => {
  const data = document(), { body: { blocks }, styles, section, headers } = read(data), [first, second, third, last] = blocks.filter(isParagraph);
  expect(sniff(data)).toMatchObject({ format: 'pages', app: 'word' });
  expect(blocks.map((block) => (isParagraph(block) ? plainText({ blocks: [block] }) : block.type))).toEqual(['Hills', 'Go to the site now', 'Next part', 'Last page']);
  expect([first!.props.style, styles.Heading1!.paragraph!.outlineLevel, styles.Heading1!.character!.size]).toEqual(['Heading1', 0, 20]);
  // What was changed by hand is said beside the style that has a name.
  expect(second!.props).toMatchObject({ style: 'Body', align: 'center' });
  expect(second!.content.find(({ text }) => text === 'the site')?.props).toMatchObject({ italic: true, link: { url: 'https://example.com/' } });
  expect(sectionOf(second!.props)).toMatchObject({ width: 600, height: 800, marginLeft: 50 });
  expect([third!.props.pageBreakBefore, last!.props.pageBreakBefore]).toEqual([undefined, true]);
  expect(plainText(headers[section.footers!.default!]!)).toBe('Left\tMiddle\t');
});

test('what lies on a page is anchored to the text of that page', () => {
  const box: Obj = { id: 31, type: 2011, fields: { 1: { 1: { 1: { 1: { 1: { float: 30 }, 2: { float: 40 } }, 2: { 1: { float: 100 }, 2: { float: 60 } } }, 3: { 1: 4 } } }, 2: ref(32), 6: 1 } };
  const blocks = read(document([{ id: 30, type: 10010, fields: { 1: { 1: 1, 4: { 1: ref(31) } } } }, box, { id: 32, type: 2001, fields: { 3: 'In a box' } }], { 3: ref(30) })).body.blocks.filter(isParagraph);
  const found = blocks.map(({ content }) => content.find(({ embed }) => embed?.type === 'drawing')?.embed);
  expect(found.map(Boolean)).toEqual([false, false, true, false]);
  expect(found[2]).toMatchObject({ anchor: { x: { relativeTo: 'page', offset: 30 }, y: { relativeTo: 'page', offset: 40 }, wrap: 'none' }, drawing: { type: 'shape', textBox: true, frame: { width: 100, height: 60 } } });
});

test('a damaged file is said to be one, or read as far as it goes', () => {
  const data = document();
  for (let i = 0; i < 400; i++) {
    const broken = data.slice();
    broken[(i * 7919) % broken.length] = (i * 31) % 256;
    try { read(broken); } catch (error) { if (!(error instanceof DocumentError) && !(error instanceof RangeError)) throw error; }
  }
});
