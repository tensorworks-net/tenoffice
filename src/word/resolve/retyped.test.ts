import { expect, test } from 'vitest';
import { richText } from '../../core/text/text.ts';
import type { CellProps, Table, TableRow } from '../model.ts';
import { retyped } from './retyped.ts';

const NONE: CellProps = {};
const row = (text: string): TableRow => ({ props: {}, cells: [{ props: NONE, content: richText(text) }] });
const table = (): Table => ({ type: 'table', block: true, columns: [50], props: {}, rows: Array.from({ length: 60 }, (_, i) => row(`${i}`)) }) as unknown as Table;
const typed = (before: Table, r: number, props = NONE): Table =>
  ({ ...before, rows: before.rows.with(r, { ...before.rows[r]!, cells: [{ props, content: richText('typed') }] }) });

test('the version before is found by its rows, whichever of them was typed in', () => {
  let before = table();
  expect(retyped(before)).toBeUndefined();
  for (const r of [0, 30, 59, 7]) {
    const after = typed(before, r);
    expect(retyped(after)).toEqual({ before, rows: [r] });
    expect(retyped(after)!.before).toBe(before);
    before = after;
  }
});

test('a table that is another in more than its text has no such version', () => {
  const before = table(), changes = [typed(before, 3, { shading: {} } as CellProps), { ...before, props: {} }, { ...before, columns: [60] }, { ...before, rows: before.rows.with(3, { ...before.rows[3]!, props: {} }) }, { ...before, rows: before.rows.slice(1) }];
  expect(retyped(before)).toBeUndefined();
  for (const after of changes) expect(retyped(after)).toBeUndefined();
});
