// Archived files that match the original issue attachments byte for byte (attachments.tsv).
// Some current tests use a shorter reproduction or a larger set of variations on the same problem.
import assert from 'node:assert/strict';
import { read, write, type WordDocument } from '../../src/index.ts';
import type { Scene } from '../../src/core/paint/scene.ts';
import { isParagraph, PAGE_BREAK, plainText, type Paragraph } from '../../src/core/text/text.ts';
import { surveyOf, textBetween } from '../../src/word/fields/survey.ts';
import type { ControlStart, Table } from '../../src/word/model.ts';
import { resolveCharacter, resolveParagraph, resolveTable } from '../../src/word/resolve/index.ts';
import { allSections } from '../../src/word/sections.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

const upstream = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sw/qa/extras/';
const oox = upstream + 'ooxmlexport/ooxmlexport', ww = upstream + 'ww8export/ww8export';
const data = (version = '', suite = 'ooxmlexport') => 'libreoffice' + (version && '-' + version) + '/sw/qa/extras/' + suite + '/data/';
const old = data('24.2.7.2'), binary = data('24.2.7.2', 'ww8export');
const tables = (doc: WordDocument) => doc.body.blocks.filter((block): block is Table => block.type === 'table');
const drawings = (doc: WordDocument) => [...embedsIn(doc.body)].flatMap(({ embed }) => embed.type === 'drawing' ? [embed] : []);
const paragraphs = (doc: WordDocument) => doc.body.blocks.filter(isParagraph);
const indents = (doc: WordDocument, paragraph: Paragraph) => {
  const { indentStart = 0, indentEnd = 0, indentFirst = 0 } = resolveParagraph(doc, paragraph.props).props;
  return [indentStart, indentEnd, indentFirst];
};
const inTable = (doc: WordDocument, column: number, paragraph: number) => {
  const table = tables(doc)[0]!, cell = table.rows[0]!.cells[column]!, block = cell.content.blocks[paragraph]!;
  assert.ok(isParagraph(block));
  return resolveParagraph(doc, block.props, resolveTable(doc, table).rows[0]!.cells[column]!.place).props;
};
const bound = (control: ControlStart | undefined, property: string) => {
  assert.equal(control?.binding?.store, '{9222E47B-A68B-4AEB-9855-21C912B9D3D2}');
  assert.equal(control.binding.path, '/ns0:properties[1]/documentManagement[1]/ns2:' + property + '[1]');
};
const landscape = (count: number): Example<WordDocument>['check'] => async (doc, _stage, pages) => {
  assert.equal(tables(doc).length, count);
  assert.deepEqual(allSections(doc).map((s) => s.landscape), [true, true, true]);
  assert.deepEqual((await pages()).map((p) => [p.width, p.height]), [[1224, 792], [1224, 792]]);
};
const widths = (scene: Scene): number[] => scene.flatMap((item) => {
  if (item.type === 'group') return widths(item.items);
  if (item.type !== 'path' || !item.fill) return [];
  const [start, end] = item.path;
  assert.ok(start?.[0] === 'M' && end?.[0] === 'L');
  return [Math.round((end[1] - start[1]) * 20)];
});
const margins: Example<WordDocument>['check'] = async (doc, _stage, pages) => {
  assert.equal(doc.settings.mirrorMargins, true);
  // Word 2021 PDF, generated equivalents with asymmetric margins. The two shapes swap order on page two.
  assert.deepEqual((await pages()).map((p) => widths(p.scene)), [[1440, 2552], [2552, 1440]]);
};

