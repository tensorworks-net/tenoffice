import assert from 'node:assert/strict';
import { resolveColor, toHex } from '../../src/core/color.ts';
import type { Scene } from '../../src/core/paint/scene.ts';
import { isParagraph, plainText, type Paragraph, type RichText } from '../../src/core/text/text.ts';
import type { WordDocument, WordEmbed } from '../../src/word/model.ts';
import { labelsOf, resolveCharacter, resolveParagraph, resolveTable } from '../../src/word/resolve/index.ts';
import { allSections, besideLines } from '../../src/word/sections.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

// Line numbers refer to Writer's tests at the revision of the files in the corpus.
const upstream = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';
type Case = Example<WordDocument>;
function sample(suite: string, line: number, file: string, title: string, check: Case['check']): Case {
  const folder = `sw/qa/extras/${suite.replace(/\d+$/, '')}`;
  return {
    file: `libreoffice/${folder}/data/${file}`, issue: file.replace(/^(tdf|fdo)(\d+).*/, '$1#$2'),
    source: `${upstream}${folder}/${suite}.cxx#L${line}`, title, check, office: !file.endsWith('.docx'),
  };
}

function items<T extends WordEmbed['type']>(doc: WordDocument, type: T) {
  return [...embedsIn(doc.body)].map(({ embed }) => embed).filter((embed): embed is WordEmbed & { type: T } => embed.type === type);
}

function paragraph(text: RichText, index = 0): Paragraph {
  const block = text.blocks.filter(isParagraph)[index];
  assert.ok(block, `Missing paragraph ${index + 1}`);
  return block;
}

function sizes(doc: WordDocument, text: RichText) {
  const p = paragraph(text), resolved = resolveParagraph(doc, p.props);
  return p.content.filter((run) => run.text).map((run) => resolveCharacter(doc, run.props, resolved).size);
}

const pagesOf = (count: number): Case['check'] => async (_, _stage, pages) => assert.equal((await pages()).length, count);
const displayed = (scene: Scene): string => scene.map((item) => item.type === 'text' ? item.text : item.type === 'group' ? displayed(item.items) : '').join('');

const cachedChart: Case['check'] = (doc, stage) => {
  const { drawing } = items(doc, 'drawing')[0]!;
  assert.equal(drawing.type, 'chart');
  assert.ok(drawing.chart.series[0]?.values?.values?.length);
  if (stage !== 'read') assert.equal(drawing.chart.workbook, undefined);
};

function pageHyphens(file: string, line: number, allow: boolean, pages?: number): Case {
  const title = (allow ? 'Allow' : 'Prevent') + ' a split word at the page break';
  return sample('ooxmlexport23', line, 'tdf160518_' + file, title, async (doc, stage, layout) => {
    assert.equal(doc.settings.hyphenation?.auto, true);
    assert.equal(doc.settings.compatibility.useWord2013TrackBottomHyphenation, '1');
    assert.equal(doc.settings.compatibility.allowHyphenationAtTrackBottom, allow ? '1' : undefined);
    if (pages) await pagesOf(pages)(doc, stage, layout);
  });
}

