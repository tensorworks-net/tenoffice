// The parts beside the text: what is in the model comes back from the file, and what is only in the file is kept.
import { expect, test } from 'vitest';
import { Package } from '../../core/package/opc.ts';
import { paragraph, plainText, richText, run, type Paragraph } from '../../core/text/text.ts';
import { createDocument, LETTER } from '../create.ts';
import type { Bibliography, ListDefinition, SectionProps, Settings, Style, WordDocument } from '../model.ts';
import { resolveParagraph } from '../resolve/index.ts';
import { allSections } from '../sections.ts';
import { MAIN } from './parts.ts';
import { drawingsOf } from './read.ts';
import { documentOf, fileOf, partOf, readPackage, written } from './testing.ts';
import { writePackage } from './write.ts';

const again = (parts: Parameters<typeof createDocument>[1]): WordDocument => readPackage(written(createDocument('x', parts)));
const P = '<w:p/>';

test('Word supplies the missing mail merge settings without changing the query (tdf#67207)', () => {
  const query = '<w:query w:val="SELECT * FROM Sheet1"/>';
  const save = (before: string) => partOf(documentOf(P, { settings: `<w:settings><w:mailMerge>${before}${query}</w:mailMerge></w:settings>` }), '/word/settings.xml');
  const defaults = '<w:mainDocumentType w:val="formLetters"/><w:dataType w:val="textFile"/>';
  expect(save('')).toContain(defaults + query);
  const labels = '<w:mainDocumentType w:val="mailingLabels"/><w:linkToQuery/>';
  expect(save(labels)).toContain(labels + '<w:dataType w:val="textFile"/>' + query);
  const given = labels + '<w:dataType w:val="spreadsheet"/>';
  expect(save(given)).toContain(given + query);
});

test('list codes occupy four bytes even when imported with leading zeroes missing (tdf#57589)', () => {
  const definitions = ['1', 'abcdef1', 'F123ABCD', 'broken'].map((id, i) =>
    `<w:abstractNum w:abstractNumId="${i}"><w:nsid w:val="${id}"/></w:abstractNum>`).join('');
  const doc = documentOf(P, { numbering: '<w:numbering>' + definitions + '</w:numbering>' });
  const ids = (d: WordDocument) => Object.values(d.listDefinitions).map(({ code }) => code);
  expect(ids(readPackage(written(doc)))).toEqual(['00000001', '0abcdef1', 'F123ABCD', undefined]);
  expect(ids(doc)).toEqual(['1', 'abcdef1', 'F123ABCD', 'broken']);
});

test('an illegal outline level inherits the style while level nine cancels it (tdf#143692)', () => {
  const styles = '<w:styles><w:style w:type="paragraph" w:styleId="Base"><w:name w:val="Base"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Sub"><w:name w:val="Sub"/><w:basedOn w:val="Base"/><w:pPr><w:outlineLvl w:val="25"/></w:pPr></w:style></w:styles>';
  const body = [-2, 9, 0, 8, 10].map((level) => `<w:p><w:pPr><w:pStyle w:val="Sub"/><w:outlineLvl w:val="${level}"/></w:pPr></w:p>`).join('');
  const document = documentOf(body, { styles });
  for (const doc of [document, readPackage(written(document))]) {
    expect((doc.body.blocks as readonly Paragraph[]).map(({ props }) => resolveParagraph(doc, props).props.outlineLevel)).toEqual([2, 9, 0, 8, 2]);
  }
});

test('styles of every kind', () => {
  const styles: Record<string, Style> = {
    Normal: { type: 'paragraph', name: 'Normal', default: true, quick: true },
    Heading1: {
      type: 'paragraph', name: 'heading 1', basedOn: 'Normal', next: 'Normal', linked: 'Heading1Char', priority: 9, quick: true, aliases: 'Top',
      character: { bold: true, size: 20, color: { theme: 'accent1' } }, paragraph: { spaceBefore: 18, keepWithNext: true, outlineLevel: 1 },
    },
    Heading1Char: { type: 'character', name: 'Heading 1 Char', custom: true, linked: 'Heading1', character: { bold: true, size: 20 } },
    Grid: {
      type: 'table', name: 'Table Grid', priority: 39, hidden: true, unhideWhenUsed: true, table: { rowBandSize: 1, borders: { top: { style: 'single', width: 0.5, color: { auto: true } } } },
      conditions: { firstRow: { character: { bold: true }, cell: { shading: { fill: { rgb: 'FF0000' } } } }, oddRows: { paragraph: { spaceAfter: 3 } } },
    },
    Bullets: { type: 'list', name: 'Bullets', locked: true, paragraph: { list: { id: '1', level: 0 } } },
  };
  expect(again({ styles, lists: { 1: { definition: '0' } }, listDefinitions: { 0: { levels: [] } } }).styles).toEqual(styles);
});

