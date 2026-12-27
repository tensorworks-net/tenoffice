// Read results only, never formulas, from complex.ps1. Calculate an independent workbook here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorkbook } from '../../src/sheets/create.ts';
import { Calculation } from '../../src/sheets/formula/calculation.ts';
import { excelComplex } from '../../test/interop/sheets-uno.ts';

const [answers, ...lines] = readFileSync(0, 'utf8').trim().split(/\r?\n/);
assert.deepEqual(JSON.parse(answers!), excelComplex, 'Excel control results changed');
assert.equal(lines.length, 1200, 'Incomplete division matrix');
const numerators = ['1', '"3+4i"', '"-5+12i"', '"0.121-0.36i"', '"2.881+9.101i"', '"-1.75i"'];
const data = lines.map((line) => line.split('|'));
const rows = data.map(([a, b, ...expected], i) => {
  assert.equal(expected.length, numerators.length);
  assert.ok(Number.isFinite(Number(a)) && Number.isFinite(Number(b)));
  return [Number(a), Number(b), ...numerators.map((n) => ({
    formula: 'IMDIV(' + n + ',COMPLEX(A' + (i + 1) + ',B' + (i + 1) + '))',
  }))];
});
const calc = new Calculation(createWorkbook({ sheets: [{ name: 'XY', rows }] }), { all: true });
await calc.finish();
let exact = 0;
for (const [i, answers] of data.entries()) for (const [j, expected] of answers.entries()) {
  if (j < 2) continue;
  const actual = calc.value(0, i, j);
  if (actual === expected) { exact++; continue; }
  // The two signs of (2.881+9.101i)/(22+i) can differ at the last decimal.
  const sign = Number(answers[0]) < 0 ? '-' : '+';
  const prefix = (sign === '-' ? sign : '') + '0.149449484536082' + sign;
  assert.equal(numerators[j - 2], '"2.881+9.101i"');
  assert.equal(Math.abs(Number(answers[0])), 22);
  assert.equal(Number(answers[0]), 22 * Number(answers[1]));
  assert.equal(expected, prefix + '0.406888659793815i');
  assert.equal(actual, prefix + '0.406888659793814i');
}
console.log('26 complex controls verified, ' + exact + ' of 7200 IMDIV results match Excel exactly');
