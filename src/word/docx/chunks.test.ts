import { expect, test } from 'vitest';
import type { Warning } from '../../core/document/document.ts';
import { isParagraph, type Paragraph, type RichText } from '../../core/text/text.ts';
import type { SectionProps, WordDocument } from '../model.ts';
import { resolveParagraph, resolveRun } from '../resolve/index.ts';
import { withChunks, type Within } from './chunks.ts';
import { read } from './read.ts';
import { bodyOf, fileOf, partOf, readPackage, written } from './testing.ts';

const p = (text: string, props = '') => `<w:p>${props && `<w:pPr>${props}</w:pPr>`}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const chunk = (id: string, matchSrc = '') => `<w:altChunk r:id="${id}">${matchSrc}</w:altChunk>`;
const style = (id: string, name: string, props: string, more = '') => `<w:style w:type="paragraph" w:styleId="${id}"${more}><w:name w:val="${name}"/>${props}</w:style>`;
const styles = (...all: string[]) => `<w:styles><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160"/></w:pPr></w:pPrDefault></w:docDefaults>${style('Normal', 'Normal', '', ' w:default="1"')}${all.join('')}</w:styles>`;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';

type Chunks = Readonly<Record<string, readonly [type: string, data: string | Uint8Array]>>;
function fileWith(body: string, chunks: Chunks, parts: Parameters<typeof fileOf>[1] = {}) {
  const file = fileOf(body, { styles: styles(), ...parts });
  for (const [id, [type, data]] of Object.entries(chunks)) {
    file.set(`/word/${id}.bin`, type, data);
    file.relate('/word/document.xml', 'aFChunk', `/word/${id}.bin`, { id });
  }
  return file;
}
const bytes = (...file: Parameters<typeof fileWith>): Uint8Array => fileWith(...file).write();
const open = (...file: Parameters<typeof fileWith>): Promise<WordDocument> => read(bytes(...file));
const textsOf = ({ blocks }: RichText): string[] => blocks.map((block) => (isParagraph(block) ? block.content.map(({ text, embed }) => text ?? `<${embed!.type}>`).join('') : `<${block.type}>`));

test('pages, RTF, text and Word documents come in where they belong, and are ordinary text from then on', async () => {
  const document = await open(`${p('before')}${['a', 'b', 'c', 'd'].map((id) => chunk(id)).join('')}${p('after')}`, {
    a: ['text/html', '<p>page</p>'], b: ['application/rtf', '{\\rtf1\\ansi rich\\par}'], c: ['text/plain', 'one\r\ntwo\r\n'], d: [DOCX, bytes(p('word'), {})],
  });
  expect(textsOf(document.body)).toEqual(['before', 'page', 'rich', 'one', '', 'two', '', '', 'word', 'after']);
  expect(document.kept).toBeUndefined();
  expect(bodyOf(document)).not.toContain('altChunk');
  expect(written(document).names.filter((name) => name.endsWith('.bin'))).toEqual([]);
});

test('a page looks as pages do, whatever the usual style is here', async () => {
  const { body, styles } = await open(chunk('a') + p('x'), { a: ['text/html', '<p>in a paragraph</p><div>in a box</div>'] });
  expect(styles['NormalWeb']).toMatchObject({ basedOn: 'Normal', paragraph: { spaceBefore: 'auto', spaceAfter: 'auto' }, character: { font: { latin: 'Times New Roman', other: 'Times New Roman' }, size: 12 } });
  expect(body.blocks[1]).toMatchObject({ props: { spaceAfter: 0 }, content: [{ text: 'in a box', props: { font: { latin: 'Times New Roman' }, size: 12 } }] });
});

test('plain text is in the letters of a typewriter', async () => {
  const { body, styles } = await open(chunk('a') + p('x'), { a: ['text/plain', '{\\rtf1 <p>'] });
  expect(styles['PlainText']!.name).toBe('Plain Text');
  expect(body.blocks[0]).toMatchObject({ props: { style: 'PlainText' }, content: [{ text: '{\\rtf1 <p>', props: { font: { latin: 'Courier New' } } }] });
});

const HEADING = '<w:pStyle w:val="H"/>', red = '<w:rPr><w:color w:val="FF0000"/></w:rPr>', blue = '<w:rPr><w:color w:val="0000FF"/></w:rPr>';
const inner = () => bytes(p('inner', HEADING) + p('other', '<w:pStyle w:val="Own"/>'), {}, { styles: styles(style('H', 'heading 1', blue), style('Own', 'Own', blue), style('Unused', 'Unused', blue)) });
const outer = (matchSrc = ''): [string, Chunks, Parameters<typeof fileOf>[1]] => [p('outer', HEADING) + chunk('a', matchSrc) + p('x'), { a: [DOCX, inner()] }, { styles: styles(style('H', 'heading 1', red)) }];
const colorsOf = ({ body, styles }: WordDocument): unknown[] => body.blocks.slice(0, 3).map((block) => (isParagraph(block) ? styles[block.props.style!]!.character?.color : undefined));