export const word: readonly Example<WordDocument>[] = [
  {
    file: 'libreoffice/chart2/qa/extras/data/odt/testEmptyCharts.odt', issue: 'testEmptyCharts', office: true,
    source: upstream + 'chart2/qa/extras/chart2export3.cxx#L739-L761',
    title: 'Keep all five empty plots, including the stock chart, without inventing data',
    check(doc) {
      const charts = items(doc, 'drawing').map(({ drawing }) => {
        assert.equal(drawing.type, 'chart');
        assert.equal(drawing.chart.series.length, 0);
        return drawing.chart.plots.map(({ type }) => type);
      });
      assert.deepEqual(charts, [['bar'], ['area'], ['bubble'], ['line'], ['stock']]);
    },
  },
  sample('ooxmlexport7', 717, 'fdo76101.docx', 'Bound the number of exported styles to what Word can open', (doc, stage) => {
    assert.equal(Object.keys(doc.styles).length, stage === 'read' ? 4091 : 4079);
    assert.equal(doc.styles['Normal']?.default, true);
  }),
  {
    ...sample('ooxmlexport21', 1143, 'too_many_styles.odt', 'Keep all ODT styles and respect the Word style limit on conversion', (doc, stage) => {
      assert.equal(Object.keys(doc.styles).length, stage === 'office' ? 4079 : 8529);
      assert.equal(doc.styles['Standard']?.default, true);
    }),
    issue: 'tdf#162370',
  },
  sample('uiwriter3', 2153, 'tdf134253.odt', 'Keep both tables, including the merged cell across 100 grid columns', (doc) => {
    const tables = items(doc, 'table');
    assert.deepEqual(tables.map((t) => [t.columns.length, t.rows.length, t.rows[0]!.cells[0]!.props.span]), [[100, 280, 100], [9, 27, 9]]);
    assert.equal(Math.max(...tables[0]!.rows.map((row) => row.cells.length)), 14);
  }),
  ...(['height', 'width'] as const).map((dimension, i): Case => ({
    file: `libreoffice/sw/qa/core/text/data/line-${dimension}.fodt`, issue: 'Writer inline image', office: true,
    source: upstream + 'sw/qa/core/text/text.cxx#L' + (i ? 647 : 631),
    title: `The inline image ${dimension} exceeds 65536 twips without wrapping`,
    check(doc) {
      const [image] = items(doc, 'drawing');
      assert.ok(image?.drawing.frame && image.drawing.frame[dimension] * 20 > 65536);
      assert.equal(image.anchor, undefined);
    },
  })),
  pageHyphens('useWord2013TrackBottomHyphenation.docx', 587, false, 3),
  pageHyphens('allowHyphenationAtTrackBottom.docx', 597, true, 2),
  pageHyphens('page_in_default_paragraph_style.fodt', 641, false),
  pageHyphens('auto_in_default_paragraph_style.fodt', 654, true),
  pageHyphens('page_in_text_body_style.fodt', 668, false),
  pageHyphens('auto_in_text_body_style.fodt', 681, true),
  {
    file: 'libreoffice/vcl/qa/cppunit/pdfexport/data/LinkWithRuby.fodt',
    source: upstream + 'vcl/qa/cppunit/pdfexport/pdfexport.cxx#L3079', issue: 'Writer PDF export', office: true,
    title: 'One link covers the ruby annotation and the surrounding text',
    check(doc) {
      const runs = paragraph(doc.body).content;
      assert.deepEqual(runs.map((run) => run.text ?? run.embed?.type), ['before ', 'ruby', ' after']);
      for (const run of runs) assert.equal(run.props.link?.url, 'https://www.example.com/');
      const [ruby] = items(doc, 'ruby');
      assert.ok(ruby);
      assert.deepEqual([plainText(ruby.base), plainText(ruby.text)], ['base', 'ruby']);
    },
  },
  {
    file: 'libreoffice/svx/qa/unit/data/tdf145700_3D_FirstLightHarsh.doc', issue: 'tdf#145700', office: true,
    source: 'https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oi29500/e7017520-06b4-438f-97d2-3e49f247ca9f',
    title: 'Custom landscape dimensions survive when the printer code is outside Word XML limits',
    check({ section }, stage) {
      assert.deepEqual([section.width, section.height, section.landscape], [283.5, 198.45, true]);
      assert.equal(section.paper, stage === 'office' ? undefined : 281);
    },
  },
  // Binary Word
  sample('ww8export', 273, 'fdo36868.doc', 'The first subitem of item 2 uses the current parent number', (doc) => {
    assert.equal(labelsOf(doc, doc.body).paragraphs.get(2)?.text, '2.1');
  }),
  sample('ww8export3', 372, 'fdo53985.doc', 'A protected form retains all five tables and leaves the fourth section editable', (doc) => {
    assert.equal(items(doc, 'table').length, 5);
    assert.equal(doc.settings.protection?.type, 'forms');
    assert.equal(doc.settings.protection?.enforced, true);
    const sections = allSections(doc);
    assert.equal(sections.length, 5);
    assert.notEqual(sections[0]!.formProtected, false);
    assert.equal(sections[3]!.formProtected, false);
  }),
  sample('ww8export', 929, 'fdo56513.doc', 'The second section uses its first-page header once and then its regular header', async (_, _stage, pages) => {
    const first = (await pages()).slice(0, 3).map(({ scene }) => displayed(scene));
    assert.match(first[0]!, /^This is the header of the first section/);
    assert.match(first[1]!, /^This is the first page header of the second section/);
    assert.match(first[2]!, /^This is the non-first-page header of the second section/);
  }),
  sample('ww8export', 1044, 'fdo59530.doc', 'Comment range markers enclose bbb and retain the reviewer initials', (doc) => {
    const p = paragraph(doc.body);
    assert.deepEqual(p.content.map(({ text, embed }) => text ?? embed!.type), ['aaa ', 'commentStart', 'bbb', 'commentEnd', ' ccc']);
    const comment = items(doc, 'commentStart')[0]!;
    assert.equal(doc.comments[comment.id]?.initials, 'M');
  }),
  sample('ww8export', 589, 'fdo68963.doc', 'The table displays Topic 1 and the cross-references resolve', async (doc, _stage, pages) => {
    assert.equal(plainText(items(doc, 'table')[0]!.rows[1]!.cells[0]!.content), 'Topic 1');
    const bookmarks = new Set(items(doc, 'bookmarkStart').map((item) => item.name));
    const refs = items(doc, 'fieldStart').flatMap(({ instruction }) => instruction.trim().match(/^(?:PAGE)?REF\s+(\S+)/i)?.[1] ?? []);
    assert.equal(refs.length, 12);
    assert.equal(new Set(refs).size, 8);
    for (const ref of refs) assert.ok(bookmarks.has(ref), 'Missing bookmark ' + ref);
    const text = (await pages()).map(({ scene }) => displayed(scene)).join('\n');
    assert.match(text, /Topic 1/);
    assert.doesNotMatch(text, /Reference source not found/i);
  }),
  sample('ww8export', 484, 'fdo77844.doc', 'A hidden first-page header in section one becomes visible in section two', async (doc, _stage, pages) => {
    const [one, two] = allSections(doc);
    assert.notEqual(one!.firstPageDiffers, true);
    assert.equal(two!.firstPageDiffers, true);
    const first = (await pages()).slice(0, 2).map(({ scene }) => displayed(scene));
    assert.doesNotMatch(first[0]!, /This is a first page header which should be hidden/);
    assert.match(first[1]!, /^This is a first page header/);
  }),
  sample('ww8export', 539, 'fdo81102.doc', 'The odd-page header does not appear on the even page', async (doc, _stage, pages) => {
    assert.equal(doc.settings.evenAndOddHeaders, true);
    const first = (await pages()).slice(0, 2).map(({ scene }) => displayed(scene));
    assert.match(first[0]!, /This is the odd-page header/);
    assert.doesNotMatch(first[1]!, /This is the odd-page header/);
  }),
  sample('ww8export2', 141, 'tdf49102_mergedCellNumbering.doc', 'The fourth physical row has list number 2 after the three-row merged cell', (doc) => {
    const rows = labelsOf(doc, doc.body).tables.get(0)!;
    assert.equal(rows[3]![0]?.paragraphs.get(0)?.text, '2.');
  }),
  sample('ww8export2', 80, 'tdf55528_relativeTableWidth.doc', 'The table stays at 98 percent of available width', (doc) => {
    assert.deepEqual(items(doc, 'table')[0]!.props.width, { percent: 0.98 });
  }),
  sample('ww8export', 1337, 'tdf56321_flipImage_both.doc', 'The picture keeps its horizontal and vertical flips', (doc) => {
    const { drawing } = items(doc, 'drawing')[0]!;
    assert.equal(drawing.type, 'picture');
    assert.equal(drawing.frame?.flipH, true);
    assert.equal(drawing.frame?.flipV, true);
  }),
  sample('ww8export4', 635, 'tdf56738.doc', 'Accented Portuguese letters in the second comment survive the font change', (doc) => {
    const comments = Object.values(doc.comments).map(({ content }) => plainText(content));
    assert.ok(comments.some((text) => text.startsWith('Não sei se é relevante') && text.includes('médico atende muito parto na água')));
  }),
  sample('ww8export2', 69, 'tdf60378_mergedBorders.doc', 'Cell B2 retains its right border between vertically merged cells', (doc) => {
    const b2 = items(doc, 'table')[0]!.rows[1]!.cells[1]!;
    assert.ok((b2.props.borders?.end?.width ?? 0) > 0);
  }),
  sample('ww8export3', 738, 'tdf81705_outlineLevel.doc', 'Direct formatting resets C to body text while D inherits outline level one', (doc) => {
    const levels = [2, 3].map((index) => resolveParagraph(doc, paragraph(doc.body, index).props).props.outlineLevel);
    assert.deepEqual(levels, [9, 0]);
  }),
  sample('ww8import', 270, 'tdf160301.doc', 'DOCVARIABLE shows the value of FullName and keeps the variable available', (doc) => {
    assert.match(items(doc, 'fieldStart')[0]!.instruction, /^DOCVARIABLE\s+FullName\b/i);
    assert.equal(doc.settings.variables?.['FullName'], 'Jeff Smith');
    assert.match(plainText(doc.body), /First: Jeff Smith/);
  }),
  sample('ww8export3', 295, 'tdf120003.doc', 'The hyperlink on the picture keeps its full HTTPS scheme', (doc) => {
    assert.equal(items(doc, 'drawing')[0]!.drawing.link?.url, 'https://www.libreoffice.org/');
  }),
  sample('ww8export3', 304, 'tdf79553_lineNumbers.doc', 'Automatic line numbering leaves space between the numbers and the text', (doc) => {
    assert.ok(doc.section.lineNumbers);
    assert.ok(besideLines(doc.section, doc.settings) > 0);
  }),
  sample('ww8export3', 338, 'tdf122429_header.doc', 'The first page of the request form uses its own header', (doc) => {
    const id = doc.section.headers?.first;
    assert.equal(doc.section.firstPageDiffers, true);
    assert.ok(id && doc.headers[id]);
  }),
  sample('ww8export3', 357, 'tdf139495_tinyHeader.doc', 'A short fixed header allows the body to start above it', async (doc, _stage, pages) => {
    assert.ok(doc.section.marginTop < 0);
    const count = (await pages()).length;
    assert.ok(count > 0 && count < 3, `Expected one or two pages, got ${count}`);
  }),
  sample('ww8export3', 391, 'tdf73056_cellMargins.doc', 'Cell B4 retains its bottom padding after earlier overrides in the row', (doc) => {
    const cell = items(doc, 'table')[0]!.rows[3]!.cells[1]!;
    assert.equal(Math.round(cell.props.margins!.bottom! * 2540 / 72), 101); // hundredths of a millimetre
  }),
  sample('ww8export3', 579, 'tdf116194.doc', 'The first run retains its dark red text color', (doc) => {
    const p = paragraph(doc.body), props = resolveCharacter(doc, p.content[0]!.props, resolveParagraph(doc, p.props));
    assert.equal(toHex(resolveColor(props.color!, { theme: doc.theme.colors })), 'C00000');
  }),
  sample('ww8export4', 118, 'tdf151548_formFieldMacros.doc', 'Form field names stay attached to the two checkboxes, text field and dropdown', (doc) => {
    const forms = items(doc, 'fieldStart').flatMap((field) => field.form ? [[field.form.type, field.form.name]] : []);
    assert.deepEqual(forms, [['checkbox', 'Check1'], ['checkbox', 'Check2'], ['text', 'Text1'], ['dropdown', 'Dropdown1']]);
  }),
  sample('ww8export4', 129, 'tdf141649_conditionalText.doc', 'The editable IF field keeps Word’s cached text until manual refresh', (doc) => {
    // Writer evaluates the condition. The upstream test separately describes what Word shows before F9.
    assert.match(items(doc, 'fieldStart')[0]!.instruction, /^IF\s+1\s*=\s*1\s+"trueResult"/);
    assert.equal(plainText(doc.body), 'manual refresh with F9');
  }),
  sample('ww8export4', 308, 'tdf90408.doc', 'The 16 point checkbox leaves the following text at 12 points', (doc) => {
    assert.deepEqual(sizes(doc, doc.body).slice(0, 2), [16, 12]);
  }),
  sample('ww8export4', 316, 'tdf90408B.doc', 'In table cell A1 the 28 point checkbox leaves its Greek label at 10 points', (doc) => {
    const cell = items(doc, 'table')[0]!.rows[0]!.cells[0]!;
    assert.deepEqual(sizes(doc, cell.content).slice(0, 2), [28, 10]);
  }),
  sample('ww8export4', 333, 'tdf155465_paraAdjustDistribute.doc', 'Distributed alignment stretches the final line only in the first paragraph', (doc) => {
    const alignment = (index: number) => resolveParagraph(doc, paragraph(doc.body, index).props).props.align;
    assert.deepEqual([alignment(0), alignment(1)], ['distribute', 'justify']);
  }),

  // Rich Text Format
  sample('rtfexport2', 402, 'fdo39053.rtf', 'The binary picture appears once as an inline image', (doc) => {
    const drawings = items(doc, 'drawing');
    assert.equal(drawings.length, 1);
    assert.equal(drawings[0]!.drawing.type, 'picture');
    assert.equal(drawings[0]!.anchor, undefined);
  }),
  sample('rtfexport2', 123, 'fdo42465.rtf', 'The accented vowel in the short Central European text decodes correctly', (doc) => {
    assert.equal(plainText(doc.body), 'kód');
  }),
  sample('rtfexport2', 148, 'fdo45187.rtf', 'The two shapes stay anchored to different paragraphs', (doc) => {
    const anchors = doc.body.blocks.filter(isParagraph).filter((p) => p.content.some(({ embed }) => embed?.type === 'drawing'));
    assert.equal(anchors.length, 2);
    assert.equal(items(doc, 'drawing').length, 2);
  }),
  sample('rtfexport2', 340, 'fdo45394.rtf', 'The Cyrillic header and the table below it survive', (doc) => {
    assert.equal(plainText(doc.headers[doc.section.headers!.default!]!), 'ПК РИК');
    assert.equal(items(doc, 'table').length, 1);
  }),
  sample('rtfexport2', 114, 'fdo45543.rtf', 'The Japanese phrase is decoded in full', (doc) => {
    assert.equal(plainText(doc.body), 'この文書は');
  }),
  sample('rtfexport2', 269, 'fdo47326.rtf', 'Superscript leaves the registered mark and all following text intact', (doc) => {
    assert.equal(plainText(doc.body), 'Windows®XP: Cartes:');
  }),
  sample('rtfexport2', 478, 'fdo48193.rtf', 'A page number between two words displays inline', async (doc, _stage, pages) => {
    assert.match(items(doc, 'fieldStart')[0]!.instruction, /^PAGE\b/);
    assert.equal(displayed((await pages())[0]!.scene), 'foo1bar');
  }),
  sample('rtfexport2', 591, 'fdo49501.rtf', 'The landscape page retains 567 twips on all sides', (doc) => {
    const s = doc.section;
    assert.equal(s.landscape, true);
    assert.deepEqual([s.marginTop, s.marginRight, s.marginBottom, s.marginLeft].map((n) => Math.round(n * 20)), [567, 567, 567, 567]);
  }),
  sample('rtfimport', 829, 'fdo67365.rtf', 'The table has four rows and the first cell in row three is wider', (doc) => {
    const table = items(doc, 'table')[0]!;
    assert.equal(table.rows.length, 4);
    const [a, b] = table.rows[2]!.cells.map(({ props }) => props.width);
    assert.ok(typeof a === 'number' && typeof b === 'number');
    assert.equal(Math.round(1000 * a / (a + b)), 529);
  }),
  sample('rtfexport2', 256, 'fdo79384.rtf', 'The Cyrillic list example retains its final uppercase letter', (doc) => {
    assert.equal(plainText(doc.body), 'Маркеры спискамЫ');
  }),
  sample('rtfexport2', 319, 'fdo81892.rtf', 'A page break keeps both the Performance heading and its table centered', (doc) => {
    assert.equal(items(doc, 'table')[0]!.props.align, 'center');
    const heading = doc.body.blocks.filter(isParagraph).find((p) => plainText({ blocks: [p] }).includes('Performance'));
    assert.ok(heading);
    assert.equal(resolveParagraph(doc, heading.props).props.align, 'center');
  }),
  sample('rtfexport5', 612, 'fdo94835.rtf', 'The report retains both polygons alongside its other drawings and text frames', (doc) => {
    const frames = doc.body.blocks.filter(isParagraph).filter((p) => p.props.frame);
    const drawings = items(doc, 'drawing');
    assert.equal(frames.length + drawings.length, 19);
    assert.equal(drawings.filter(({ drawing }) => drawing.type === 'shape' && drawing.geometry && 'custom' in drawing.geometry).length, 2);
  }),
  sample('rtfimport', 164, 'tdf117246.rtf', 'Both page breaks survive nested RTF groups', async (doc, _stage, pages) => {
    assert.equal((await pages()).length, 3);
    assert.deepEqual(plainText(doc.body).split('\f').map((piece) => piece.trim()), ['Page 1', 'Page 2', 'Page 3']);
  }),
  sample('rtfimport', 171, 'tdf108943.rtf', 'The first list level has its own half-inch tab stop', (doc) => {
    const level = Object.values(doc.listDefinitions)[0]!.levels[0]!;
    assert.equal(level.paragraph?.tabs?.[0]?.at, 36);
  }),
  sample('rtfimport', 246, 'tdf115715.rtf', 'The second paragraph has a half-inch hanging indent', (doc) => {
    assert.equal(resolveParagraph(doc, paragraph(doc.body, 1).props).props.indentFirst, -36);
  }),
  sample('rtfimport', 255, 'tdf81943.rtf', 'The background picture stays behind the text', (doc) => {
    assert.equal(items(doc, 'drawing')[0]!.anchor?.behind, true);
  }),
  sample('rtfimport', 262, 'tdf115155.rtf', 'The inner list starts one inch from the margin', (doc) => {
    const second = resolveParagraph(doc, paragraph(doc.body, 1).props).props;
    assert.ok(second.list);
    assert.equal(second.indentStart, 72);
  }),
  sample('rtfimport', 459, 'tdf122430.rtf', 'The letter A retains the 18 point run size', (doc) => {
    assert.equal(plainText(doc.body), 'A');
    assert.equal(sizes(doc, doc.body)[0], 18);
  }),
  sample('rtfimport', 621, 'tdf84684.rtf', 'The rectangle stays below the pie in the shape group', (doc) => {
    const group = items(doc, 'drawing')[0]!.drawing;
    assert.equal(group.type, 'group');
    assert.deepEqual(group.children.map((shape) => shape.name), ['Rectangle 1', 'Pie 2']);
  }),

  // Word reports a damaged document if a chart is empty or links to a missing or zero-byte workbook.
  sample('ooxmlexport10', 758, 'tdf143269_zeroSizeEmbeddings.docx', 'A chart with an empty embedded workbook keeps its cached values without linking the workbook', cachedChart),
  sample('ooxmlexport10', 769, 'tdf143269_missingEmbeddings.odt', 'A chart with a missing workbook exports its cached values without the broken link', cachedChart),
  sample('ooxmlexport10', 781, 'tdf143269_emptyChart.odt', 'A truncated embedded chart retains its preview without producing an empty Word chart', (doc) => {
    const drawings = items(doc, 'drawing').map(({ drawing }) => drawing);
    assert.ok(!drawings.some(({ type }) => type === 'chart'));
    assert.ok(drawings.some((drawing) => drawing.type === 'object' && drawing.image));
  }),

  // OpenDocument text exported to Word
  sample('ooxmlexport11', 89, 'tdf116436_rowFill.odt', 'A1 retains the yellow fill of its row', async (doc, _stage, pages) => {
    const table = items(doc, 'table')[0]!, a1 = resolveTable(doc, table).rows[0]!.cells[0]!;
    assert.equal(toHex(resolveColor(a1.props.shading!.fill!, { theme: doc.theme.colors })), 'F8DF7C');
    assert.equal((await pages()).length, 1);
  }),
  sample('ooxmlexport15', 598, 'tdf133370_columnBreak.odt', 'A column break outside a multicolumn section adds no page', pagesOf(1)),
  sample('ooxmlexport15', 606, 'tdf134649_pageBreak.fodt', 'The page break between two tables survives conversion', async (doc, _stage, pages) => {
    assert.equal(items(doc, 'table').length, 2);
    assert.equal((await pages()).length, 2);
  }),
  sample('ooxmlexport15', 735, 'tdf132149_pgBreak2.odt', 'Following a different page style adds no fourth paragraph or page', async (doc, _stage, pages) => {
    assert.ok(doc.body.blocks.filter(isParagraph).length <= 3);
    assert.equal((await pages()).length, 3);
  }),
  sample('ooxmlexport15', 872, 'tdf135329_lostImage.odt', 'Both pictures anchored within one paragraph survive conversion', (doc) => {
    const pictures = items(doc, 'drawing').filter(({ drawing }) => drawing.type === 'picture');
    assert.equal(pictures.length, 2);
    assert.ok(pictures.every(({ anchor }) => anchor));
  }),
  sample('ooxmlexport15', 880, 'tdf136441_commentInFootnote.odt', 'A comment inside the footnote retains its range and text', (doc) => {
    const footnote = items(doc, 'footnote')[0]!;
    const marks = [...embedsIn(footnote.content)].map(({ embed }) => embed);
    const start = marks.find((mark) => mark.type === 'commentStart');
    assert.ok(start);
    assert.ok(marks.some((mark) => mark.type === 'commentEnd' && mark.id === start.id));
    assert.ok(plainText(doc.comments[start.id]!.content).trim());
  }),
  sample('ooxmlexport18', 532, 'tdf148834_lineNumbering.odt', 'Normal and Footer styles exclude their paragraphs from line numbering', (doc) => {
    for (const name of ['normal', 'footer']) {
      const style = Object.values(doc.styles).find((style) => style.name?.toLowerCase() === name);
      assert.equal(style?.paragraph?.suppressLineNumbers, true);
    }
  }),
  sample('ooxmlexport18', 725, 'tdf152636_lostPageBreak.odt', 'The page break around the table survives export to Word', pagesOf(2)),

  // WordprocessingML
  sample('ooxmlexport15', 658, 'tdf135343_columnSectionBreak_c12v3.docx', 'A next-column section changing from four columns to two starts a new page', async (doc, _stage, pages) => {
    assert.deepEqual(allSections(doc).map(({ columns }) => columns?.count), [4, 2]);
    assert.equal(doc.section.start, 'nextColumn');
    assert.equal((await pages()).length, 2);
  }),
  sample('ooxmlexport15', 680, 'tdf121669_equalColumns.docx', 'The three-column section has automatic column widths', (doc) => {
    assert.equal(doc.section.columns?.count, 3);
    assert.equal(doc.section.columns?.widths, undefined);
  }),
  sample('ooxmlexport18', 733, 'tdf152636_lostPageBreak2.docx', 'The page break in the three-column Word version survives reopening', pagesOf(2)),
  sample('ooxmlimport2', 129, 'tdf143476_lockedCanvas_twoShapes.docx', 'The locked canvas keeps both shapes in one group', (doc) => {
    const group = items(doc, 'drawing')[0]!.drawing;
    assert.equal(group.type, 'group');
    assert.equal(group.children.length, 2);
  }),
  sample('ooxmlimport2', 258, 'tdf108545_embeddedDocxIcon.docx', 'The embedded Word document displays as an icon', (doc) => {
    const object = items(doc, 'drawing')[0]!.drawing;
    assert.equal(object.type, 'object');
    assert.equal(object.icon, true);
  }),
  sample('ooxmlimport2', 265, 'tdf121203.docx', 'The British date control keeps its custom display text including the time', (doc) => {
    const control = items(doc, 'controlStart')[0]!;
    assert.equal(control.kind, 'date');
    assert.equal(control.date?.language, 'en-GB');
    assert.equal(control.date?.format, 'dd-MMM-yy');
    assert.equal(plainText(doc.body), '17-Oct-2018 09:00');
  }),
  sample('ooxmlimport2', 300, 'tdf109053.docx', 'The long table flows onto a second page', pagesOf(2)),
  sample('ooxmlimport2', 308, 'tdf121664.docx', 'Line numbering restarts on each page', (doc) => {
    const numbers = doc.section.lineNumbers;
    assert.ok(numbers);
    assert.equal(numbers.restart ?? 'page', 'page');
  }),
  sample('ooxmlimport2', 319, 'tdf108849.docx', 'Misplaced body section properties leave two paragraphs on two pages', async (doc, _stage, pages) => {
    assert.equal(doc.body.blocks.filter(isParagraph).length, 2);
    assert.equal((await pages()).length, 2);
  }),
  sample('ooxmlimport2', 329, 'tdf97038.docx', 'The picture Kep2 follows text inside its cell even with wrapping disabled', (doc) => {
    const shape = items(doc, 'drawing').find(({ drawing }) => drawing.name === 'Kep2');
    assert.ok(shape?.anchor);
    assert.notEqual(shape.anchor.inCell, false);
  }),
  sample('ooxmlimport2', 526, 'tdf111550.docx', 'An invalid nested table inside a paragraph takes its preceding text into its first cell', (doc) => {
    const [outer, inner] = items(doc, 'table');
    assert.equal(doc.body.blocks.length, 2);
    assert.equal(plainText(outer!.rows[0]!.cells[0]!.content), '[outer:A1]');
    assert.equal(outer!.rows[1]!.cells[0]!.content.blocks[0]!.type, 'table');
    assert.equal(plainText(inner!.rows[0]!.cells[0]!.content), '[outer:A2]\v[inner:A1]');
  }),
  sample('ooxmlexport19', 500, 'tdf90153.docx', 'The floating shape retains its vertical alignment to the text line', (doc) => {
    assert.equal(items(doc, 'drawing')[0]!.anchor?.y.relativeTo, 'line');
  }),
  sample('ooxmlexport19', 519, 'tdf93919.docx', 'The first paragraph inherits its half-inch left indent from numbering', (doc) => {
    const props = resolveParagraph(doc, paragraph(doc.body).props).props;
    assert.ok(props.list);
    assert.equal(props.indentStart, 36);
  }),
  sample('ooxmlexport19', 526, 'tdf91417.docx', 'The opening HYPERLINK field keeps its full URL', (doc) => {
    assert.match(items(doc, 'fieldStart')[0]!.instruction, /^HYPERLINK\s+"http:\/\/www\.google\.com\/"/i);
  }),
  sample('ooxmlexport19', 537, 'tdf90810short.docx', 'The first Cyrillic footnote retains all 89 characters', (doc) => {
    assert.equal(plainText(items(doc, 'footnote')[0]!.content).length, 89);
  }),
  sample('ooxmlexport19', 576, 'tdf78902.docx', 'Layout terminates with two pages', pagesOf(2)),
  sample('ooxmlexport19', 587, 'tdf92157.docx', 'Bookmarks around a zero-size graphic retain their distinct names', (doc) => {
    const names = items(doc, 'bookmarkStart').map(({ name }) => name);
    assert.ok(names.includes('referentiegegevens'));
    assert.ok(names.includes('referentiegegevens_bk'));
  }),
  sample('ooxmlexport19', 616, 'tdf94043.docx', 'The first two-column section retains a visible separator', (doc) => {
    assert.equal(allSections(doc).find(({ columns }) => columns?.count === 2)?.columns?.separator, true);
  }),
  sample('ooxmlexport20', 258, 'tdf119800.docx', 'A visible drawing stays visible when its paragraph mark is hidden', (doc) => {
    const p = paragraph(doc.body, 1), picture = p.content.find(({ embed }) => embed?.type === 'drawing');
    assert.equal(p.mark?.hidden, true);
    assert.ok(picture);
    assert.notEqual(resolveCharacter(doc, picture.props, resolveParagraph(doc, p.props)).hidden, true);
  }),
  sample('ooxmlexport20', 297, 'tdf164901.docx', 'A floating table survives the style separator inside it', (doc) => {
    const tables = doc.body.blocks.filter(({ type }) => type === 'table');
    assert.equal(tables.length, 1);
    assert.ok(items(doc, 'table')[0]!.props.floating);
  }),
  sample('ooxmlexport20', 525, 'tdf117297_tableStyle.docx', 'Table style gives cell B1 green text and one-and-a-half line spacing', (doc) => {
    const table = items(doc, 'table')[0]!, place = resolveTable(doc, table).rows[0]!.cells[1]!.place;
    const p = paragraph(table.rows[0]!.cells[1]!.content), resolved = resolveParagraph(doc, p.props, place);
    const run = resolveCharacter(doc, p.content[0]!.props, resolved);
    assert.equal(toHex(resolveColor(run.color!, { theme: doc.theme.colors })), '70AD47');
    assert.deepEqual(resolved.props.lineSpacing, { multiple: 1.5 });
  }),
  sample('ooxmlexport20', 572, 'tdf148035.docx', 'The rich text control keeps the underlined 36 point bold italic headline', (doc) => {
    assert.equal(items(doc, 'controlStart')[0]!.kind, 'richText');
    const { props } = paragraph(doc.body).content.find(({ text }) => text === 'headline')!;
    assert.deepEqual([props.size, props.sizeComplex, props.underline, props.bold, props.italic, props.italicComplex], [36, 36, 'single', true, true, true]);
  }),
  sample('ooxmlexport20', 731, 'tdf66398_permissions.docx', 'A read-only document preserves its editable range for everyone', (doc) => {
    assert.equal(doc.settings.protection?.type, 'readOnly');
    assert.equal(doc.settings.protection?.enforced, true);
    const start = items(doc, 'permissionStart')[0]!;
    assert.equal(start.group, 'everyone');
    assert.equal(items(doc, 'permissionEnd')[0]!.id, start.id);
  }),
  sample('ooxmlexport22', 199, 'tdf166201_simplePos.docx', 'A simple horizontal position is measured from the page edge', (doc) => {
    const x = items(doc, 'drawing')[0]!.anchor!.x;
    assert.equal(x.relativeTo, 'page');
    assert.equal(Math.round(x.offset! * 2540 / 72), 10478);
  }),
  sample('ooxmlexport22', 213, 'tdf166201_simplePosCM.docx', 'A simple vertical position in centimetres puts the image five centimetres down the page', (doc) => {
    const y = items(doc, 'drawing')[0]!.anchor!.y;
    assert.equal(y.relativeTo, 'page');
    assert.equal(Math.round(y.offset! * 2540 / 72), 5000);
  }),
  sample('ooxmlexport22', 407, 'tdf166553_paraStyleAfterBreak.docx', 'The column break stays inside the Subtitle paragraph with 75 points of space above', (doc) => {
    const p = paragraph(doc.body, 1), props = resolveParagraph(doc, p.props).props;
    assert.equal(props.style, 'Subtitle');
    assert.equal(props.spaceBefore, 75);
    assert.match(plainText({ blocks: [p] }), /split\x0e by a column break/);
  }),
];
