import { expect, it } from 'vitest';
import type { TableProps } from '../model.ts';
import { firstEdge, tableProps, withIndent } from './read-table.ts';
import { readRow, type RawRow } from './row.ts';
import { readPrls } from './sprm.ts';

const CONTEXT = { fonts: [], authors: [], styles: [], lists: [], warn: () => undefined };
const row = (...grpprl: number[]): RawRow => readRow(readPrls(Uint8Array.from(grpprl)), CONTEXT);
const props = (raw: RawRow, isBefore2000 = false, hasTableStyles = !isBefore2000): TableProps => withIndent(tableProps(raw, { isBefore2000, hasTableStyles }), raw, firstEdge(raw), { hasTableStyles });
const GAP = [0x02, 0x96, 108, 0], INSERT = [0x21, 0x76, 0, 2, 0xe8, 3], LEFT = [0x01, 0x96, 200, 0], DEFINE = [0x08, 0xd6, 26, 0, 1, 0, 0, 0xe8, 3, ...Array<number>(20).fill(0)];

it('begins a row of cells that were put in where text begins, or where it is said', () => {
  expect(props(row(...INSERT, ...GAP)).indent).toBeUndefined();
  expect(props(row(...INSERT, ...LEFT, ...GAP)).indent).toBe(10);
});
it('begins a row whose edges are given there, with the gap before the text', () => {
  expect(props(row(...LEFT, ...GAP, ...DEFINE)).indent).toBe(5.4);
});
it('begins a table where the text in its cells does, with the margin that the cells have', () => {
  expect(props(row(...DEFINE.with(5, 0x94).with(6, 0xff), 0x34, 0xd6, 6, 0, 1, 2, 3, 108, 0)).indent).toBeUndefined();
});
it('begins a table with the margin that its first cell has of its own, and in another table with its edge', () => {
  const margin = [0x32, 0xd6, 6, 0, 1, 2, 3, 200, 0], line = [0x2f, 0xd6, 11, 0, 1, 2, 0, 0, 0, 0, 4, 1, 0, 0], raw = row(...DEFINE, ...margin, ...line);
  expect(props(raw).indent).toBe(10);
  expect([5, 25].map((edge) => withIndent({}, raw, edge, { hasTableStyles: true }, true).indent)).toEqual([undefined, 1]);
});
it('says that a table has no indent where the document has no styles for tables', () => {
  const raw = row(...DEFINE.with(5, 0x94).with(6, 0xff), ...GAP);
  expect([props(raw), props(raw, true)].map(({ indent }) => indent)).toEqual([undefined, 0]);
});
it('takes the gap between cells for their margin in old files only', () => {
  const narrow = row(...INSERT, ...LEFT.with(2, 0xda).with(3, 0xff), 0x02, 0x96, 70, 0);
  expect([props(narrow).cellMargins, props(narrow).indent]).toEqual([undefined, undefined]);
  expect([props(narrow, true).cellMargins, props(narrow, true).indent]).toEqual([{ start: 3.5, end: 3.5 }, -1.9]);
});
it('gives cells the margins of the format where the document has no styles for tables', () => {
  expect(props(row(...INSERT, ...LEFT), false, false).cellMargins).toEqual({ start: 5.4, end: 5.4 });
  expect(props(row(...INSERT, ...LEFT, 0x34, 0xd6, 6, 0, 1, 2, 3, 40, 0), false, false).cellMargins).toEqual({ start: 2, end: 5.4 });
});
it('tells a cell without a line from one of which nothing is said', () => {
  const line = (...border: number[]): number[] => [0x2f, 0xd6, 11, 0, 1, 1, ...border];
  expect(row(...INSERT, ...line(...Array<number>(8).fill(255))).cells[0]!.borders).toEqual({ top: { style: 'none', width: 0 } });
  expect(row(...INSERT, ...line(0, 0, 0, 255, 0, 0, 0, 0)).cells[0]!.borders).toBeUndefined();
});
it('leaves the shading of cells of which nothing is said to the style', () => {
  const grey = [0, 0, 0, 255, 0xf3, 0xf3, 0xf3, 0, 0, 0], nothing = [...Array<number>(8).fill(255), 0, 0];
  const { cells } = row(0x21, 0x76, 0, 3, 0x68, 1, 0x70, 0xd6, 30, ...grey, ...nothing, ...grey);
  expect(cells.map(({ shading }) => shading?.fill)).toEqual([{ rgb: 'F3F3F3' }, undefined, { rgb: 'F3F3F3' }]);
});
it('heeds the older modification for rows that may not break in older files only', () => {
  const older = readPrls(Uint8Array.of(0x03, 0x34, 1));
  expect([false, true].map((isBefore2002) => readRow(older, { ...CONTEXT, isBefore2002 }).row.cantSplit)).toEqual([undefined, true]);
  expect(row(0x66, 0x34, 1).row.cantSplit).toBe(true);
});
