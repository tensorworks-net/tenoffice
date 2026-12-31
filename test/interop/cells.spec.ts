// Run with node --test test/interop/cells.spec.ts. The workbooks here need no corpus files.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { richText } from '../../src/core/text/text.ts';
import { createWorkbook, type NewSheet } from '../../src/sheets/create.ts';
import { calcBeta } from '../../src/sheets/formula/odf-beta.ts';
import { differences } from './compare.ts';

const book = (cells: NewSheet['cells'] = {}) => createWorkbook({ sheets: [{ name: 'Sheet', cells }] });

test('both added and lost formulas count, even with an unchanged cached answer', () => {
  const original = book({ C7: 3 }), now = book({ C7: { formula: '1+2', value: 3 } });
  assert.deepEqual(differences(original, now, 'xlsx'), [{ what: 'formula', detail: 'Sheet 1 C7 gained a formula' }]);
  assert.deepEqual(differences(now, original, 'xlsx'), [{ what: 'formula', detail: 'Sheet 1 C7 lost its formula' }]);
  assert.equal(differences(book(), book({ D2: { formula: 'A2+B2' } }), 'xlsx')[0]?.what, 'formula');
  assert.deepEqual(differences(now, book({ C7: { formula: '1+2' } }), 'xlsx'), []);
});

test('a new nonempty scalar is reported even when only the cell format existed', () => {
  const original = book({ D3: { format: { number: '0.00' } } });
  for (const value of [0, false, 'text', richText('rich'), { error: '#N/A' } as const]) {
    assert.deepEqual(differences(original, book({ D3: value }), 'xlsx'), [{ what: 'value', detail: 'Sheet 1 D3 gained a value' }]);
  }
  assert.equal(differences(book(), book({ XFD1048576: 0 }), 'xlsx')[0]?.what, 'value');
  assert.deepEqual(differences(book(), book({ A1: '', B1: richText(''), C1: { format: { number: '0' } } }), 'xlsx'), []);
});

const withFormula = (formula: string) => book({ E5: { formula, value: 3 } });

test('a changed formula fails even on equal cached values or unparseable input', () => {
  for (const [a, b] of [
    ['1+2', '1+3'], ['A1+B1', 'A2+B1'], ['A1+B1', '$A1+B1'], ['"Hi"', '"HI"'],
    ['SUM(A1:A3 B2:B5)', 'SUM(A1:A3,B2:B5)'], ['(1+2)*3', '1+2*3'],
    ['A1+', 'A1-'], ['A1+', 'A1'], ['BETA.DIST(2,8,10,1)', 'BETA.DIST(2,8,10,1,0,2)'],
    ['BETA.DIST(2,8,10,1)', 'BETA.DIST(2,8,10,1,0,)'], ['BETA.DIST(2,8,10,1,0,1)', 'BETADIST(2,8,10,0,1,1)'],
  ] as const) {
    assert.deepEqual(differences(withFormula(a), withFormula(b), 'ods'), [{ what: 'changed formula', detail: 'Sheet 1 E5' }]);
  }
});

test('syntax differences and ODF aliases preserve the expression', () => {
  assert.deepEqual(differences(withFormula('Sum( A1 , (2.00))'), withFormula('SUM(A1,2)'), 'xls'), []);
  for (const [a, b] of [['STDEV.S(A1:A3)', 'STDEV(A1:A3)'], ['BETA.DIST(2,8,10,1)', 'BETA.DIST(2,8,10,1,0,1)']] as const) {
    assert.deepEqual(differences(withFormula(a), withFormula(b), 'fods'), []);
    assert.equal(differences(withFormula(a), withFormula(b), 'xlsx')[0]?.what, 'changed formula');
  }
});

