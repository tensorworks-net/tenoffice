// Run with node --test test/interop/cells.spec.ts. The workbooks here need no corpus files.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { richText } from '../../src/core/text/text.ts';
import { createWorkbook, type NewSheet } from '../../src/sheets/create.ts';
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
