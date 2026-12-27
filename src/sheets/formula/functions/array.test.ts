import { expect, test } from 'vitest';
import { type Cases, results } from '../testing.ts';

const check = async (cases: Cases, cells?: Parameters<typeof results>[1]) => expect(await results(cases, cells)).toEqual(cases);

test('parts of arrays', () => check({
  'TAKE(A1:C3,2)': [[1, 2, 3], [4, 5, 6]], 'TAKE(A1:C3,-1,-2)': [[8, 9]], 'TAKE(A1:C3,0)': '#CALC!', 'DROP(A1:C3,1,1)': [[5, 6], [8, 9]], 'DROP(A1:C3,3)': '#CALC!', 'CHOOSECOLS(A1:C3,3,1)': [[3, 1], [6, 4], [9, 7]], 'CHOOSEROWS(A1:C3,-1)': [[7, 8, 9]],
  'CHOOSEROWS(A1:C3,4)': '#VALUE!', 'EXPAND({1,2},2,3,0)': [[1, 2, 0], [0, 0, 0]], 'EXPAND({1,2},1,1)': '#VALUE!', 'EXPAND({1},1,2)': [[1, '#N/A']],
}, { A1: 1, B1: 2, C1: 3, A2: 4, B2: 5, C2: 6, A3: 7, B3: 8, C3: 9 }));

test('TAKE and DROP require a second argument that can be left empty when selecting columns', () => check({
  'TAKE({1,2;3,4})': '#VALUE!', 'DROP({1,2;3,4})': '#VALUE!',
  'TAKE({1,2;3,4},,1)': [[1], [3]], 'DROP({1,2;3,4},,1)': [[2], [4]],
}));

test('arrays put together and laid out anew', () => check({
  'HSTACK({1;2},3)': [[1, 3], [2, '#N/A']], 'VSTACK({1,2},3)': [[1, 2], [3, '#N/A']], 'TOCOL({1,2;3,4})': [[1], [2], [3], [4]], 'TOROW({1,2;3,4},,TRUE)': [[1, 3, 2, 4]], 'WRAPROWS({1,2,3},2,0)': [[1, 2], [3, 0]], 'WRAPCOLS({1,2,3},2)': [[1, 3], [2, '#N/A']],
  'TOCOL(A1:A4,1)': [[1], [2]], 'ROWS(TOCOL(A1:A3))': 3, 'ROWS(TRIMRANGE(A1:C99))': 3,
}, { A1: 1, A3: 2 }));

// Whole columns under whole rows would be 17 billion values: that is said before anything of them is made.
test('arrays that are too large together', () => check({
  'VSTACK(1:2,A:A)': '#NUM!', 'HSTACK(A:A,1:2)': '#NUM!', 'ROWS(VSTACK(A:A,B1:B3))': 1_048_579, 'SUM(VSTACK(A:A,B1:B3))': 6, 'COLUMNS(HSTACK(A1:A2,1:1))': 16_385,
}, { A1: 1, B1: 2, B3: 3 }));

test('UNIQUE with several flags reports errors and uses the source at the first valid pair', () => check({
  'UNIQUE({1,"a";TRUE,2},{5;3;9;1})': [[1], [0], [0], [0]],
  'UNIQUE({1;1;2},{0;1},TRUE)': [[2], [0]],
  'UNIQUE({10;11;12},{"x";1;0})': [['#VALUE!'], [10], [0]],
  'UNIQUE({10;11;12},{0;1},{"x",1})': [['#VALUE!', 10], ['#VALUE!', 0]],
}));

test('SORT needs a single order or one for every key, in either direction', () => check({
  'SORT({2,1,2;1,3,1},{1,2,3},{1,-1})': '#VALUE!',
  'SORT({2,1;1,3},1,{1,-1})': '#VALUE!',
  'SORT({2,1;1,3},{1,1,1},1)': '#VALUE!',
  'SORT({1,2,3,4},{1,2;2,3},1)': '#VALUE!',
  'SORT({1,2,3,4},{1,2,3,4},{1,-1;1,-1})': '#VALUE!',
  'SORT({1,2;1,3;2,4},{1;2},{1,-1})': [[1, 3], [1, 2], [2, 4]],
  'SORT({1,2;1,3;2,4},{1,2},-1)': [[2, 4], [1, 3], [1, 2]],
  'SORT({1,2,3;1,3,2},{1,2,1},-1,TRUE)': '#VALUE!',
}));

test('sorting and filtering', () => check({
  'SORT({3;1;2})': [[1], [2], [3]], 'SORT({3,"b";1,"a"},2,-1)': [[3, 'b'], [1, 'a']], 'SORT({3,1,2},,,TRUE)': [[1, 2, 3]], 'SORT({"b";2;TRUE;"A";1})': [[1], [2], ['A'], ['b'], [true]], 'SORT({1,2;1,1;0,5},{1,2},{-1,1})': [[1, 1], [1, 2], [0, 5]],
  'SORTBY({"a";"b";"c"},{2;3;1},-1)': [['b'], ['a'], ['c']], 'SORTBY({1;2},{1;2;3})': '#VALUE!', 'UNIQUE({1;2;1;"A";"a"})': [[1], [2], ['A']], 'UNIQUE({1,2,1},TRUE)': [[1, 2]], 'UNIQUE({1;2;1},,TRUE)': [[2]], 'UNIQUE({1;1},,TRUE)': '#CALC!',
  'FILTER({1;2;3},{1;0;1})': [[1], [3]], 'FILTER({1;2},{0;0})': '#CALC!', 'FILTER({1;2},{0;0},"none")': 'none', 'FILTER({1,2;3,4},{0,1})': [[2], [4]], 'FILTER({1;2},{1;2;3})': '#VALUE!',
}));

const SALES = { A1: 'Year', B1: 'Kind', C1: 'Sales', A2: 2023, B2: 'x', C2: 1, A3: 2024, B3: 'y', C3: 2, A4: 2023, B4: 'y', C4: 4, A5: 2024, B5: 'x', C5: 8 };
test('grouping', () => check({
  'GROUPBY(A2:A5,C2:C5,SUM)': [[2023, 5], [2024, 10], ['Total', 15]], 'GROUPBY(B2:B5,C2:C5,LAMBDA(v,MAX(v)),,0,-2)': [['x', 8], ['y', 4]], 'GROUPBY(A1:A5,C1:C5,SUM,3,0)': [['Year', 'Sales'], [2023, 5], [2024, 10]],
  'GROUPBY(A1:A5,C1:C5,SUM,,0)': [[2023, 5], [2024, 10]], 'TAKE(GROUPBY(A1:B5,C1:C5,SUM),2)': [['Year', 'Kind', 'Sales'], [2023, 'x', 1]],
  'PIVOTBY(A2:A5,B2:B5,C2:C5,SUM,,0,,0)': [['', 'x', 'y'], [2023, 1, 4], [2024, 8, 2]], 'PIVOTBY(A2:A5,B2:B5,C2:C5,SUM)': [['', 'x', 'y', 'Total'], [2023, 1, 4, 5], [2024, 8, 2, 10], ['Total', 9, 6, 15]],
}, SALES));