test('only exact Calc beta translations compare equal, including defaults and omitted arguments', () => {
  for (const formula of ['BETADIST(A1,1,1)', 'BETADIST(A1,2,1,,B1,D1)', 'BETA.DIST(A1,2,1,D1,,B1)', 'BETA.DIST(A1,2,1,D1)']) {
    const before = { ...withFormula(formula), dialect: 'opendocument' as const }, saved = calcBeta(formula);
    assert.notEqual(saved, formula);
    assert.deepEqual(differences(before, withFormula(saved), 'xlsx'), []);
    assert.equal(differences(withFormula(formula), withFormula(saved), 'xlsx')[0]?.what, 'changed formula');
    assert.equal(differences(before, withFormula(saved), 'ods')[0]?.what, 'changed formula');
    for (const changed of [
      saved.replace('A1', 'A2'), saved.replace('_twX<_twL', '_twX<=_twL'), saved.replace('_twLow,0', '_twLow,1'),
      saved.replace('_twH-_twL', '_twL-_twH'),
      formula.startsWith('BETA.DIST') ? saved.replace('_twSpan=0,#NUM!', '_twSpan=0,#VALUE!') : saved.replace('_twCdf,1,0', '_twCdf,0,1'),
      saved.replace(/_twBeta[CDM]/g, formula.startsWith('BETA.DIST') ? '_twBetaD' : '_twBetaM'),
    ]) assert.equal(differences(before, withFormula(changed), 'xlsx')[0]?.what, 'changed formula');
  }
});

test('only XLSX can drop the address of a deleted sheet', () => {
  const a = withFormula('#REF!A6'), lost = withFormula('#REF!');
  assert.deepEqual(differences(a, lost, 'xlsx'), []);
  for (const format of ['xls', 'xlsb']) assert.equal(differences(a, lost, format)[0]?.what, 'changed formula');
  for (const [before, after] of [[withFormula('A6'), lost], [lost, a], [a, withFormula('#REF!A7')]] as const)
    assert.equal(differences(before, after, 'xlsx')[0]?.what, 'changed formula');
});

test('only a known whole table in both workbooks may gain empty brackets', () => {
  const table = (formula: string) => createWorkbook({ sheets: [{
    name: 'Sheet', cells: { E5: { formula } },
    tables: [{ id: '1', name: 'Data', range: 'A1:A2', columns: [{ name: 'Item' }] }],
  }] });
  assert.deepEqual(differences(table('ROWS(Data)'), table('ROWS(Data[])'), 'xlsx'), []);
  for (const [a, b] of [
    [withFormula('ROWS(Data)'), table('ROWS(Data[])')], [table('ROWS(Data)'), withFormula('ROWS(Data[])')],
    [table('ROWS(Data)'), table('ROWS(Data[Item])')], [table('ROWS(Data)'), table('ROWS(Data[#All])')],
  ] as const) assert.equal(differences(a, b, 'xlsx')[0]?.what, 'changed formula');
});

test('shorten a known sheet in an XLSX reference without shortening external links or strings', () => {
  const long = 'Lettersabcdefghijklmnopqrstuvwxyz', short = long.slice(0, 31);
  const ref = (name: string, formula: string) => {
    const source = withFormula(formula); // ODS import can supply names Excel's workbook creator would reject.
    return { ...source, sheets: [{ ...source.sheets[0]!, name }] };
  };
  assert.deepEqual(differences(ref(long, long + '!A1'), ref(short, short + '!A1'), 'xlsx'), []);
  for (const f of [(s: string) => '[1]' + s + '!A1', (s: string) => '"' + s + '"', (s: string) => s + 'x!A1'])
    assert.equal(differences(ref(long, f(long)), ref(short, f(short)), 'xlsx')[0]?.what, 'changed formula');
});

test('a retained array formula can gain cached values only within its declared result range', () => {
  for (const dynamic of [false, true]) {
    const A1 = { formula: 'D1:E2', array: 'A1:B2', dynamic };
    const original = book({ A1 }), cached = { A1, A2: 0, B1: false, B2: 'result' };
    assert.deepEqual(differences(original, book(cached), 'xlsx'), []);
    for (const array of [undefined, 'A1:A2']) {
      const smaller = book({ A1: { ...A1, array } });
      assert.equal(differences(smaller, book(cached), 'xlsx')[0]?.what, 'value');
    }
    assert.deepEqual(differences(original, book({ ...cached, C2: 1 }), 'xlsx'), [{ what: 'value', detail: 'Sheet 1 C2 gained a value' }]);
    assert.equal(differences(original, book({ A1, B1: { formula: '1' } }), 'xlsx')[0]?.what, 'formula');
    assert.equal(differences(original, book({ A1: { ...A1, array: 'B1:C2' }, B1: 3 }), 'xlsx')[0]?.what, 'value');
  }
});
