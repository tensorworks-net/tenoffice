// When rows, columns, names or tables change, formulas are not set up anew: they go along. What comes of it has to be what a
// calculation from scratch gives, also when the edits are taken back. rearrange.fuzz.test.ts tries more of it.
import { expect, test } from 'vitest';
import type { SheetTable } from '../model.ts';
import { Following } from './testing.ts';

const NUMBERS = { A1: 1, A2: 2, A3: 3, A4: 4, A5: 5, B1: 10, B2: 20, B3: 30, B4: 40, B5: 50 };

test('what goes along with all it uses is not calculated again', async () => {
  const following = await Following.of({ S: { ...NUMBERS, C1: '=A1+B1', C2: '=A2+B2', C5: '=SUM(A5:B5)*$A$1', D5: '=T!A1' }, T: { A1: '=S!A5', A2: '=SUM(S!A3:B4)' } });
  const { edit } = following;
  expect(await edit({ insert: 'rows', at: 0, count: 2 })).toBe(0);
  expect(await edit({ insert: 'columns', at: 0, count: 1 })).toBe(0);
  expect(await edit({ delete: 'rows', at: 0, count: 1 })).toBe(0);
  await following.backAndForth();
});

test('ranges that something comes into, or goes from', async () => {
  const following = await Following.of({ S: { ...NUMBERS, C1: '=SUM(A1:A5)', C2: '=ROWS($A$1:A2)', C3: '=SUM(A:A)', C4: '=MATCH(4,A:A,0)', C5: '=SUM(A$1:A5)', D9: '=C1' }, T: { A1: '=COUNT(S!A1:B3)' } });
  const { edit, value } = following;
  await edit({ insert: 'rows', at: 2, count: 3 });
  expect(['D12', 'C2', 'C7'].map((at) => value(at))).toEqual([15, 2, 7]);
  await edit({ put: { A4: 100 } });
  expect(['D12', 'C1', 'T!A1'].map((at) => value(at))).toEqual([115, 115, 7]);
  await edit({ delete: 'rows', at: 1, count: 3 });
  await edit({ insert: 'columns', at: 1, count: 1 });
  await edit({ delete: 'columns', at: 0, count: 1 });
  await edit({ delete: 'rows', lines: [[0, 0], [2, 3]] });
  await edit({ insert: 'rows', lines: [[0, 1], [2, 2]] });
  await following.backAndForth();
});

test('references to what goes come back with it', async () => {
  const following = await Following.of({ S: { ...NUMBERS, C1: '=A3', C2: '=SUM(A1:A3)', C4: '=SUM(A3:A5)', C5: '=SUM(A3:B3)', D1: '=SUM(A1:A5)', D4: '=B2+$A$3' }, T: { A1: '=S!A3*2', A2: '=SUM(S!A3:A4)' } });
  const { edit, value } = following;
  await edit({ delete: 'rows', at: 2, count: 1 });
  expect(['C1', 'T!A1', 'C3', 'D1'].map((at) => value(at))).toEqual(['#REF!', '#REF!', 9, 12]);
  await following.backAndForth();
});

test('formulas that another edit of the same step writes', async () => {
  const following = await Following.of({ S: { ...NUMBERS, C1: '=A1*2', C2: '=A2*2', C3: '=A3*2', C4: '=A4*2' } });
  const { edit, value } = following;
  await edit({ insert: 'rows', at: 1, count: 1, put: { C2: '=A3*5', C3: '=A3*7', A3: 4 } });
  expect(['C1', 'C2', 'C3', 'C4', 'C5'].map((at) => value(at))).toEqual([2, 20, 28, 6, 8]);
  await following.backAndForth();
});