test('matched paragraphs use host styles, and styles brought in with them retain the source defaults', async () => {
  const other = styles(style('H', 'heading 1', blue), style('Own', 'Own', blue)).replaceAll('"Calibri"', '"Times New Roman"').replaceAll('w:val="22"', 'w:val="28"').replace(/<w:pPrDefault>.*<\/w:pPrDefault>/, '<w:pPrDefault><w:pPr><w:spacing w:after="240"/></w:pPr></w:pPrDefault>');
  const sheet = { styles: other }, main = { styles: styles(style('H', 'heading 1', red)) };
  const text = p('a') + p('b', HEADING) + p('c', '<w:pStyle w:val="Own"/>') + p('d'), { body, styles: here } = await open(chunk('a') + p('x'), { a: [DOCX, bytes(text, {}, sheet)] }, main);
  const look = { font: { latin: 'Times New Roman' }, size: 14 }, [a, b, c, d] = body.blocks as Paragraph[];
  expect([a, b, d].map((paragraph) => paragraph!.content[0]!.props)).toEqual([{}, {}, {}]);
  expect([a, b, c, d].map((paragraph) => paragraph!.props.spaceAfter)).toEqual([undefined, undefined, undefined, undefined]);
  expect(here['H']!.character?.color).toEqual({ rgb: 'FF0000' });
  expect(c!.content[0]!.props).toEqual({});
  expect(here['Own']).toMatchObject({ character: look, paragraph: { spaceAfter: 12 } });
  const different = { styles: other.replace('w:val="Normal"', 'w:val="Body Default"') };
  const own = await open(chunk('a') + p('x'), { a: [DOCX, bytes(p('a') + p('b'), {}, different)] }, main);
  const [one, two] = own.body.blocks as Paragraph[];
  expect([one, two].map((paragraph) => paragraph!.content[0]!.props)).toMatchObject([look, look]);
  expect([one, two].map((paragraph) => paragraph!.props.spaceAfter)).toEqual([12, undefined]);
  const parted = await open(chunk('a') + p('x'), { a: [DOCX, bytes(p('a', '<w:sectPr/>') + p('b'), {}, sheet)] }, main);
  expect((parted.body.blocks[1] as Paragraph).content[0]!.props).toEqual({});
});

test('matchSrc keeps the default typeface and size, but ends in the host paragraph spacing', async () => {
  const data = bytes(p('first') + p('last'), {}, { styles: styles().replace(/<w:docDefaults>.*<\/w:docDefaults>/,
    '<w:docDefaults><w:rPrDefault/><w:pPrDefault><w:pPr><w:spacing w:after="240"/></w:pPr></w:pPrDefault></w:docDefaults>') });
  const file = await open(chunk('a', '<w:altChunkPr><w:matchSrc/></w:altChunkPr>') + p('after'), { a: [DOCX, data] });
  for (const doc of [file, readPackage(written(file))]) {
    const looks = (doc.body.blocks as Paragraph[]).map(({ props, content }) => {
      const paragraph = resolveParagraph(doc, props), { style } = resolveRun(doc, content[0]!.props, paragraph);
      return [style.font.latin, style.size, paragraph.props.spaceAfter];
    });
    expect(looks).toEqual([['Times New Roman', 10, 12], ['Times New Roman', 10, 8], ['Calibri', 11, 8]]);
  }
});

