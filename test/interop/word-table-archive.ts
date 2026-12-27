import assert from 'node:assert/strict';
import { IDENTITY, multiply, transformPoint, type Scene, type TextItem } from '../../src/core/paint/scene.ts';
import { plainText } from '../../src/core/text/text.ts';
import type { Table, WordDocument } from '../../src/word/model.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

type Sample = Example<WordDocument>;
const archive = (commit: string) => (name: string, title: string, check: Sample['check']): Sample => {
  const path = 'writer/tables/' + name + '.docx';
  return {
    file: 'sheetjs-libreoffice/' + path,
    source: 'https://github.com/SheetJS/libreoffice_test-files/blob/' + commit + '/' + path,
    issue: name.startsWith('17.4.') ? 'OOXML §' + name.split('_')[0] : name,
    title, check,
  };
};
const original = archive('9509116bed78a6f6b6053aab7c776d720e3e381f');
const may18 = archive('17be111570b6dc5703017db3f74252a78fe82252');
const may25 = archive('b274d48fa358f1ab94cd9fdefa939415b1897f2a');
const tables = (doc: WordDocument) => doc.body.blocks.filter((b) => b.type === 'table') as Table[];
const first = (doc: WordDocument) => tables(doc)[0]!;
const shown = (scene: Scene, matrix = IDENTITY): TextItem[] => scene.flatMap((item) => {
  if (item.type === 'group') return shown(item.items, item.transform ? multiply(matrix, item.transform) : matrix);
  if (item.type !== 'text' || (!item.fill && !item.stroke)) return [];
  const [x, y] = transformPoint(matrix, item.x, item.y);
  return [{ ...item, x, y }];
});

