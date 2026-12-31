// Formulas as the tokens of BIFF. What Excel writes for them is what must come out, down to whether a reference is taken as
// a value; and what a file has is to be the text again.
import { expect, test } from 'vitest';
import { Reader } from '../../../core/ole/biff/bytes.ts';
import { parse } from '../../formula/parse.ts';
import { readFormula, type Links } from './read.ts';
import { numberIn, writeFormula, type Targets, type WriteFormulaOptions } from './write.ts';

const names = ['total'];
const targets = (biff: 8 | 12): Targets => ({
  biff, sheet: ({ sheet }) => (sheet === 'Two' ? 1 : undefined), number: (name) => numberIn(biff, name),
  table: () => ({ type: 'error', value: '#REF!' }),
  name: ({ name }) => ({ index: names.indexOf(name) + 1 }),
  addIn: (name) => ({ index: (names.includes(name) ? names.indexOf(name) : names.push(name) - 1) + 1 }),
});
const links = (biff: 8 | 12): Links => ({
  biff,
  text: (tokens) =>
    (biff === 12 ? tokens.utf16(tokens.u16())
      : ((length, wide) => (wide ? tokens.utf16(length) : tokens.latin(length)))(tokens.u8(), tokens.u8())),
  sheet: (tokens) => (tokens.u16() === 1 ? 'Two!' : '#REF!'), name: (tokens) => names[tokens.u32() - 1] ?? '#NAME?',
  externalName: () => '#NAME?',
});
const write = (text: string, biff: 8 | 12 = 8, options: WriteFormulaOptions = { as: 'V' }) =>
  writeFormula(parse(text), targets(biff), options);
const hex = (text: string, options?: WriteFormulaOptions): string =>
  [...write(text, 8, options).tokens].map((byte) => byte.toString(16).padStart(2, '0')).join('');

test('formulas are the same text again', () => {
  const formulas = [
    'A1+$B$2*2', 'SUM(A1:C3,5)', 'IF(A1>1,"yes","no")', 'IF(A1,B1)', 'CHOOSE(2,A1,B1,C1)', '-A1^2%', '+A1',
    '{1,2;"a",TRUE;#N/A,-3}', 'Two!A1&"x"', 'Two!$A$1:B2', '(A1,B2:C3)', 'A1:C3 B2', 'OFFSET(A1,1,1):B5',
    'A:$C', '$2:5', 'total*2', 'mine(1,A1)', 'IF(A1,,2)', 'SUM((A1:A2,B1))', '"say ""hi"""', '1E+300', '0.1', 'TRUE', '#N/A',
    '#REF!', 'NOW()', 'A1=B1<>C1',
    ' A1', 'A1 +2', 'SUM( A1, 2 )', 'SUM(1, A1*12, B1:B2 C1, 5%, )', '( 1 + 1 )', 'SUM(A1) & "."', '1&mine(A1) &2', '  {2}',
    '  PI(  )', 'A1+ #N/A', 'A1\n+2',
  ];
  for (const biff of [8, 12] as const) {
    expect(formulas.map((formula) => {
      const { tokens, extra } = write(formula, biff);
      return readFormula(new Reader(tokens), new Reader(extra), links(biff));
    })).toEqual(formulas);
  }
});

test('what a function does with a reference is in its token', () => {
  // a reference, and a SUM of one argument has a token of its own
  expect(hex('SUM(A1:A3)')).toBe('250000020000c000c019100000');
  expect(hex('ABS(A1)')).toBe('44000000c0411800');                      // a value
  expect(hex('SUMPRODUCT(A1:A3)')).toBe('650000020000c000c04201e400');  // an array
  expect(hex('A1', { as: 'R' })).toBe('24000000c0');
  expect(hex('ABS(A1:A3)', { as: 'V', array: true })).toBe('650000020000c000c0611800');
});

// Wrong classes here give #VALUE! in Excel. These are its own tokens, but for the number of the name.
test('newer functions, which are names, take and give what Excel says they do', () => {
  const tokens = (text: string, options?: WriteFormulaOptions): string => [...write(text, 12, options).tokens].map((byte) => byte.toString(16).padStart(2, '0')).join('')
    .replace(/23.{6}00/g, 'name ').replace(/([246])5.{24}/g, (_, kind: string) => `${{ 2: 'R', 4: 'V', 6: 'A' }[kind]} `);
  expect(tokens('UNICODE(A1:A3)')).toBe('name V 4202ff00');
  expect(tokens('T.TEST(A1:A3,B1:B3,1,2)')).toBe('name A A 1e01001e02004205ff00');
  expect(tokens('STDEV.S(A1:A3,B1:B3)')).toBe('name R R 4203ff00');
  expect(tokens('SWITCH(A1:A3,B1:B3,C1:C3,D1:D3)')).toBe('name V V R V 4205ff00');
  expect(tokens('XLOOKUP(A1:A3,B1:B3,C1:C3)')).toBe('name V R R 4204ff00');
  expect(tokens('SUM(SORT(A1:A3))')).toBe('name A 6202ff0019100000');
  expect(tokens('SUM(IFS(A1:A3,B1:B3))')).toBe('name V R 2203ff0019100000');
  expect(tokens('SUMPRODUCT(COT(A1:A3))')).toBe('name A 6202ff004201e400');
  // FILTER is a command of macro sheets too
  expect(tokens('SUM(FILTER(A1:A3,A1:A3>1))')).toBe('name R A 1e01000d6203ff0019100000');
});