test('a circular base style is cut once and its other dependents keep their inheritance', () => {
  const styled = (name: string, basedOn: string): Style => ({ name, type: 'paragraph', basedOn });
  const styles = { Self: styled('Self', 'Self'), A: styled('A', 'B'), B: styled('B', 'C'), C: styled('C', 'B'), D: styled('D', 'C') };
  const saved = again({ styles }).styles;
  expect(Object.values(saved).map((s) => [s.name, s.basedOn])).toEqual([
    ['Self', undefined], ['A', 'B'], ['B', 'C'], ['C', undefined], ['D', 'C'],
  ]);
  expect(styles.C.basedOn).toBe('B');
});

test('defaults, and what the program has to say of styles that are not there', () => {
  const document = documentOf(P, {
    styles: '<w:styles><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:latentStyles w:count="1"><w:lsdException w:name="Normal" w:qFormat="1"/></w:latentStyles></w:styles>',
  });
  expect(document.defaults).toEqual({ character: { size: 10.5 }, paragraph: {} });
  expect(partOf(document, '/word/styles.xml')).toMatch(/<w:sz w:val="21"\/>.*<w:latentStyles w:count="1"><w:lsdException w:name="Normal" w:qFormat="1"\/>/);
});

test('lists, with a picture for a bullet and levels of their own', () => {
  const listDefinitions: Record<string, ListDefinition> = {
    0: {
      type: 'multi', name: 'Law', code: '1234ABCD', levels: [
        { start: 1, format: 'upperRoman', text: 'Article %1.', align: 'end', follow: 'space', style: 'Heading1', paragraph: { indentStart: 36, indentFirst: -18 }, character: { bold: true } },
        { start: 3, format: 'custom', customFormat: '001, 002, 003, ...', text: '%1.%2', restart: 0, legal: true, follow: 'nothing' },
        { start: 1, format: 'bullet', text: '', picture: 'dot.png', pictureSize: { width: 9, height: 9 } },
      ],
    },
    1: { type: 'single', numberingStyle: 'Bullets', levels: [] },
  };
  const lists = { 5: { definition: '0', overrides: { 0: { start: 4 }, 1: { level: { start: 1, format: 'decimal', text: '%2)' } } } }, 7: { definition: '1' } };
  const document = again({ listDefinitions, lists, media: { 'dot.png': { type: 'image/png', data: new Uint8Array([1]) } } });
  expect(document.listDefinitions).toEqual(listDefinitions);
  expect(document.lists).toEqual(lists);
});

test('OpenOffice lists with ten levels and overrides fit the nine of Word (Meloman_User_Guide.odt)', () => {
  const levels = Array.from({ length: 10 }, (_, i) => ({ format: 'decimal', text: String(i) }));
  const overrides = Object.fromEntries(levels.map((level, i) => [i, { level, start: 10 + i }]));
  const document = createDocument([paragraph('deep', { list: { id: '1', level: 9 } })], {
    listDefinitions: { 0: { levels } }, lists: { 1: { definition: '0', overrides }, 2: { definition: '0', overrides: { 9: { start: 9 }, 8: { start: 8 } } } },
  });
  const saved = readPackage(written(document));
  expect(saved.listDefinitions['0']!.levels).toEqual(levels.slice(0, 9));
  expect(Object.values(saved.lists['1']!.overrides!)).toEqual(Object.values(overrides).slice(0, 9));
  expect(saved.lists['2']!.overrides).toEqual({ 8: { start: 8 } });
  expect(partOf(document, MAIN)).toContain('<w:ilvl w:val="8"/>');
  expect(Object.keys(overrides)).toHaveLength(10);
});

