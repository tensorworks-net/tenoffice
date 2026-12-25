import { expect, it } from 'vitest';
import { tableProps } from './read-table.ts';
import { readRow, type RawRow } from './row.ts';
import { readPrls } from './sprm.ts';

const CONTEXT = { fonts: [], authors: [], styles: [], lists: [], warn: () => undefined };
const row = (...grpprl: number[]): RawRow => readRow(readPrls(Uint8Array.from(grpprl)), CONTEXT);
const GAP = [0x02, 0x96, 108, 0], INSERT = [0x21, 0x76, 0, 2, 0xe8, 3], LEFT = [0x01, 0x96, 200, 0], DEFINE = [0x08, 0xd6, 26, 0, 1, 0, 0, 0xe8, 3, ...Array<number>(20).fill(0)];

it('begins a row of cells that were put in where text begins, or where it is said', () => {
  expect(tableProps(row(...INSERT, ...GAP)).indent).toBeUndefined();
  expect(tableProps(row(...INSERT, ...LEFT, ...GAP)).indent).toBe(10);
});
it('begins a row whose edges are given there, with the gap before the text', () => {
  expect(tableProps(row(...LEFT, ...GAP, ...DEFINE)).indent).toBe(5.4);
});
it('tells a cell without a line from one of which nothing is said', () => {
  const line = (...border: number[]): number[] => [0x2f, 0xd6, 11, 0, 1, 1, ...border];
  expect(row(...INSERT, ...line(...Array<number>(8).fill(255))).cells[0]!.borders).toEqual({ top: { style: 'none', width: 0 } });
  expect(row(...INSERT, ...line(0, 0, 0, 255, 0, 0, 0, 0)).cells[0]!.borders).toBeUndefined();
});