// As Excel 2021 writes them. Of one that is a value it takes the first, and one that is not is #VALUE! where a single value is wanted.
test.each([
  ['{13;17}', 'V'], ['{13;17}+{13;17}', 'VV'], ['SUMIF(A1:A2,{13;17},B1:B2)', 'V'],
  ['MATCH({13;17},A1:A2,0)', 'V'], ['ABS({13;17})', 'V'], ['INDEX({13;17},0)', 'A'], ['TRANSPOSE({13,17})', 'A'],
  ['{1,2}+1', 'V'], ['MONTH({1;2})', 'V'], ['MONTH(MONTH({1,2}))', 'V'], ['T({1,2})', 'V'], ['LOOKUP({1,2},{1,2})', 'VA'], ['VLOOKUP({1,2},A1:B5,{1,2})', 'VA'],
  ['SUM({1,2}+1)', 'A'], ['SUM(MONTH({1;2}))', 'A'], ['MONTH(SUM({1,2}))', 'A'], ['IF({1,0},2,3)', 'A'], ['CHOOSE(1,{1,2},4)', 'A'], ['IF(MONTH({1,2})>1,2,3)', 'A'],
  ['ROUND(IFERROR({1,2},3),{1,2})', 'AV'], ['CEILING.MATH({1,2},{1,2})', 'VV'], ['SUM(CEILING.MATH({1,2}))', 'A'], ['XLOOKUP({1,2},{1,2},{3,4})', 'VAA'], ['WORKDAY({1,2},1,{1,2})', 'VA'],
])('the arrays in %s are %s', (text, classes) => {
  // Excel 16.0 build 20326 writes the same constant classes in ordinary
  // formulas and fixed arrays. A PtgArray has 7 unused bytes in BIFF8, 14 in BIFF12.
  for (const biff of [8, 12] as const) for (const options of [{ as: 'V' }, { as: 'A', array: true }] as const) {
    const { tokens } = write(text, biff, options), padding = biff === 12 ? 14 : 7;
    let found = '';
    for (let i = 0; i + padding < tokens.length; i++) {
      const byte = tokens[i];
      if ((byte === 0x40 || byte === 0x60) && !tokens.subarray(i + 1, i + 1 + padding).some(Boolean)) {
        found += byte === 0x40 ? 'V' : 'A';
        i += padding;
      }
    }
    expect(found, biff + ' ' + options.as).toBe(classes);
  }
});

test('what is on the sheet of the cell has no sheet in front', () => {
  expect(hex('!$A$1', { as: 'R' })).toBe(hex('$A$1', { as: 'R' }));
});

test('jumps behind the choices', () => {
  expect(hex('IF(TRUE,1,2)')).toBe('1d0119020700' + '1e0100' + '19080a00' + '1e0200' + '19080300' + '42030100');
});

test('distances from a cell go around the edges, and whole columns have none in rows', () => {
  const near = { as: 'V', relativeTo: { row: 5, column: 2 } } as const;
  expect(hex('A1', near)).toBe('4cfbfffec0');
  expect(hex('$C$1', near)).toBe('4c00000200');
  expect(hex('$C:D', near)).toBe('4d0000ffff02000140');
  const { tokens, extra } = write('A1+$C:D', 8, near);
  expect(readFormula(new Reader(tokens), new Reader(extra), links(8), { row: 5, column: 2 }, true)).toBe('A1+$C:D');
  expect(readFormula(new Reader(tokens), new Reader(extra), links(8), { row: 6, column: 3 }, true)).toBe('B2+$C:E');
});

test('in a name places on other sheets are distances, and those at the end of the sheet go up and to the left', () => {
  const { tokens, extra } = write('Two!A1048572+Two!XFC$7+Two!$B2:B$3', 8, { as: 'R' });
  expect(readFormula(new Reader(tokens), new Reader(extra), links(8))).toBe('Two!A1048572+Two!XFC$7+Two!$B2:B$3');
  expect(readFormula(new Reader(tokens), new Reader(extra), links(8), { row: 9, column: 9 })).toBe('Two!A65532+Two!IU$7+Two!$B2:B$3');
  expect(() => write('Two!A1048572', 8, { as: 'V', here: { row: 0, column: 0 } })).toThrow();
});

test('damaged tokens are an error, and never more', () => {
  const { tokens } = write('IF(A1>1,SUM(A1:C3,5),"no")');
  for (let i = 0; i < tokens.length; i++) {
    for (const byte of [0, 0x19, 0x20, 0x42, 0xff]) {
      const broken = tokens.slice();
      broken[i] = byte;
      try {
        readFormula(new Reader(broken), new Reader(new Uint8Array(0)), links(8));
      } catch (error) { expect(error).toBeInstanceOf(RangeError); }
    }
  }
});
