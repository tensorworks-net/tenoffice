// Run explicitly with node --test test/interop/runner.spec.ts. No upstream documents needed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createWorkbook } from '../../src/sheets/create.ts';
import { createPresentation } from '../../src/slides/create.ts';
import { createDocument } from '../../src/word/create.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { differences } from './compare.ts';
import { inventory, targets } from './history.ts';
import { aggregate } from './calc.ts';

const command = (...args: string[]) =>
  spawnSync(process.execPath, [join(import.meta.dirname, '../interop.corpus.ts'), '--strict', ...args], { encoding: 'utf8', timeout: 30_000 });

test('every fixture has a safe, unique path under a pinned project', () => {
  const header = ['#', 'sample', 'https://github.com/LibreOffice/core', 'a'.repeat(40)].join('\t') + '\n';
  const row = ['b'.repeat(64), 'word', 'doc', 'tdf#111550', '-', '-', 'sample/test doc.doc'].join('\t');
  assert.ok(inventory(header + row)[0]!.source.endsWith('/test%20doc.doc'));
  assert.throws(() => inventory(header + row + '\n' + row), /Duplicate/);
  for (const path of ['../x', 'a/../b', 'a\\b', '/absolute']) assert.throws(() => inventory(header + row.replace('test doc.doc', path)));
});

test('the release command resolves attachment and QA links offline and refuses an empty selection', () => {
  const match = command('--list', '--attachments', '--only', 'attachment.cgi?id=162579');
  assert.equal(match.status, 0, match.stderr);
  const entry = JSON.parse(match.stdout);
  assert.deepEqual(entry.issues, ['tdf#134455']);
  assert.match(entry.test, /subsequent_filters_test2\.cxx#L1234$/);
  assert.ok(entry.attachments.includes('https://bugs.documentfoundation.org/attachment.cgi?id=162579'));
  const missing = command('--list', '--only', 'does-not-exist-anywhere');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /No matching fixtures/);
});

test('the planned formats are independent of how many saves the worker completes', () => {
  assert.deepEqual(targets({ app: 'sheets', format: 'xlt' }), ['xls', 'xlsx']);
  assert.deepEqual(targets({ app: 'sheets', format: 'xlsb' }), ['xlsb', 'xlsx']);
  assert.deepEqual(targets({ app: 'word', format: 'rtf' }), ['rtf', 'docx']);
  assert.deepEqual(targets({ app: 'slides', format: 'odp' }), ['odp', 'pptx']);
  for (const format of ['pptx', 'pptm', 'potm', 'ppsx']) assert.deepEqual(targets({ app: 'slides', format }), [format]);
  const selected = command('--list', '--only', 'ms_excel_biff2_encrypted_xor.xls');
  assert.equal(selected.status, 0, selected.stderr);
  const record = JSON.parse(selected.stdout);
  assert.equal(record.expectedRejection.reason, 'password');
  assert.deepEqual(record.planned, []);
});

test('Calc self-checks recalculate and reject a cached TRUE from a foreign function', async () => {
  const withB3 = (formula: string) => createWorkbook({ sheets: [{ name: 'Sheet1', cells: {
    B3: { value: true, formula: 'AND(B8:B9)' }, B8: { formula, value: true }, B9: true,
  } }] });
  assert.equal((await aggregate(withB3('2+2=4'), 'read')).passed, true);
  const book = withB3('UNKNOWNFUNCTION()');
  assert.equal((await aggregate(book, 'read')).passed, false);
  assert.equal(book.sheets[0]!.grid.cell(7, 1)?.value, true);
  await assert.rejects(aggregate(createWorkbook({ sheets: [{ name: 'Sheet1', cells: { B3: true } }] }), 'read'), /Missing Calc/);
});

test('B3 is required for established agreements and optionally for Excel-specific differences', () => {
  const positive = command('--list', '--only', '/sequence.fods');
  assert.equal(positive.status, 0, positive.stderr);
  assert.equal(JSON.parse(positive.stdout).requireCalc, true);
  const filter = ['--list', '--only', '/functions/text/fods/find.fods'];
  const excel = command(...filter), calc = command(...filter, '--require-calc');
  assert.equal(excel.status, 0, excel.stderr);
  assert.equal(calc.status, 0, calc.stderr);
  assert.equal(JSON.parse(excel.stdout).requireCalc, false);
  assert.equal(JSON.parse(calc.stdout).requireCalc, true);
});

test('the Office filter exposes measured dimensions and identifies each source PDF', () => {
  const result = command('--list', '--references');
  assert.equal(result.status, 0, result.stderr);
  const list = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
  const distinct = new Map(list.map(({ sha256, reference }) => [sha256, reference]));
  assert.equal(distinct.size, 76);
  assert.equal([...distinct.values()].reduce((n, ref) => n + ref.pages.length, 0), 197);
  for (const { pdf, pages } of distinct.values()) {
    assert.match(pdf, /^[0-9a-f]{64}$/);
    for (const page of pages) assert.ok(page.width > 0 && page.height > 0);
  }
});

test('an older filename resolves to the issue named by its original commit', () => {
  const result = command('--list', '--only', 'n90223RT.pptx');
  assert.equal(result.status, 0, result.stderr);
  const record = JSON.parse(result.stdout);
  assert.deepEqual(record.issues, ['tdf#165995']);
  assert.deepEqual(record.trackers, ['https://bugs.documentfoundation.org/show_bug.cgi?id=165995']);
  assert.ok(record.commits[0].endsWith('/a2c58edd20f243697a0790d323816094e319b2a7'));
});

test('even a document expected to be refused must exist and match its hash', () => {
  mkdirSync(join(LAB, 'tmp'), { recursive: true });
  const root = mkdtempSync(join(LAB, 'tmp', 'interop-'));
  const file = 'libreoffice/sw/qa/extras/odfimport/data/forcepoint108.fodt';
  const verify = (reason: RegExp) => {
    const result = command('--root', root, '--only', file);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, reason);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.failedFiles, 1);
    assert.equal(summary.refusedAsExpected, 0);
  };
  try {
    verify(/ENOENT/);
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), '<bad>');
    verify(/SHA-256 differs/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the common checks detect lost text even when paragraph and slide counts agree', () => {
  assert.equal(differences(createDocument('abc'), createDocument('abc!'), 'docx')[0]?.what, 'text');
  const slides = (title: string) => createPresentation({ slides: [{ title }] });
  assert.equal(differences(slides('abc'), slides('ac'), 'pptx')[0]?.what, 'text');
});

test('a moved merge, formula replaced by its answer and changed scalar all fail', () => {
  const before = createWorkbook({ sheets: [{ name: 'One', merges: ['A1:A2'], cells: { B1: { formula: '1+1' }, C1: 3 } }] });
  const after = createWorkbook({ sheets: [{ name: 'One', merges: ['A2:A3'], cells: { B1: 2, C1: 4 } }] });
  assert.deepEqual(differences(before, after, 'xlsx').map((item) => item.what).sort(), ['formula', 'merges', 'value']);
});
