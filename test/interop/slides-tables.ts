import assert from 'node:assert/strict';
import { toHex } from '../../src/core/color.ts';
import { pathBounds } from '../../src/core/paint/bounds.ts';
import type { PathItem, Scene } from '../../src/core/paint/scene.ts';
import { plainText } from '../../src/core/text/text.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { odp } from '../../src/slides/odp/index.ts';
import type { Example } from './example.ts';
import { exported, folder, imported, painted } from './slides-qa.ts';

function frame(doc: Presentation) {
  const item = doc.slides[0]!.shapes.find((shape) => shape.type === 'table');
  assert.ok(item);
  return item;
}

function tableScene(scene: Scene): Scene {
  for (const item of scene) {
    if (item.type !== 'group') continue;
    if (item.tag?.role === 'Table') return item.items;
    const nested = tableScene(item.items);
    if (nested.length) return nested;
  }
  return [];
}

function paths(scene: Scene) {
  const table = tableScene(scene);
  assert.ok(table.length);
  return table.filter((item): item is PathItem => item.type === 'path');
}
const colors = (scene: Scene) => paths(scene).flatMap(({ fill }) => fill?.type === 'solid' ? [toHex(fill.color)] : []);
const borders = (scene: Scene) => paths(scene).flatMap(({ path, stroke }) => stroke?.paint.type === 'solid' && stroke.width > 0
  ? [{ ...pathBounds(path), color: toHex(stroke.paint.color), weight: stroke.width }] : []);