test('the text of a level has as many characters as Word takes, of which a number is one', () => {
  const texts = ['Appendix %1.%2.%3.%4.%5.%6.%7.%8.%9  ', `${'x'.repeat(30)}%1.`, 'x'.repeat(40)];
  const { listDefinitions } = again({ listDefinitions: { 0: { levels: texts.map((text) => ({ format: 'decimal', text })) } }, lists: { 1: { definition: '0' } } });
  expect(listDefinitions['0']!.levels.map(({ text }) => text)).toEqual([texts[0], `${'x'.repeat(30)}%1`, 'x'.repeat(31)]);
});

test('what is kept of an OpenDocument file does not get into one of Word', () => {
  const { section, styles } = again({ section: { ...LETTER, extra: '<style:master-page style:name="A"/>' }, styles: { A: { type: 'paragraph', name: 'A', extra: '<style:style style:name="A"/><w:hidden/>' } } });
  expect([section.extra, styles['A']!.extra]).toEqual([undefined, '<w:hidden/>']);
});

test('what other formats say and Word does not', () => {
  const { section, fonts, settings } = again({
    section: { ...LETTER, footnotes: { position: 'pageBottom' }, endnotes: { position: 'pageBottom', format: 'lowerRoman' } }, fonts: { Old: { charset: '100' }, Symbol: { charset: '02' } },
    settings: { defaultTabSize: 36, compatibility: {}, math: '<m:mathPr><m:wrapRight m:val="0"/><m:wrapIndent m:val="1440"/><m:naryLim m:val="subSup"/><m:mathFont m:val="Cambria Math"/></m:mathPr>' },
  });
  expect([section.footnotes, section.endnotes]).toEqual([{ position: 'pageBottom' }, { format: 'lowerRoman' }]);
  expect(fonts).toEqual({ Old: {}, Symbol: { charset: '02' } });
  expect(settings.math).toMatch(/^<m:mathPr[^>]*><m:mathFont[^>]*><m:wrapIndent[^>]*><m:naryLim/);
});

test('sides of the page, and colors that the highlighter does not have', () => {
  const rtl: Style = { type: 'paragraph', name: 'Hebrew', paragraph: { rtl: true } }, pen = (rgb: string) => ({ highlight: { rgb } });
  const paragraphs = [paragraph([run('a', pen('FFFF00'))], { align: 'left' }), paragraph([run('b', pen('FAEBA4'))], { align: 'left', style: 'Hebrew' }), paragraph([], { align: 'right', style: 'Hebrew' })];
  const blocks = readPackage(written(createDocument(paragraphs, { styles: { Hebrew: rtl } }))).body.blocks as readonly Paragraph[];
  expect(blocks.map(({ props }) => props.align)).toEqual(['start', 'end', 'start']);
  expect(blocks.map(({ content: [first] }) => first?.props)).toEqual([pen('FFFF00'), { highlight: { auto: true }, shading: { fill: { rgb: 'FAEBA4' } } }, undefined]);
});

test('a hairline is as thin as Word has lines', () => {
  const { section } = again({ section: { ...LETTER, borders: { top: { style: 'single', width: 0.05 }, bottom: { style: 'single', width: 0.125 }, left: { style: 'single', width: 0 } } } });
  expect([section.borders!.top!.width, section.borders!.bottom!.width, section.borders!.left!.width]).toEqual([0.25, 0.125, 0]);
});

test('custom printer paper codes leave Word the exact dimensions instead', () => {
  const page = { ...LETTER, width: 283.5, height: 198.45, landscape: true };
  for (const paper of [-1, 119, 281]) {
    const { section } = again({ section: { ...page, paper } });
    expect(section.paper).toBeUndefined();
    expect(section).toMatchObject({ width: page.width, height: page.height, landscape: true });
  }
  expect(again({ section: { ...page, paper: 118 } }).section.paper).toBe(118);
});

