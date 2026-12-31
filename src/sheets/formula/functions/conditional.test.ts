import { expect, test } from 'vitest';
import { Bench } from '../testing.ts';

test('a blank criterion can match numbers beyond the used rows or columns on a different sheet', async () => {
  const bench = await Bench.of({
    Totals: {
      A1: '=SUMIF(Empty!A1:A3,"",V!B4)', A2: '=AVERAGEIF(Empty!A1:A3,"",V!B4)',
      A3: '=SUMIFS(V!B4:B6,Empty!A1:A3,"<>x")', A4: '=MINIFS(V!B4:B6,Empty!A1:A3,"")',
      A5: '=MAXIFS(V!B4:B6,Empty!A1:A3,"")', A6: '=AVERAGEIFS(V!B4:B6,Empty!A1:A3,"")',
      A7: '=SUMIF(Empty!A1:B2,"",V!B4:D6)', A8: '=SUMIF(Empty!A1:B2,"",V!B4)',
    },
    Empty: {}, V: { B4: 1, B5: 2, B6: 3, B7: 4, C4: 4, C5: 5, C6: 6, D4: 9 },
  });
  const totals = () => bench.range('A1', 'A8').flat();
  expect(totals()).toEqual([6, 2, 6, 1, 3, 2, 12, 12]);
  await bench.set({ B6: 9 }, 2);
  expect(totals()).toEqual([12, 4, 12, 1, 9, 4, 12, 12]);
  await bench.set({ A1: 'x', A2: 'x' }, 1);
  expect(totals()).toEqual([9, 9, 9, 9, 9, 9, 9, 9]);
  await bench.set({ B4: { error: '#N/A' }, B5: { error: '#DIV/0!' } }, 2);
  expect(totals()).toEqual([9, 9, 9, 9, 9, 9, 9, 9]);
  await bench.set({ A1: null, A2: null }, 1);
  expect(totals()).toEqual(Array(8).fill('#N/A'));
});

test('whole-sheet blank criteria count overlapping rejections once, including offsets above 32 bits', async () => {
  const all = 1048576 * 16384;
  const bench = await Bench.of({
    Results: {
      A1: '=COUNTIF(Data!A1:XFD1048576,"")', A2: '=COUNTBLANK(Data!A1:XFD1048576)',
      A3: '=COUNTIFS(Data!A1:XFD1048576,"",Flags!A1:XFD1048576,"<>skip")',
      A4: '=SUMIF(Flags!A1:XFD1048576,"",Data!A1)', A5: '=COUNTIF(Data!A1:XFD1048576,7)',
      A6: '=SUMIF(Data!A1:XFD1048576,7,Flags!A1)', A7: '=COUNTIF(Data!A1:XFD1048576,"=")',
    },
    Data: { A1: 2, A3: '=""', XFD1048576: 7 }, Flags: { A1: 'skip', A2: 'skip', XFD1048576: 8 },
  });
  const answers = () => bench.range('A1', 'A7').flat();
  expect(answers()).toEqual([all - 2, all - 2, all - 3, 0, 1, 8, all - 3]);
  await bench.set({ XFD1048576: null }, 2);
  expect(answers()).toEqual([all - 2, all - 2, all - 3, 7, 1, 0, all - 3]);
  await bench.set({ XFD1048576: null }, 1);
  expect(answers()).toEqual([all - 1, all - 1, all - 2, 0, 0, 0, all - 2]);
});

test('COUNTBLANK distinguishes a repeated number from a repeated empty string in an array', async () => {
  const bench = await Bench.of({
    S: {
      A1: 1, B1: '#=COUNTBLANK(A1:A100+1)', B2: '#=COUNTBLANK(IF(A1:A100>0,1,""))',
      B3: '#=COUNTBLANK(IF(A1:A100>0,"",1))', B4: '=COUNTBLANK({0,"",FALSE})',
      B5: '=COUNTBLANK(C1)', B6: '=COUNTBLANK(#N/A)', B7: '=COUNTBLANK(C1:C6)',
      C2: false, C3: { error: '#N/A' }, C4: '=""', C5: 0,
    },
  });
  expect(bench.range('B1', 'B7').flat()).toEqual([0, 99, 1, 1, 1, '#N/A', 3]);
});

test('a numeric criterion uses the same date system for indexed cells and direct comparisons', async () => {
  const bench = await Bench.of({
    S: {
      A1: '1904-01-01', A2: 0, A3: '0', A4: 1462, B1: '=COUNTIF(A1:A4,0)',
      B2: '=COUNTIF(A1:A4,"1904-01-01")', B3: '=COUNTIFS(A1:A4,0,A1:A4,"<>1904-01-01")',
    },
  }, { calculation: { date1904: true } });
  expect(bench.range('B1', 'B3').flat()).toEqual([3, 3, 2]);
  await bench.set({ A1: '1904-01-02' });
  expect(bench.range('B1', 'B3').flat()).toEqual([2, 2, 1]);
});