test('matchSrc follows the host theme for explicit theme fonts', async () => {
  const theme = (face: string) => `<a:theme name="T"><a:themeElements><a:fontScheme name="F"><a:majorFont><a:latin typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="${face}"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
  const data = bytes('<w:p><w:r><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/></w:rPr><w:t>themed</w:t></w:r></w:p>', {}, { theme: theme('Cambria') });
  const file = await open(chunk('a', '<w:altChunkPr><w:matchSrc/></w:altChunkPr>') + p('x'), { a: [DOCX, data] }, { theme: theme('Calibri') });
  for (const doc of [file, readPackage(written(file))]) {
    const { props, content } = doc.body.blocks[0] as Paragraph;
    expect(resolveRun(doc, content[0]!.props, resolveParagraph(doc, props)).style.font.latin).toBe('Calibri');
  }
});

test('of styles that are called the same those of the document count, unless the file is to keep its look', async () => {
  const plain = await open(...outer()), kept = await open(...outer('<w:altChunkPr><w:matchSrc/></w:altChunkPr>')), not = await open(...outer('<w:altChunkPr><w:matchSrc w:val="0"/></w:altChunkPr>'));
  expect(colorsOf(plain)).toEqual([{ rgb: 'FF0000' }, { rgb: 'FF0000' }, { rgb: '0000FF' }]);
  expect(colorsOf(kept)).toEqual([{ rgb: 'FF0000' }, { rgb: '0000FF' }, { rgb: '0000FF' }]);
  expect(colorsOf(not)).toEqual(colorsOf(plain));
  expect(Object.values(plain.styles).map(({ name }) => name)).not.toContain('Unused');
});

test('sections within such a file stay, its last one does not count', async () => {
  const section = '<w:sectPr><w:pgSz w:w="10000" w:h="10000"/></w:sectPr>', data = bytes(p('one', section) + p('two') + section, {});
  const { body, section: last } = await open(`${chunk('a')}${p('x')}<w:sectPr><w:pgSz w:w="8000" w:h="8000"/></w:sectPr>`, { a: [DOCX, data] });
  expect(body.blocks.map((block) => (isParagraph(block) ? (block.props.section as SectionProps | undefined)?.width : 0))).toEqual([500, undefined, undefined]);
  expect(last.width).toBe(400);
});

test('headers on the same section combine and later headers retain their section number', async () => {
  const section = (id: string, left: number) => `<w:sectPr><w:headerReference w:type="default" r:id="${id}"/><w:pgMar w:left="${left}"/></w:sectPr>`;
  const header = (text: string) => `<w:hdr>${p(text)}</w:hdr>`;
  const imported = bytes(p('inside', section('header', 720)) + p('second'), {}, { header: header('inserted') });
  const file = await open(p('above') + chunk('a') + p('below', section('header', 1440)) + p('next') + section('header2', 1440),
    { a: [DOCX, imported] }, { header: header('main'), header2: header('later') });
  for (const doc of [file, readPackage(written(file))]) {
    expect(Object.keys(doc.headers)).toHaveLength(2);
    const sections = doc.body.blocks.flatMap((block) => isParagraph(block) && block.props.section ? [block.props.section as SectionProps] : []);
    expect(sections.map(({ marginLeft }) => marginLeft)).toEqual([72, 72]);
    expect(sections.map(({ headers }) => textsOf(doc.headers[headers!.default!]!))).toEqual([['main', '', 'inserted'], ['later']]);
    expect(doc.section.headers).toBeUndefined();
  }
});

test('in cells and headers too, but without what cannot stand there', async () => {
  const data = bytes(`${p('one', '<w:sectPr/>')}${p('two')}`, {});
  const file = fileWith(`<w:tbl><w:tr><w:tc>${chunk('a')}<w:p/></w:tc></w:tr></w:tbl>${p('x', '<w:sectPr><w:headerReference w:type="default" r:id="header"/></w:sectPr>')}`, { a: [DOCX, data] }, { header: `<w:hdr>${chunk('b')}<w:p/></w:hdr>` });
  file.set('/word/b.bin', 'text/html', '<p>head</p>');
  file.relate('/word/header.xml', 'aFChunk', '/word/b.bin', { id: 'b' });
  const document = await read(file.write()), [table] = document.body.blocks as unknown as [{ rows: { cells: { content: RichText }[] }[] }];
  expect(textsOf(table.rows[0]!.cells[0]!.content)).toEqual(['one', 'two', '']);
  expect(JSON.stringify(table)).not.toContain('section');
  expect(textsOf(document.headers['header']!)).toEqual(['head', '']);
});

test('one file may come in several times, and of its bookmarks only the first stays', async () => {
  const data = bytes('<w:p><w:bookmarkStart w:id="1" w:name="Here"/><w:r><w:t>x</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>', {});
  const { body } = await open(chunk('a') + chunk('a') + p('end'), { a: [DOCX, data] });
  expect(textsOf(body)).toEqual(['<bookmarkStart>x<bookmarkEnd>', 'x', 'end']);
});

test('what cannot be read stays as it is, with a warning', async () => {
  const warnings: Warning[] = [], data = bytes(chunk('a') + chunk('b') + chunk('gone') + p('x'), { a: ['application/x-other', new Uint8Array([1, 2, 3])], b: [DOCX, 'PK\u0003\u0004 damaged'] });
  const document = await read(data, { onWarning: (warning) => warnings.push(warning) });
  expect(textsOf(document.body)).toEqual(['<raw>', '<raw>', '<raw>', 'x']);
  expect(Object.keys(document.kept!.parts)).toEqual(['/word/a.bin', '/word/b.bin']);
  expect(warnings.map(({ where }) => where)).toEqual(['/word/a.bin', '/word/b.bin']);
  expect(partOf(document, '/word/document.xml')).toMatch(/<w:altChunk r:id="rId\d+"\/>/);
});

test('files within files come to an end', async () => {
  const nested = bytes(chunk('a') + p('middle'), { a: ['text/html', '<p>deep</p>'] }), document = readPackage(fileWith(chunk('a') + chunk('a') + p('x'), { a: [DOCX, nested] }));
  const bring = async (within: Within) => textsOf((await withChunks(document, {}, within)).body);
  expect(await bring({ depth: 0, left: { count: 10 } })).toEqual(['deep', 'middle', 'deep', 'middle', 'x']);
  expect(await bring({ depth: 9, left: { count: 10 } })).toEqual(['<raw>', 'middle', '<raw>', 'middle', 'x']);
  expect(await bring({ depth: 10, left: { count: 10 } })).toEqual(['<raw>', '<raw>', 'x']);
  expect(await bring({ depth: 0, left: { count: 2 } })).toEqual(['deep', 'middle', '<raw>', 'x']);
});