test('sections with all there is to them, and their headers', () => {
  const section: SectionProps = {
    ...LETTER, start: 'oddPage', landscape: true, gutter: 9, columns: { count: 2, gap: 36, separator: true, widths: [{ width: 100, gap: 20 }, { width: 200, gap: 0 }] },
    headers: { default: 'a', first: 'b' }, footers: { even: 'c' }, firstPageDiffers: true, pageNumbers: { start: 5, format: 'lowerRoman' }, lineNumbers: { every: 5, restart: 'section' },
    verticalAlign: 'center', borders: { top: { style: 'double', width: 1, space: 24, color: { rgb: '112233' } }, offsetFrom: 'page' }, footnotes: { position: 'beneathText', format: 'chicago' }, noteColumns: 2,
    grid: { type: 'lines', linePitch: 18 }, rtl: true,
  };
  const headers = { a: richText('Every page'), b: richText('First page'), c: richText('Even page') }, document = again({ section, headers });
  const { headers: above, footers: below, ...rest } = document.section, { headers: _, footers: __, ...given } = section;
  expect(rest).toEqual(given);
  expect([document.headers[above!.default!], document.headers[above!.first!], document.headers[below!.even!]]).toEqual([headers.a, headers.b, headers.c]);
});

test('a header or footer moved out of a subfolder cannot replace the document or another part', () => {
  const section = (header: string, footer: string) => ({ ...LETTER, headers: { default: header }, footers: { default: footer } });
  const source = createDocument([
    paragraph('One', { section: section('document', 'Styles') }), paragraph('Two', { section: section('Lead', 'lead') }), paragraph('Three'),
  ], { headers: { document: richText('First'), Styles: richText('Below'), Lead: richText('Second'), lead: richText('New') } });
  const back = readPackage(written(source));
  expect(plainText(back.body)).toBe('One\nTwo\nThree');
  const text = (id?: string) => id === undefined ? undefined : plainText(back.headers[id]!);
  expect(allSections(back).map(({ headers, footers }) => [text(headers?.default), text(footers?.default)]))
    .toEqual([['First', 'Below'], ['Second', 'New'], [undefined, undefined]]);
});

test('letters closer together on a grid, whichever way a file writes a negative number', () => {
  const spaceOf = (value: string) => documentOf(`<w:p/><w:sectPr><w:docGrid w:type="linesAndChars" w:linePitch="360" w:charSpace="${value}"/></w:sectPr>`).section.grid;
  expect([spaceOf('-2048'), spaceOf('4294965248'), spaceOf('2048')].map((grid) => grid!.characterSpace)).toEqual([-0.5, -0.5, 0.5]);
});

test('missing unequal column widths survive a save without writing a negative measure', () => {
  const part = (width: string, equal = 0) => documentOf(`<w:p/><w:sectPr><w:cols w:num="2" w:equalWidth="${equal}"><w:col w:w="4000"/><w:col${width}/></w:cols></w:sectPr>`);
  const missing = [{ width: 200, gap: 0 }, { width: 468, gap: 0, missing: true }];
  for (const w of ['', ' w:w="-1"']) {
    const doc = part(w);
    expect(doc.section.columns?.widths).toEqual(missing);
    expect(partOf(doc, MAIN)).toContain('<w:col w:space="0"/>');
    expect(readPackage(written(doc)).section.columns?.widths).toEqual(missing);
  }
  expect(part(' w:w="0"').section.columns?.widths?.[1]).toEqual({ width: 0, gap: 0 });
  expect(part('', 1).section.columns?.widths).toBeUndefined();
});

test('footnotes in columns of their own, or in as many as the text', () => {
  const columnsOf = (value: number) => documentOf(`<w:p/><w:sectPr><w15:footnoteColumns w:val="${value}"/></w:sectPr>`).section.noteColumns;
  expect([columnsOf(2), columnsOf(0)]).toEqual([2, undefined]);
});

test('colors of a theme that is not there are what the file says besides', () => {
  const fillOf = (parts: Record<string, string>) => (documentOf('<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="DD8047" w:themeFill="accent2"/></w:pPr></w:p>', parts).body.blocks[0] as Paragraph).props.shading?.fill;
  expect([fillOf({}), fillOf({ theme: '<a:theme/>' })]).toEqual([{ rgb: 'DD8047' }, { theme: 'accent2' }]);
});

test('what is written in more ways than one is read as Word writes it', () => {
  const { fonts, body } = documentOf('<w:p><w:sdt><w:sdtPr><w:date w:fullDate="2026-10-22"/></w:sdtPr><w:sdtContent/></w:sdt></w:p>', { fontTable: '<w:fonts><w:font w:name="A"><w:charset w:val="2"/></w:font><w:font w:name="B"><w:charset w:val="222"/></w:font></w:fonts>' });
  expect([fonts!['A']!.charset, fonts!['B']!.charset]).toEqual(['02', 'DE']);
  expect((body.blocks[0] as Paragraph).content[0]!.embed).toMatchObject({ date: { value: '2026-10-22T00:00:00Z' } });
});