test('indexed criteria tolerate shorter requests, edits and different starting rows', async () => {
  const bench = await Bench.of({
    S: {
      A1: '=COUNTIF(Data!A1:A80,7)', A2: '=COUNTIF(Data!A1:A200,7)', A3: '=COUNTIF(Data!A1:A100,7)',
      A4: '=COUNTIF(Data!A2:A200,7)', A5: '=COUNTIF(Data!A2:A80,7)', A6: '=SUMIF(Data!A1:A100,7,Data!B1)',
      A7: '=SUMIF(Data!A1:A200,7,Data!B1)', A8: '=COUNTIFS(Data!A1:A100,7,Data!B1:B100,">0")',
    },
    Data: {
      A1: 7, A80: '=B80+4', A100: '7', A101: 7, A200: 7, B1: 1, B80: 3, B100: 5, B101: -1, B200: 7,
      A201: '=S!A1',
    },
  });
  const totals = () => bench.range('A1', 'A8').flat();
  expect(totals()).toEqual([2, 5, 3, 4, 1, 9, 15, 3]);
  await bench.set({ B80: 11, A100: null, A150: 7, B150: 13 }, 1);
  expect(totals()).toEqual([1, 4, 1, 3, 0, 1, 20, 1]);
  await bench.set({ A120: 7, B120: { error: '#N/A' }, B1: 9 }, 1);
  expect(totals()).toEqual([1, 5, 1, 4, 0, 9, '#N/A', 1]);
});

test('a whole-column database query follows edits to early and late records', async () => {
  const rows = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`A${i + 2}`, 'Eva']));
  const bench = await Bench.of({ Sheet1: {
    ...rows, A1: 'Name', B1: 'Amount', B2: 3, B3001: 8, C1: 'Name', C2: 'E*',
    D1: '=DSUM(A:B,"Amount",C1:C2)', D2: '=DCOUNT(A:B,,C1:C2)',
  } });
  expect(bench.range('D1', 'D2')).toEqual([[11], [3000]]);
  await bench.set({ A3001: 'Irene', B2: 5 });
  expect(bench.range('D1', 'D2')).toEqual([[5], [2999]]);
  await bench.set({ C2: 'I*' });
  expect(bench.range('D1', 'D2')).toEqual([[8], [1]]);
});

test('inclusive bounds and fixed-length prefixes keep numbers and their text spellings separate', async () => {
  const values = Object.fromEntries(Array.from({ length: 300 }, (_, i) => ['A' + (i + 1), [1, '1', '01', true, '1x'][i % 5]!]));
  const bench = await Bench.of({
    S: {
      A1: '=COUNTIFS(Data!A1:A80,">=1",Data!A1:A80,"<=1")', A2: '=COUNTIFS(Data!A1:A300,"<=1",Data!A1:A300,">=1")',
      A3: '=COUNTIFS(Data!A1:A150,"1*",Data!A1:A150,"?")', A4: '=COUNTIFS(Data!A1:A300,"??",Data!A1:A300,"01*")',
      A5: '=COUNTIF(Data!A1:A300,1)', A6: '=COUNTIFS(Data!A1:A300,"1*",Data!A1:A300,"??")',
      A7: '=COUNTIFS(Data!A1:A300,">=1",Data!A1:A300,"<=2")', A8: '=COUNTIFS(Data!A1:A149,">=1",Data!A2:A150,"<=1")',
    }, Data: values,
  });
  const totals = () => bench.range('A1', 'A8').flat();
  expect(totals()).toEqual([16, 60, 30, 60, 180, 60, 60, 0]);
  await bench.set({ A1: '01', A2: 2, A3: 1 }, 1);
  expect(totals()).toEqual([16, 60, 29, 60, 179, 60, 61, 1]);
});

test('running SUMIF, AVERAGEIF and extrema follow edits in either column and errors after a shorter request', async () => {
  const keys = Object.fromEntries(Array.from({ length: 300 }, (_, i) => ['A' + (i + 1), 1]));
  const targets = Object.fromEntries(Array.from({ length: 300 }, (_, i) => ['B' + (i + 1), i + 1]));
  const bench = await Bench.of({
    S: {
      A1: '=SUMIF(Keys!A1:A80,1,Data!B1)', A2: '=SUMIF(Keys!A1:A300,1,Data!B1)',
      A3: '=AVERAGEIF(Keys!A1:A200,1,Data!B1)', A4: '=MAXIFS(Data!B1:B300,Keys!A1:A300,1)',
      A5: '=MINIFS(Data!B1:B150,Keys!A1:A150,1)', A6: '=SUMIF(Keys!A1:A100,1,Data!B101)',
      A7: '=SUMIF(Keys!A1:A150,1,Data!B1)', A8: '=SUMIF(Keys!A1:A200,1,Data!B1)',
    }, Keys: keys, Data: targets,
  });
  const totals = () => bench.range('A1', 'A8').flat();
  expect(totals()).toEqual([3240, 45150, 100.5, 300, 1, 15050, 11325, 20100]);
  await bench.set({ B1: -10, B195: { error: '#N/A' } }, 2);
  expect(totals()).toEqual([3229, '#N/A', '#N/A', '#N/A', -10, '#N/A', 11314, '#N/A']);
  await bench.set({ A195: 2, A100: 2, A95: 2 }, 1);
  expect(totals()).toEqual([3229, 44749, 19699 / 197, 300, -10, 14655, 11119, 19699]);
});
