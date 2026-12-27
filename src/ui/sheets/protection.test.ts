import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { createWorkbook } from '../../sheets/create.ts';
import { enterValue } from '../../sheets/edit/enter.ts';
import { formatCells } from '../../sheets/edit/formats.ts';
import { protectSheet } from '../../sheets/edit/page.ts';
import { select } from '../../sheets/edit/selection.ts';
import { isRefused } from './protection.ts';

const open = createWorkbook({ sheets: [{ name: 'A', rows: [[1, { value: 2, format: { locked: false } }]] }] }), at = select(0, 'A1'), free = select(0, 'B1');
const kept = (allowed: readonly string[]) => applyAll(open, protectSheet(open, at, allowed).ops);

test('a protected sheet takes nothing but what it allows, and cells that are not locked', () => {
  const bold = formatCells(open, at, { font: { bold: true } }).ops, entered = enterValue(open, at, 3).ops;
  expect(isRefused(open, at, entered)).toBe(false);
  expect(isRefused(kept([]), at, entered)).toBe(true);
  expect(isRefused(kept([]), free, enterValue(open, free, 3).ops)).toBe(false);
  expect(isRefused(kept([]), at, bold, 'formatCells')).toBe(true);
  expect(isRefused(kept(['formatCells']), at, bold, 'formatCells')).toBe(false);
});

test('it can be opened again', () => {
  expect(isRefused(kept([]), at, protectSheet(kept([]), at, null).ops)).toBe(false);
});