test('a color of the theme stays one if its change changes nothing', () => {
  const color = { theme: 'tx1', changes: [['alpha', 1]] } as const;
  expect(partOf(createDocument({ blocks: [paragraph([run('x', { color })])] }), '/word/document.xml')).toContain('w:themeColor="text1"');
});

test('what a file leaves out is not made up', () => {
  const document = documentOf('<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1271868263"/></w:numPr></w:pPr></w:p>', {
    numbering: `<w:numbering><w:numPicBullet w:numPicBulletId="0"><w:pict><v:shape id="b" style="width:9pt;height:9pt"/></w:pict></w:numPicBullet><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="*"/><w:lvlPicBulletId w:val="0"/></w:lvl></w:abstractNum>`
      + '<w:num w:numId="1271868263"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
    settings: '<w:settings><w:noLineBreaksAfter w:val="("/></w:settings>',
  });
  expect(document.listDefinitions['0']!.levels[0]).not.toHaveProperty('pictureSize');
  expect(partOf(document, '/word/numbering.xml')).toContain('w:numId="1271868263"');
  expect(document.settings.lineBreakRules).toEqual({ notAtEnd: '(' });
  expect(partOf(document, '/word/settings.xml')).toContain('<w:noLineBreaksAfter w:lang="" w:val="("/>');
  const drawn = { ...document, backgroundFill: { type: 'pattern', preset: 'zigZag', foreground: { rgb: 'FF0000' }, background: { rgb: '0000FF' } } } as const;
  expect(partOf(drawn, '/word/document.xml')).toContain('<w:background><v:background');
});

test('settings', () => {
  const settings: Settings = {
    zoom: 1.2, evenAndOddHeaders: true, mirrorMargins: true, trackChanges: true, defaultTabSize: 35.4, hyphenation: { auto: true, zone: 21.25, consecutive: 2, caps: false },
    protection: { type: 'forms', enforced: true }, themeLanguages: { latin: 'de-DE', eastAsian: 'ja-JP' }, decimalSymbol: ',', listSeparator: ';', characterSpacing: 'punctuation',
    lineBreakRules: { language: 'ja-JP', notAtStart: '!%', strict: true }, variables: { 'Two lines': 'a\r\nb', Looks: 'like _x0041_' }, compatibility: { compatibilityMode: '14', useFELayout: true },
  };
  expect(again({ settings }).settings).toEqual(settings);
});

test('the legacy Word 97–2003 UI flag becomes a standard compatibility setting unless a mode is already specified', () => {
  const mode = (value: string): string => `<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${value}"/>`;
  for (const [flag, given, expected] of [['', '', '11'], [' w:val="0"', '', '15'], ['', mode('14'), '14'], [' w:val="0"', mode('14'), '14']] as const) {
    const settings = `<w:settings><w:compat><w:useFELayout/>${given}</w:compat><w:uiCompat97To2003${flag}/></w:settings>`;
    const doc = documentOf(P, { settings }), xml = partOf(doc, '/word/settings.xml');
    expect(doc.settings.compatibility).toEqual({ useFELayout: true, compatibilityMode: expected });
    expect(xml).not.toContain('uiCompat97To2003');
    expect(xml).toContain(mode(expected));
  }
});

test('a file without settings gets none', () => {
  expect(partOf(documentOf(P), '/word/settings.xml')).toBe('');
  expect(partOf(documentOf(P, { settings: '<w:settings><w:defaultTabStop w:val="480"/></w:settings>' }), '/word/settings.xml')).toContain('"480"');
});

test('settings that nothing here knows of stay, but not the numbers of who edited when', () => {
  const document = documentOf(P, { settings: '<w:settings><w:savePreviewPicture/><w:rsids><w:rsidRoot w:val="00AA"/></w:rsids><w15:chartTrackingRefBased/></w:settings>' });
  expect(partOf(document, '/word/settings.xml')).toMatch(/<w:savePreviewPicture\/>.*<w15:chartTrackingRefBased\/>/);
  expect(partOf(document, '/word/settings.xml')).not.toContain('rsid');
});