export const wordTableArchive: readonly Sample[] = [
  may18('17.4.1_bidiVisual_(Visually_Right_to_Left_Table)', 'Place the first logical column at the right of the table',
    async (doc, _stage, pages) => {
      assert.equal(first(doc).props.rtl, true);
      assert.deepEqual(shown((await pages())[0]!.scene).sort((a, b) => a.x - b.x).map((t) => t.text), ['R3C3', 'R2C2', 'R1C1']);
    }),
  may25('17.4.29_jc_(Table_Alignment)', 'The default and left tables align, followed by a centered table and a right table',
    async (doc, _stage, pages) => {
      assert.deepEqual(tables(doc).map((t) => t.props.align ?? 'start'), ['start', 'start', 'center', 'end']);
      const [normal, left, center, right] = shown((await pages())[0]!.scene);
      assert.equal(normal!.x, left!.x);
      assert.ok(left!.x < center!.x && center!.x < right!.x);
    }),
  may25('17.4.14_gridAfter_(Grid_Columns_After_Last_Cell)', 'The second row ends one grid column short', (doc) => {
    const { columns, rows } = first(doc);
    assert.equal(columns.length, 3);
    assert.equal(rows[0]!.cells[1]!.props.span, 2);
    assert.equal(rows[1]!.props.columnsAfter, 1);
    assert.equal(rows[1]!.cells.length, 2);
  }),
  may18('17.4.17_gridSpan_(Grid_Columns_Spanned_by_Current_Table_Cell)', 'The two rows span opposite pairs of columns', (doc) => {
    const { columns, rows } = first(doc);
    assert.equal(columns.length, 3);
    assert.deepEqual(rows.map((row) => row.cells.map((c) => c.props.span ?? 1)), [[2, 1], [1, 2]]);
  }),
  may18('17.4.85_vMerge_(Vertically_Merged_Cell)', 'The second column carries one cell through all three rows', (doc) => {
    assert.deepEqual(first(doc).rows.map((row) => row.cells[1]!.props.merge), ['start', 'continue', 'continue']);
  }),
  may25('17.4.39_tblBorders_(Table_Borders)', 'Preserve all six distinct colors on the outer and inner grid lines', (doc) => {
    const edges = first(doc).props.borders!;
    assert.deepEqual([edges.top, edges.start, edges.bottom, edges.end, edges.insideHorizontal, edges.insideVertical],
      ['000000', 'FF0000', '00FF00', '0000FF', 'FFFF00', '00FFFF'].map((rgb) => ({ style: 'single', width: 3, color: { rgb } })));
  }),
  may25('17.4.40_tblBorders_(Table_Borders_Exceptions)', 'Only row three overrides the six table borders', (doc) => {
    const { rows } = first(doc);
    assert.deepEqual(rows.map((r) => Object.keys(r.props.exceptions?.borders ?? {}).length), [0, 0, 6, 0]);
    for (const edge of Object.values(rows[2]!.props.exceptions!.borders!)) {
      assert.deepEqual(edge, { style: 'single', width: 3, color: { theme: 'tx1' } });
    }
  }),
  may25('17.4.67_tcBorders_(Table_Cell_Borders)', 'The 25 individually bordered cells retain their distinct line styles', (doc) => {
    const { rows, props } = first(doc);
    assert.equal(props.cellSpacing, 7.2);
    const styles = rows.flatMap((r) => r.cells.map((c) => {
      const b = c.props.borders!;
      assert.deepEqual([b.start, b.end, b.bottom], [b.top, b.top, b.top]);
      return b.top!.style;
    }));
    assert.deepEqual(styles, [
      'single', 'thick', 'double', 'dotted', 'dashed', 'dotDash', 'dotDotDash', 'triple', 'thinThickSmallGap', 'thickThinSmallGap',
      'thinThickThinSmallGap', 'thinThickMediumGap', 'thickThinMediumGap', 'thinThickThinMediumGap', 'thinThickLargeGap',
      'thickThinLargeGap', 'thinThickThinLargeGap', 'wave', 'doubleWave', 'dashSmallGap', 'dashDotStroked', 'threeDEmboss', 'threeDEngrave', 'outset', 'inset',
    ]);
  }),
  may25('17.4.68_tcFitText_(Fit_Text_Within_Cell)', 'Spread the short text and narrow the long text to fill one line each',
    async (doc, _stage, pages) => {
      const { rows } = first(doc);
      assert.deepEqual(rows.map((r) => r.cells.map((c) => c.props.fitText ?? false)), [[true, true], [false, false]]);
      const text = shown((await pages())[0]!.scene), line = text.filter((t) => Math.abs(t.y - text[0]!.y) < 0.1);
      assert.equal(line.map((t) => t.text).join(''), rows[0]!.cells.map((c) => plainText(c.content)).join(''));
      assert.ok(line.some((t) => (t.spacing ?? 0) > 0));
      assert.ok(line.some((t) => (t.scale ?? 1) < 1));
    }),
  may25('17.4.69_tcMar_(Single_Table_Cell_Margins)', 'Only the first cell has half-inch margins on all four sides', (doc) => {
    assert.deepEqual(first(doc).rows.map((r) => r.cells[0]!.props.margins), [{ top: 36, start: 36, bottom: 36, end: 36 }, undefined]);
  }),
  may25('17.4.50_tblHeader_(Repeat_Table_Row_on_Every_New_Page)', 'Both header rows repeat on each continuation page',
    async (doc, _stage, pages) => {
      assert.equal(first(doc).rows.filter((r) => r.props.header).length, 2);
      const result = await pages();
      assert.ok(result.length > 1);
      for (const { scene } of result) assert.deepEqual(shown(scene).map((t) => t.text), ['Multi', 'Row', 'Table', 'Header']);
    }),
  may25('17.4.73_textDirection_(Table_Cell_Text_Flow_Direction)', 'The last two cells rotate their text in opposite directions',
    (doc) => assert.deepEqual(first(doc).rows.map((r) => r.cells[0]!.props.direction), [undefined, 'up', 'down'])),
  may25('17.4.74_tl2br_(Table_Cell_Top_Left_to_Bottom_Right_Diagonal_Border)', 'The red double diagonal falls across A1',
    (doc) => assert.deepEqual(first(doc).rows[0]!.cells[0]!.props.borders?.diagonalDown, { style: 'double', width: 0.5, color: { rgb: 'FF0000' } })),
  may25('17.4.80_tr2bl_(Table_Cell_Top_Right_to_Bottom_Left_Diagonal_Border)', 'The red double diagonal rises across B2',
    (doc) => assert.deepEqual(first(doc).rows[1]!.cells[1]!.props.borders?.diagonalUp, { style: 'double', width: 0.5, color: { rgb: 'FF0000' } })),
  original('nested-tables5', 'The 3 by 3 table stays inside the first cell of the second row, before T4', (doc) => {
    const cell = first(doc).rows[1]!.cells[0]!, nested = cell.content.blocks.find((b) => b.type === 'table') as Table;
    assert.deepEqual(nested.rows.map((r) => r.cells.map((c) => plainText(c.content))), [['ST1', 'ST2', 'ST3'], ['ST4', 'ST5', 'ST6'], ['ST7', 'ST8', 'ST9']]);
    assert.equal(plainText(cell.content).trim(), 'T4');
  }),
  original('table-footnote', 'The footnote stays anchored to C2 and appears below the six cell labels',
    async (doc, _stage, pages) => {
      const cell = first(doc).rows[0]!.cells[1]!;
      const note = [...embedsIn(cell.content)].find(({ embed }) => embed.type === 'footnote')?.embed;
      assert.ok(note?.type === 'footnote');
      assert.equal(plainText(note.content).trim(), 'This is a footnote in a table');
      const items = shown((await pages())[0]!.scene);
      const labels = items.filter((t) => /^C[1-6]$/.test(t.text));
      assert.equal(labels.length, 6);
      assert.ok(items.some((t) => t.text.includes('This is a footnote') && labels.every((label) => label.y < t.y)));
    }),
];