export const wordReleases: readonly Example<WordDocument>[] = [
  {
    file: data('7.2.7.2') + 'tdf132752.docx', issue: 'tdf#132752', source: oox + '16.cxx#L388-L393',
    title: 'The original Hinweis paragraph drops the hanging indent of its numbered ancestor',
    check(doc) { assert.deepEqual(indents(doc, paragraphs(doc)[0]!), [51.05, 28.35, 0]); },
  },
  {
    file: data() + 'tdf132752.docx', issue: 'tdf#132752', source: oox + '16.cxx#L388-L419',
    title: 'The expanded six-style test distinguishes cancelled numbering from inherited and direct indents',
    check(doc) {
      assert.deepEqual(paragraphs(doc).map((p) => indents(doc, p)), [
        [51.05, 28.35, 0], [51.05, 28.35, -17.85], [0, 167, 0],
        [51.05, 28.35, 117.85], [51.05, 28.35, -17.85], [101.05, 78.35, -67.85],
      ]);
    },
  },
  {
    file: data('7.0.6.2') + 'tdf133861_RelativeAnchorWidthFromInsideOutsideMargin.docx', issue: 'tdf#133861',
    source: oox + '3.cxx#L1238-L1253', title: 'Original rectangles scale from inside and outside margins on facing pages', check: margins,
  },
  {
    file: data() + 'tdf133861_RelativeAnchorWidthFromInsideOutsideMargin.docx', issue: 'tdf#133861',
    source: oox + '3.cxx#L1238-L1253', title: 'The revised drawing order still uses the two different margin widths', check: margins,
  },
  {
    file: data('4.3.7.2') + 'fdo79817.docx', issue: 'fdo#79817', source: oox + '5.cxx#L745-L752',
    title: 'Four bound table cells in the original form retain the SharePoint store and property paths',
    check(doc) {
      const rows = tables(doc)[0]!.rows;
      ['Responsible_x0020_Officer_x0020_Title', 'Responsible_x0020_Office', 'Issuance_x0020_Date', 'Effective_x0020_Date']
        .forEach((name, i) => bound(rows[i]!.cells[1]!.props.controls?.start?.[0], name));
    },
  },
  {
    file: data() + 'fdo79817.docx', issue: 'fdo#79817', source: oox + '5.cxx#L745-L752',
    title: 'The reduced form keeps the same officer property bound to an inline control',
    check(doc) {
      const [control] = [...embedsIn(doc.body)].flatMap(({ embed }) => embed.type === 'controlStart' ? [embed] : []);
      assert.ok(control && !control.block);
      bound(control, 'Responsible_x0020_Officer_x0020_Title');
    },
  },
  {
    file: data('5.4.7.2') + 'tdf96750_landscapeFollow.docx', issue: 'tdf#96750', source: oox + '4.cxx#L1236-L1240',
    title: 'The full original including two tables stays landscape through all three sections', check: landscape(2),
  },
  {
    file: data() + 'tdf96750_landscapeFollow.docx', issue: 'tdf#96750', source: oox + '4.cxx#L1236-L1240',
    title: 'The shorter test without tables also keeps the second page in landscape', check: landscape(0),
  },
  {
    file: old + 'fdo77727.docx', issue: 'fdo#77727', source: oox + '5.cxx#L518-L537',
    title: 'An inline shape and the following page break coexist in the first paragraph',
    async check(doc, _stage, pages) {
      assert.deepEqual(drawings(doc).map((e) => !!e.anchor), [false, true, true]);
      assert.ok(plainText(doc.body).includes(PAGE_BREAK + 'Combat'));
      assert.equal((await pages()).length, 2);
    },
  },
  {
    file: old + 'fdo77887.docx', issue: 'fdo#77887', source: oox + '5.cxx#L306-L321',
    title: 'A floating table is centered between the margins at a fixed page offset with equal side gaps',
    check(doc) {
      assert.deepEqual(tables(doc)[0]!.props.floating, {
        // Word stores one more twip than the actual offset ([MS-OI29500] 2.1.162).
        x: { relativeTo: 'margin', align: 'center' }, y: { relativeTo: 'page', offset: (2266 - 1) / 20 }, margin: { start: 141 / 20, end: 141 / 20 },
      });
    },
  },
  {
    file: old + 'fdo79822.docx', issue: 'fdo#79822', source: oox + '5.cxx#L726-L734',
    title: 'Word 2007 SmartArt keeps seven editable points and all four diagram parts',
    check(doc) {
      const drawing = drawings(doc)[0]?.drawing;
      assert.ok(drawing?.type === 'diagram');
      assert.equal(drawing.content?.points.length, 7);
      assert.deepEqual(Object.keys(drawing.parts).sort(), ['colors', 'data', 'layout', 'style']);
      for (const id of Object.values(drawing.parts)) assert.ok(doc.media[id]);
    },
  },
  {
    file: old + 'tdf119054.docx', issue: 'tdf#119054', source: oox + '6.cxx#L523-L534',
    title: 'The table heading takes its paragraph spacing from Heading 2 and single line spacing from the table',
    check(doc) {
      const p = inTable(doc, 0, 0);
      assert.deepEqual([p.spaceBefore ?? 0, p.spaceAfter, p.lineSpacing], [0, 18, { multiple: 1 }]);
    },
  },
  {
    file: old + 'tdf132514.docx', issue: 'tdf#132514', source: oox + '6.cxx#L545-L553',
    title: 'A separate table in the footer leaves body table paragraph spacing at zero',
    check(doc) {
      assert.ok(Object.values(doc.headers).some((story) => story.blocks.some((block) => block.type === 'table')));
      const p = inTable(doc, 1, 1);
      assert.deepEqual([p.spaceBefore ?? 0, p.spaceAfter ?? 0], [0, 0]);
    },
  },
  {
    file: data('7.6.7.2') + 'tdf83309.docx', issue: 'tdf#83309', source: oox + '14.cxx#L708-L726',
    title: 'The two-page signup sheet keeps both creation-date fields and their formatted values',
    async check(doc, _stage, pages) {
      const dates = surveyOf(doc).fields.filter(({ field }) => /^CREATEDATE\b/i.test(field.instruction.trim()));
      assert.deepEqual(dates.map(({ at, start, end }) => textBetween(at.text, start + 1, end)), ['8/31/14 10:26 AM', '8/31/14 10:26 AM']);
      assert.equal((await pages()).length, 2);
    },
  },
  {
    file: data('6.0.7.3', 'rtfexport') + 'tdf97035.rtf', issue: 'tdf#97035', office: true,
    source: upstream + 'rtfexport/rtfexport6.cxx#L516-L536',
    title: 'The second RTF row spans three grid columns to put its first separator at 23 percent',
    check(doc) {
      const t = tables(doc)[0]!, span = t.rows[1]!.cells[0]!.props.span;
      assert.equal(span, 3);
      const total = (widths: readonly number[]) => widths.reduce((sum, width) => sum + width, 0);
      assert.equal(Math.round(total(t.columns.slice(0, span)) * 10000 / total(t.columns)), 2300);
    },
  },
  {
    file: binary + 'tdf59896.doc', issue: 'tdf#59896', office: true, source: ww + '.cxx#L663-L667',
    title: 'The first run in the binary ClarisWorks welcome document is bold',
    check(doc) {
      const p = paragraphs(doc)[0]!;
      assert.match(p.content[0]!.text!, /^Welcome to the ClarisWorks/);
      assert.equal(resolveCharacter(doc, p.content[0]!.props, resolveParagraph(doc, p.props)).bold, true);
    },
  },
  {
    file: binary + 'tdf77964.doc', issue: 'tdf#77964', office: true, source: upstream + 'cjk/cjk.cxx#L102-L110',
    title: 'Both pictures remain inline in the Chinese Word document',
    check(doc) {
      assert.deepEqual(drawings(doc).map((e) => [e.drawing.type, e.anchor]), [['picture', undefined], ['picture', undefined]]);
    },
  },
  {
    file: binary + 'tdf92281.doc', issue: 'tdf#92281', office: true, source: ww + '.cxx#L1277-L1293',
    title: 'All four Wingdings marks keep their symbol codes without changing the font of the following words',
    check(doc) {
      const marks = paragraphs(doc).map((p) => {
        const [mark, words] = p.content;
        assert.equal(mark?.props.font?.symbol, 'Wingdings');
        assert.equal(words?.props.font?.symbol, undefined);
        return mark.text;
      });
      assert.deepEqual(marks, ['\uf0fb', '\uf0fc', '\uf0fd', '\uf0fe']);
    },
  },
  {
    file: data('26.2.7.3', 'ww8export') + 'tdf120629.odt', issue: 'tdf#120629', office: true, source: ww + '4.cxx#L658-L672',
    title: 'A Hebrew list keeps Hebrew numbering through DOC and DOCX conversion',
    async check(doc, stage) {
      const format = (d: WordDocument) => resolveParagraph(d, paragraphs(d)[0]!.props).level?.format;
      assert.equal(format(doc), 'hebrew1');
      if (stage === 'read') {
        const legacy = await read(await write(doc, 'doc'), { name: 'list.doc' });
        assert.equal(legacy.kind, 'word');
        assert.equal(format(legacy), 'hebrew1');
      }
    },
  },
  {
    file: data('26.2.7.3', 'uiwriter') + 'tdf143244.odt', issue: 'tdf#143244', office: true, source: upstream + 'uiwriter/uiwriter8.cxx#L2577-L2609',
    title: 'The six-row table retains its green header and footer and alternating gray rows',
    check(doc) {
      const all = tables(doc);
      assert.equal(all.length, 1);
      assert.deepEqual(all[0]!.rows.map((row) => row.cells.map(({ props }) => props.shading?.fill)),
        ['009353', undefined, 'DDDDDD', undefined, 'DDDDDD', 'BEE3D3'].map((rgb) => [rgb && { rgb }, rgb && { rgb }]));
    },
  },
  {
    file: data('24.2.7.2', 'odfimport') + 'tdf146597.odt', issue: 'tdf#146597', office: true, source: upstream + 'odfimport/odfimport.cxx#L1554-L1558',
    title: 'All twenty-five children remain in the imported drawing group on one page',
    async check(doc, _stage, pages) {
      const [group] = drawings(doc);
      assert.ok(group?.drawing.type === 'group');
      assert.equal(group.drawing.children.length, 25);
      assert.equal((await pages()).length, 1);
    },
  },
];