export const slideTables: readonly Example<Presentation>[] = [
  {
    file: folder + 'pptx/tdf127237.pptx', issue: 'tdf#127237', source: exported(1, 395),
    title: 'Transparent cells show the blue table background after conversion to ODP',
    async check(doc, _stage, pages) {
      const saved = await odp.read!(await odp.write!(doc));
      assert.deepEqual(frame(saved).table.rows[0]!.cells[0]!.fill, { type: 'solid', color: { rgb: '0070C0' } });
      assert.deepEqual(colors((await pages(saved))[0]!.scene), Array(4).fill('0070C0'));
    },
  },
  {
    file: folder + 'pptx/tdf151767.pptx', issue: 'tdf#151767', source: imported(3, 1089),
    title: 'All four outer borders appear on a one-cell table',
    async check(_doc, _stage, pages) {
      const lines = borders((await pages())[0]!.scene);
      assert.equal(lines.filter((b) => b.height > 0 && !b.width).length, 2);
      assert.equal(lines.filter((b) => b.width > 0 && !b.height).length, 2);
    },
  },
  {
    file: folder + 'pptx/tdf149865.pptx', issue: 'tdf#149865', source: imported(3, 709),
    title: 'A three-column merge leaves the green right border on the final cell',
    async check(doc, _stage, pages) {
      const { columns, rows } = frame(doc).table;
      assert.equal(rows[1]?.cells[1]?.columnSpan, 3);
      const edge = columns.reduce((sum, column) => sum + column.width, 0);
      const right = borders((await pages())[0]!.scene).find((b) => !b.width && Math.abs(b.x - edge) < 0.01);
      assert.equal(right?.color, '30BA78');
      assert.equal(right.weight, 1);
    },
  },
  {
    file: folder + 'pptx/n90190.pptx', issue: 'tdf#90190', source: exported(1, 1105),
    title: 'The first cell has cyan outer borders and a white divider on the right',
    async check(doc, _stage, pages) {
      const divider = frame(doc).table.columns[0]!.width, lines = borders((await pages())[0]!.scene);
      assert.equal(lines.find((b) => !b.width && b.x === divider)?.color, 'FFFFFF');
      assert.equal(lines.filter((b) => !b.x && b.color === '00B0F0').length, 3);
    },
  },
  {
    file: folder + 'pptx/n90223.pptx', issue: 'tdf#90223', source: exported(1, 1050),
    title: 'The first cell has 3.6 point side insets and the next cell has a zero bottom inset',
    check(doc) {
      const [a, b] = frame(doc).table.rows[0]!.cells;
      assert.equal(a?.body?.insetLeft, 3.6);
      assert.equal(a?.body?.insetRight, 3.6);
      assert.equal(b?.body?.insetBottom, 0);
    },
  },
  {
    file: folder + 'pptx/bnc887225.pptx', issue: 'bnc#887225', source: imported(3, 457),
    title: 'The outer columns and final row retain their accent color beside alternating bands',
    async check(_doc, _stage, pages) {
      const fills = colors((await pages())[0]!.scene);
      assert.equal(fills.length, 20);
      for (const index of [0, 4, 7, 17]) assert.equal(fills[index], '5B9BD5');
      // PowerPoint 2021 rounds red up by one in both tints, verified with the same accent and style.
      assert.equal(fills[5], 'D2DEEF');
      assert.equal(fills[9], 'EAEFF7');
    },
  },
  {
    file: folder + 'pptx/predefined-table-style.pptx', issue: 'testPredefinedTableStyle', source: imported(3, 432),
    title: 'Medium Style 2 supplies a black header and two alternating grays',
    async check(_doc, _stage, pages) {
      const fills = colors((await pages())[0]!.scene);
      assert.deepEqual([fills[0], fills[6], fills[12]], ['000000', 'CBCBCB', 'E7E7E7']);
    },
  },
  {
    file: folder + 'pptx/tdf132472.pptx', issue: 'tdf#132472', source: exported(2, 492),
    title: 'A table with no cell fill uses black text on the slide background',
    async check(_doc, _stage, pages) {
      const { scene } = (await pages())[0]!;
      assert.deepEqual(colors(scene), []);
      const first = painted(tableScene(scene))[0];
      assert.ok(first?.fill?.type === 'solid');
      assert.equal(toHex(first.fill.color), '000000');
    },
  },
  {
    file: folder + 'odp/cellspan.odp', issue: 'testMergedCells', source: exported(1, 1088), office: true,
    title: 'Merges in both directions leave the last column in place',
    check(doc) {
      const { rows } = frame(doc).table;
      assert.equal(rows[0]!.cells[1]!.columnSpan, 2);
      assert.equal(rows[1]!.cells[0]!.rowSpan, 2);
      assert.deepEqual([0, 2].map((r) => plainText(rows[r]!.cells[3]!.text)), ['0,3', '2,3']);
    },
  },
  {
    file: folder + 'odp/Table_with_Cell_Fill.odp', issue: 'testTableCellFillProperties', source: exported(1, 808), office: true,
    title: 'A table keeps distinct cyan, gradient and picture cell fills in PPTX',
    check(doc) {
      const { rows } = frame(doc).table;
      assert.deepEqual(rows[0]!.cells[0]!.fill, { type: 'solid', color: { rgb: '66FFFF' } });
      assert.equal(rows[0]!.cells[1]!.fill?.type, 'gradient');
      const picture = rows[1]!.cells[0]!.fill;
      assert.ok(picture?.type === 'image' && picture.media && doc.media[picture.media]?.data.length);
    },
  },
  {
    file: folder + 'pptx/tdf119015.pptx', issue: 'tdf#119015', source: exported(2, 410),
    title: 'The three-column table retains its position and A3 follows the merged first cell',
    check(doc) {
      const { frame: box, table } = frame(doc);
      assert.ok(box);
      const values = [box.x, box.y, box.width, box.height].map((pt) => Math.round(pt * 2540 / 72));
      for (const [i, expected] of [6991, 6902, 14099, 2000].entries()) assert.ok(Math.abs(values[i]! - expected) <= 1);
      const cells = table.rows[0]!.cells;
      assert.equal(cells.length, 3);
      assert.equal(plainText(cells.filter((cell) => !cell.merged)[1]!.text), 'A3');
    },
  },
  {
    file: folder + 'pptx/tdf100926.pptx', issue: 'tdf#100926', source: imported(2, 1040),
    title: 'Rotated text in adjacent cells faces opposite ways and the third cell stays horizontal',
    check(doc) {
      const direction = frame(doc).table.rows[0]!.cells.map((cell) => cell.body?.direction ?? 'horizontal');
      assert.deepEqual(direction, ['rotated90', 'rotated270', 'horizontal']);
    },
  },
  {
    file: folder + 'pptx/tcPr-vert-roundtrip.pptx', issue: 'testTableCellVerticalPropertyRoundtrip', source: exported(5, 156),
    title: 'Stacked characters retain their own direction alongside both forms of rotated text',
    check(doc) {
      const cells = frame(doc).table.rows.flatMap((row) => row.cells);
      assert.deepEqual(cells.slice(0, 3).map((cell) => cell.body?.direction), ['rotated90', 'rotated270', 'stacked']);
    },
  },
];
