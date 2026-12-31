import { expect, test } from 'vitest';
import { Calculation } from '../calculation.ts';
import { Bench, workbookOf } from '../testing.ts';
import type { Area, Matrix } from '../values.ts';

test('Calc counts logical factors and blank single cells while Excel keeps its own rules', async () => {
  const sheets = { S: {
    A1: true, A2: false, B1: 2, B2: 5, C1: '=SUMPRODUCT(A1:A2,B1:B2)', C2: '=SUMPRODUCT(B1:B2>2,B1:B2)',
    C3: '=SUMPRODUCT({TRUE,FALSE},{2,5})', C4: '=SUMPRODUCT(Z1,B2)', C5: '=SUMPRODUCT(2,)', C6: '=SUMPRODUCT("4",2)',
    C7: '=SUMPRODUCT(IF(B1:B2>2,TRUE(),FALSE()),B1:B2)',
  } };
  const calc = await Bench.of(sheets, { dialect: 'opendocument' }), excel = await Bench.of(sheets);
  expect(calc.range('C1', 'C7')).toEqual([[2], [5], [2], [0], [0], [0], [5]]);
  expect(excel.range('C1', 'C7')).toEqual([[0], [0], [0], ['#VALUE!'], ['#VALUE!'], [0], ['#VALUE!']]);
});

test('whole columns need no temporary arrays, even when the only error is opposite a blank', async () => {
  class Sparse extends Calculation {
    override matrix(): never { throw new Error('materialized a whole column'); }
  }
  const calc = new Sparse(workbookOf({ S: {
    A1: 3, A1048576: 8, B1: 5, B1048576: 11, C4: '=1/0', D5: '=NA()',
    E1: '=SUMPRODUCT(A:A,B:B)', E2: '=SUMPRODUCT(A:A,C:C)', E3: '=SUMPRODUCT(C:C,D:D)',
    E4: '=SUMPRODUCT(B:B,A:A,B:B)', E5: '=SUMPRODUCT(A1:A1048575,B:B)', E6: '=SUMPRODUCT(A1:A10,B1048567:B1048576)',
  } }));
  await calc.finish();
  expect(Array.from({ length: 6 }, (_, row) => calc.value(0, row, 4)))
    .toEqual([103, { error: '#DIV/0!' }, { error: '#DIV/0!' }, 1043, { error: '#VALUE!' }, 0]);
});

test('a filled row and column on separate sheets visit only their union and include errors in the remainder', async () => {
  class Counting extends Calculation {
    visits = 0;
    override matrix(area: Area): Matrix {
      const matrix = super.matrix(area), read = matrix.at.bind(matrix);
      matrix.at = (row, column) => {
        if (++this.visits > 20_000) throw new Error('read a rectangle of unused cells');
        return read(row, column);
      };
      return matrix;
    }
  }
  const calc = new Counting(workbookOf({
    S: { A1: '=SUMPRODUCT(Down!A1:ZZ5000,Across!A1:ZZ5000)', A2: '=SUMPRODUCT(1/Down!A5000:A5001)' },
    Down: { A1: 2, A5000: 3 }, Across: { A1: 10, ZZ1: 20 },
  }));
  await calc.finish();
  expect(calc.value(0, 0, 0)).toBe(20);
  expect(calc.value(0, 1, 0)).toEqual({ error: '#DIV/0!' });
  expect(calc.visits).toBeLessThan(20_000);
});