test('names and tables', async () => {
  const table: SheetTable = { id: 't', name: 'Sales', range: 'A1:B4', columns: [{ name: 'Item' }, { name: 'Price' }] };
  const following = await Following.of({
    S: {
      A1: 'Item', B1: 'Price', A2: 1, B2: 10, A3: 2, B3: 20, A4: 3, B4: 30,
      C2: '=Sales[[#This Row],[Price]]*2', C3: '=Sales[[#This Row],[Price]]*2', C4: '=Sales[[#This Row],[Price]]*Rate', D2: '=SUM(Sales[Price])', D3: '=SUM(Sales[Price])*Rate', D4: '=Later+1', E1: '=A3', E2: '=Rate',
    },
    T: { A1: '=SUM(Sales[Price])', A2: '=SUM(S!B2:B4)' },
  }, { names: [{ name: 'Rate', formula: 'S!$B$2' }] }, { tables: [table] });
  const { edit, value } = following;
  await edit({ insert: 'rows', at: 0, count: 2 });
  await edit([{ path: ['names'], at: 1, remove: 0, insert: [{ name: 'Later', formula: 'S!$B$5*2' }] }]);
  expect(value('D6')).toBe(41);
  await edit([{ path: ['names', 0, 'formula'], set: 'S!$B$6' }]);
  expect(value('E4')).toBe(30);
  await edit([{ path: ['sheets', 0, 'tables', 0, 'range'], set: 'A3:B5' }]);
  expect(value('T!A1')).toBe(30);
  await edit({ delete: 'rows', at: 4, count: 1 });
  await edit([{ path: ['names'], at: 0, remove: 1, insert: [] }]);
  await edit([{ path: ['sheets', 0, 'tables'], at: 0, remove: 1, insert: [] }]);
  expect(value('T!A1')).toBe('#REF!');
  await following.backAndForth();
});

test('what spills, array formulas, and what is in their way', async () => {
  const following = await Following.of({
    S: { ...NUMBERS, D1: '#=A1:A3*2', E1: { formula: 'A1:A3*3', array: 'E1:E3' }, F1: '=SUM(D1#)', G2: '#=SEQUENCE(4)', G4: 'here', H1: '=SUM(D1:D9)' }, T: { A1: '=SUM(S!D1#)', B2: '#=S!A1:B2' },
  });
  const { edit, value } = following;
  await edit({ insert: 'rows', at: 1, count: 1 });
  expect(['D1', 'D2', 'D4', 'F1', 'G3'].map((at) => value(at))).toEqual([2, 0, 6, 12, '#SPILL!']);
  await edit({ delete: 'rows', at: 4, count: 1 });
  expect(value('G3')).toBe(1);
  await edit({ insert: 'columns', at: 0, count: 2 });
  await edit({ delete: 'rows', at: 0, count: 1 });
  await following.backAndForth();
});

test('what depends on where it is, circles, places found by calculating, and other workbooks', async () => {
  const following = await Following.of({
    S: { ...NUMBERS, C1: '=ROW()+ROW(A5)', C2: '=OFFSET(A1,1,0)', C3: '=INDIRECT("A4")', C4: '=C5+1', C5: '=C4+1', D1: '=A1:INDEX(A1:A5,3)', D2: '=SUM(A1:INDEX(A1:A5,3))', D3: '=SUMIF(A1:A5,">2",B1)', D4: '=CELL("address",A3)', D5: '=[1]Data!A1+A1', E1: '=SUM(S:T!A1:A2)', E3: '=A:A*2' },
    T: { A1: 7 },
  }, { externals: [{ target: 'other.xlsx', sheets: [{ name: 'Data', cells: { A1: 3 } }] }] });
  const { edit } = following;
  await edit({ insert: 'rows', at: 2, count: 1 });
  await edit({ put: { A3: 9 } });
  await edit({ insert: 'rows', at: 0, count: 1 });
  await edit({ delete: 'rows', at: 3, count: 2 });
  await edit({ insert: 'columns', at: 1, count: 1 });
  await following.backAndForth();
});

test('the ends of the sheet', async () => {
  const following = await Following.of({ S: { ...NUMBERS, C1: '=SUM(A2:A1048576)', C2: '=A1048576', C3: '=A1048570+A1', C4: '=SUM(A1048560:A1048575)', C5: '=XFD1' } });
  const { edit } = following;
  await edit({ insert: 'rows', at: 3, count: 4 });
  await edit({ insert: 'columns', at: 3, count: 4 });
  await following.backAndForth();
});