test('fonts in the file are scrambled there, and plain in the document', () => {
  const data = new Uint8Array(40).fill(7);
  data.set([0, 1, 0, 0]);
  const document = createDocument('x', { fonts: { Mine: { family: 'swiss', pitch: 'variable', panose: '020B0604020202020204', embedded: { bold: 'mine.ttf' } } }, media: { 'mine.ttf': { type: 'font/ttf', data } } });
  const file = written(document), part = file.names.find((name) => name.startsWith('/word/fonts/'))!;
  expect([file.data(part)!.slice(0, 32), file.data(part)!.slice(32)]).not.toContainEqual(data.slice(0, 32));
  expect(file.data(part)!.slice(32)).toEqual(data.slice(32));
  const { fonts, media } = readPackage(file);
  expect(fonts!['Mine']).toMatchObject({ family: 'swiss', pitch: 'variable' });
  expect(media[fonts!['Mine']!.embedded!.bold!]).toMatchObject({ type: 'font/ttf', data });
});

test('parts that nothing here knows of stay, with what they lead to', () => {
  const document = documentOf(P, { customXml: '<data/>', glossaryDocument: '<w:glossaryDocument/>' });
  expect(written(document).names).toEqual(expect.arrayContaining(['/word/customXml.xml', '/word/glossaryDocument.xml']));
});

test('damaged optional Word XML stays in the model and is reported and skipped on saving', () => { // LIBREOFFICE-DBDAZAEC.docx
  const file = fileOf('<w:p><w:r><w:t>body</w:t></w:r></w:p>', { customXml: '<data/>' });
  const type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
  file.set('/word/web.xml', `${type}webSettings+xml`, '<w:webSettings><w:browser"/></w:webSettings>');
  file.relate(MAIN, 'webSettings', '/word/web.xml');
  file.set('/word/entries.xml', `${type}document.glossary+xml`, '<w:glossaryDocument><w:docPart name="broken"attr"/></w:glossaryDocument>');
  file.relate(MAIN, 'glossaryDocument', '/word/entries.xml');
  const document = readPackage(file), warnings: string[] = [];
  const out = writePackage(document, { type: file.type(MAIN), macros: false, onWarning: ({ where }) => warnings.push(where ?? '') });
  expect(warnings.sort()).toEqual(['/word/entries.xml', '/word/web.xml']);
  expect(out.related(MAIN, 'webSettings')).toBeUndefined();
  expect(out.related(MAIN, 'glossaryDocument')).toBeUndefined();
  expect(out.related(MAIN, 'customXml')).toBe('/word/customXml.xml');
  expect(plainText(readPackage(out).body)).toBe('body');
  expect(document.kept?.parts['/word/web.xml']?.data).toEqual(file.data('/word/web.xml'));
});

test('a control with missing data keeps its preview while working controls and their data survive', () => {
  const file = fileOf('<w:p><w:r>' + [1, 2].map((id) => `<w:object><v:shape id="O${id}" style="width:10pt;height:5pt" o:ole="">`
    + `<v:imagedata r:id="image1"/></v:shape><w:control r:id="control${id}" w:name="Box${id}" w:shapeid="O${id}"/></w:object>`).join('') + '</w:r></w:p>', { image1: new Uint8Array([1]) });
  for (const id of [1, 2]) {
    const path = `/word/activeX${id}.xml`;
    file.set(path, 'application/vnd.ms-office.activeX+xml', '<ax:ocx xmlns:ax="http://schemas.microsoft.com/office/2006/activeX" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/>');
    file.relate(MAIN, 'control', path, { id: `control${id}` });
    file.relate(path, 'activeXControlBinary', `/word/data${id}.bin`);
  }
  file.set('/word/data2.bin', 'application/vnd.ms-office.activeX', new Uint8Array([2]));
  const document = readPackage(file), out = written(document), body = partOf(document, MAIN);
  expect(out.has('/word/activeX1.xml')).toBe(false);
  expect(body).toContain('<pic:pic>');
  expect(body).toContain('w:name="Box2"');
  expect(out.related('/word/activeX2.xml', 'activeXControlBinary')).toBe('/word/data2.bin');
  expect(out.data('/word/data2.bin')).toEqual(new Uint8Array([2]));
});

