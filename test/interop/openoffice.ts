import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import { recalculate } from './calc.ts';
import { parseCell } from '../../src/sheets/refs.ts';
import type { Example } from './example.ts';

const folder = 'openoffice-org/assets/specs/calc/compatibility/cac/';
const source = 'https://github.com/apache/openoffice-org/blob/b5b515c1facf4994f92e6f0544459c895bd595e5/' +
  'assets/specs/calc/compatibility/cac/conditional_array_calculation.sxw';

// These two workbooks, linked in the specification, carry their own expected answers. Ignore cached results.
async function calculated(book: Workbook) {
  const calculation = await recalculate(book);
  return (address: string) => {
    const { row, column } = parseCell(address)!;
    assert.ok(book.sheets[0]!.grid.cell(row, column)?.formula, `Missing formula at ${address}`);
    return calculation.value(0, row, column);
  };
}

export const openoffice: readonly Example<Workbook>[] = [
  {
    file: folder + 'i4070_i16989_example.xls', issue: 'i#4070', source, office: true,
    title: 'Conditional array averages and order statistics distinguish zeros from ignored cells',
    async check(book) {
      const at = await calculated(book);
      for (const cell of ['H15', 'G17', 'H19', 'G21']) assert.equal(at(cell), true, cell);
      for (let row = 26; row <= 33; row++) {
        if (row !== 31) assert.equal(at('G' + row), true, 'G' + row);
        assert.equal(at('H' + row), true, 'H' + row);
      }
      assert.deepEqual(at('G31'), { error: '#NUM!' });
      assert.equal(at('C33'), 0);
      assert.equal(at('D33'), 1000);
    },
  },
  {
    file: folder + 'conditional_array_calculation_test_cases.xls', issue: 'i#4485', source, office: true,
    title: 'Array arguments to matrix and scalar functions pass all eight comparison ranges',
    async check(book) {
      const at = await calculated(book);
      assert.equal(at('E2'), true);
      for (const cell of ['C12', 'D12', 'C54', 'C68', 'D68', 'E68']) assert.equal(at(cell), true, cell);
    },
  },
];