test('edits while there is still something to be calculated', async () => {
  const cells = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`A${i + 1}`, i ? `=A${i}+1` : 1]));
  const following = await Following.of({ S: { ...cells, C1: '=SUM(A1:A300)' } });
  const { edit, value, calculation } = following;
  await edit({ put: { A1: 5 } }, false);
  expect(calculation.done).toBe(false);
  expect(value('A200')).toBe(200);         // as before, until there is a new one
  await edit({ insert: 'rows', at: 100, count: 1 }, false);
  expect(value('A201')).toBe(200);
  await edit({ put: { A50: 0 } }, false);
  await edit({ delete: 'rows', at: 10, count: 1 });
  await following.backAndForth();
});

test('what is looked at has its values first', async () => {
  const cells = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`B${i + 1}`, `=$A$1+${i}`]));
  const following = await Following.of({ S: { ...cells, A1: 1, C3000: '=SUM(B1:B5000)' } });
  const { edit, value, calculation } = following;
  calculation.sight = () => [{ sheet: 0, top: 2990, left: 0, bottom: 2995, right: 9 }];
  await edit({ put: { A1: 2 } }, false);
  expect(calculation.calculate()).toBe(false);
  expect(['B2992', 'B1', 'C3000'].map((at) => value(at))).toEqual([2993, 1, 12_502_500]);
  expect(calculation.calculate()).toBe(true);
  expect(value('C3000')).toBe(12_507_500);
  await following.backAndForth();
});

test('what had its value before its turn is told when a formula spills into its range later', async () => {
  const { edit, value, calculation } = await Following.of({ S: { A2: 7, B10: '=SUM(A4:A8)', D7: '=A2', E7: '=VLOOKUP(C1,B:D,1,FALSE)' } });
  expect(value('E7')).toBe(0);
  calculation.sight = () => [{ sheet: 0, top: 6, left: 4, bottom: 6, right: 4 }]; // E7, which finds the 0 of B10, while D7 waits
  await edit({ put: { A2: '#=SEQUENCE(3)' } });
  expect([value('B10'), value('E7')]).toEqual([3, '#N/A']);
});

test('a table that goes', async () => {
  const following = await Following.of({ S: { A1: 'Item', B1: 'Price', B2: 4 }, T: { A9: '=Sales[[#This Row],[Price]]+1', A10: '=SUM(Sales[Price])' } }, {}, {
    tables: [{ id: 't', name: 'Sales', range: 'A1:B2', columns: [{ name: 'Item' }, { name: 'Price' }] }],
  });
  expect([following.value('T!A9'), following.value('T!A10')]).toEqual(['#VALUE!', 4]);
  await following.edit({ delete: 'rows', at: 0, count: 2 });
  expect([following.value('T!A9'), following.value('T!A10')]).toEqual(['#REF!', '#REF!']);
  await following.backAndForth();
});

test('a formula within the cells that it adds up', async () => {
  const { edit, value } = await Following.of({ S: { D1: 5, B1: '=SUMIF(D1:D4,">3",A1:B1)', A3: '=SUMIF(D1:D4,">3",A$1)', A1: 1 } });
  expect(value('A3')).toBe(1);
  await edit({ put: { A1: 2, D2: 7, A2: 3 } });
  expect(value('A3')).toBe(5);
});

test('whole columns sorted: how far that goes is up to what is in them', async () => {
  const { edit, value } = await Following.of({ S: { A3: 4, A4: 5, C2: '#=SORT($A:$A)', D1: '=COUNTBLANK($A:$C)' } });
  expect(['C2', 'C3', 'C4', 'C5', 'C6'].map(value)).toEqual([4, 5, 0, 0, undefined]);
  await edit({ put: { C1: 1 } });
  await edit({ put: { D30: 1 } });
  expect(value('C6')).toBeUndefined();
});