test('custom XML in the usual places of the document and styles keeps its relationships on saving', () => {
  const source = fileOf('<w:p><w:r><w:t>body</w:t></w:r></w:p>'), file = new Package(), main = '/other/main.xml', props = '/word/Styles.xml';
  file.set(main, source.type(MAIN), source.data(MAIN)!);
  file.relate('', 'officeDocument', main);
  file.set(MAIN, 'application/xml', '<data>kept</data>');
  file.relate(main, 'customXml', MAIN);
  file.set(props, 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml', '<ds:datastoreItem xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"/>');
  file.relate(MAIN, 'customXmlProps', props);
  file.relate(props, 'backToDocument', main, { uri: 'https://example.org/backToDocument' });
  const save = (file: Package) => Package.read(written(readPackage(file)).write()), once = save(file);
  for (const saved of [once, save(once)]) {
    const data = saved.related(MAIN, 'customXml')!;
    expect(data).not.toBe(MAIN);
    expect(saved.data(data)).toEqual(file.data(MAIN));
    const properties = saved.related(data, 'customXmlProps')!;
    expect(saved.data(properties)).toEqual(file.data(props));
    expect(saved.related(properties, 'backToDocument')).toBe(MAIN);
    expect(saved.xml(props)?.name).toBe('w:styles');
    expect(plainText(readPackage(saved).body)).toBe('body');
  }
});

test('the sources of citations, and their style', () => {
  const bibliography: Bibliography = {
    style: 'MLA',
    sources: [
      { tag: 'Kra06', type: 'Book', people: { author: [{ last: 'Kramer', first: 'James', middle: 'D' }], producer: [{ last: 'Chen' }] }, title: 'Bibliographies', year: '2006', url: 'http://example.com', doi: '10.1/2' },
      { tag: 'ABC', type: 'Patent', people: { author: 'ABC' }, kind: 'utility', language: 'en-US', extra: '<b:More>1</b:More>' },
    ],
  };
  expect(again({ bibliography }).bibliography).toEqual(bibliography);
  const other: Bibliography = { style: { name: 'GB7714', file: '\\GB.XSL' }, sources: [] };
  expect(again({ bibliography: other }).bibliography).toEqual(other);
});

test('what reads drawings is loaded where there are any, whoever has them', async () => {
  const has = async (...file: Parameters<typeof fileOf>): Promise<boolean> => (await drawingsOf(fileOf(...file))) !== undefined;
  expect(await has('<w:p><w:r><w:t>a drawing, a w:pict and an object</w:t></w:r></w:p>', { styles: '<w:styles><w:pict/></w:styles>' })).toBe(false);
  expect(await has('<w:p><w:r><w:drawing/></w:r></w:p>')).toBe(true);
  for (const [type, root] of [['header', 'hdr'], ['footer', 'ftr'], ['footnotes', 'footnotes'], ['endnotes', 'endnotes'], ['comments', 'comments']] as const) {
    expect(await has('<w:p/>', { [type]: `<w:${root}><w:p><w:r><w:pict/></w:r></w:p></w:${root}>` })).toBe(true);
  }
  const ground = (inside: string): Package => {
    const file = fileOf('<w:p/>');
    file.set(MAIN, file.type(MAIN), `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml">${inside}<w:body><w:p/></w:body></w:document>`);
    return file;
  };
  expect(await drawingsOf(ground('<w:background w:color="FF0000"/>'))).toBeUndefined();
  expect(await drawingsOf(ground('<w:background w:color="FF0000">\n<v:background><v:fill/></v:background></w:background>'))).toBeDefined();
});

test('the room of a number from before Word 97', () => {
  const file = (legacy: string) => documentOf('<w:p/>', { numbering: `<w:numbering><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/>${legacy}</w:lvl></w:abstractNum></w:numbering>` });
  const document = file('<w:legacy w:legacy="1" w:legacySpace="120" w:legacyIndent="360"/>');
  expect(document.listDefinitions['0']!.levels[0]!.room).toEqual({ width: 18, distance: 6 });
  expect(partOf(document, '/word/numbering.xml')).toContain('<w:legacy w:legacy="1" w:legacySpace="120" w:legacyIndent="360"/>');
  expect(file('<w:legacy w:legacy="0" w:legacyIndent="360"/>').listDefinitions['0']!.levels[0]).not.toHaveProperty('room');
});
