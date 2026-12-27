// Run explicitly with node --test test/interop/runner.spec.ts. No upstream documents needed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { writeZip } from '../../src/core/package/zip.ts';
import { Package } from '../../src/core/package/opc.ts';
import { permitsVba, projects } from './projects.ts';
import { createWorkbook } from '../../src/sheets/create.ts';
import { createPresentation } from '../../src/slides/create.ts';
import { createDocument } from '../../src/word/create.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { differences } from './compare.ts';
import { fixtureRoot, inventory, targets } from './history.ts';
import { aggregate } from './calc.ts';
import { batches, emptyStockChart, inherited } from './schemas.ts';

const command = (...args: string[]) =>
  spawnSync(process.execPath, [join(import.meta.dirname, '../interop.corpus.ts'), '--strict', ...args], { encoding: 'utf8', timeout: 30_000 });

test('every fixture has a safe, unique path under a pinned project', () => {
  const header = ['#', 'sample', 'https://github.com/LibreOffice/core', 'a'.repeat(40)].join('\t') + '\n';
  const row = ['b'.repeat(64), 'word', 'doc', 'tdf#111550', '-', '-', 'sample/test doc.doc'].join('\t');
  assert.ok(inventory(header + row)[0]!.source.endsWith('/test%20doc.doc'));
  assert.throws(() => inventory(header + row + '\n' + row), /Duplicate/);
  for (const path of ['../x', 'a/../b', 'a\\b', '/absolute']) assert.throws(() => inventory(header + row.replace('test doc.doc', path)));
});

test('project bytes and their link are preserved in macro-enabled containers', () => {
  for (const type of ['dotm', 'docm', 'xlsm', 'xltm', 'xlsb', 'pptm', 'ppsm', 'potm']) assert.ok(permitsVba(type));
  for (const type of ['xlsx', 'xls', 'docx', 'pptx']) assert.ok(!permitsVba(type));
  const pkg = new Package();
  const sheet = '/xl/workbook.xml', part = '/xl/vbaProject.bin', type = 'application/vnd.ms-office.vbaProject';
  pkg.set(sheet, 'application/vnd.ms-excel.sheet.macroEnabled.main+xml', '<workbook/>');
  pkg.relate('', 'officeDocument', sheet);
  assert.deepEqual(projects(pkg.write()), []);
  pkg.set(part, type, Uint8Array.of(1, 2));
  assert.throws(() => projects(pkg.write()), /not linked/);
  pkg.relate(sheet, 'vbaProject', part);
  const original = projects(pkg.write());
  assert.equal(original.length, 1);
  pkg.set(part, type, Uint8Array.of(1, 3));
  assert.notDeepEqual(projects(pkg.write()), original);
});

test('an archived workbook can be found by its exact upstream commit, date and issue', () => {
  for (const key of ['fc577bf99d46fb676a93972e52ed1c46bf9cf6e8', '2010-11-29', 'fdo#31741']) {
    const selected = command('--list', '--only', key);
    assert.equal(selected.status, 0, selected.stderr);
    const entry = JSON.parse(selected.stdout);
    assert.equal(entry.file, 'sheetjs-libreoffice/calc/external-ref/internal-ref-error-loaded-as-external.ods');
    assert.equal(entry.changed, '2010-11-29');
    assert.equal(entry.commit, 'https://github.com/SheetJS/libreoffice_test-files/commit/fc577bf99d46fb676a93972e52ed1c46bf9cf6e8');
    assert.deepEqual(entry.trackers, ['https://bugs.documentfoundation.org/show_bug.cgi?id=31741']);
  }
});

test('older releases use a separate cache and a pinned, version-specific Calc oracle', () => {
  const file = 'libreoffice-24.2.7.2/sc/qa/unit/data/functions/date_time/fods/time.fods';
  const selected = command('--list', '--only', file);
  assert.equal(selected.status, 0, selected.stderr);
  const entry = JSON.parse(selected.stdout);
  assert.equal(entry.file, file);
  assert.equal(entry.collection, 'LibreOffice release 24.2.7.2');
  assert.equal(entry.requireCalc, true);
  assert.equal(entry.calcSource, entry.source.split('/data/functions/')[0] + '/functions_test.cxx');
  assert.equal(fixtureRoot(file), join(LAB, 'cache', 'interop'));
  assert.equal(fixtureRoot('libreoffice-online/test/data/test.ods'), join(LAB, 'corpus'));
  const current = inventory().find((row) => row.file === file.replace('libreoffice-24.2.7.2/', 'libreoffice/'))!;
  assert.ok(current);
  assert.notEqual(current.sha256, entry.sha256);
});

test('validator batches keep every package once and isolate multi-million-cell sheets', () => {
  const sizes = [6, 6, 1, 14, 15, 10, 3];
  assert.deepEqual([...batches(sizes, (n) => n * 1_000_000)], [[6, 6], [1], [14], [15], [10], [3]]);
  assert.deepEqual([...batches(Array(401).fill(1), () => 1)].map((b) => b.length), [200, 200, 1]);
  assert.deepEqual([...batches([], () => 0)], []);
});

test('Python tests can be located by their upstream test module', () => {
  const selected = command('--list', '--only', 'tdf139974_more_16367_chars_in_cell_edit_mode.py');
  assert.equal(selected.status, 0, selected.stderr);
  const entry = JSON.parse(selected.stdout);
  assert.deepEqual(entry.issues, ['tdf#139974']);
  assert.match(entry.test, /sc\/qa\/uitest\/calc_tests3\/tdf139974_more_16367_chars_in_cell_edit_mode\.py#L19$/);
  assert.deepEqual(entry.planned, ['ods', 'xlsx']);
});

test('Apache GUI and UNO document links identify the pinned Java test and both export paths', () => {
  const entries = inventory();
  for (const [file, source, targetsExpected] of [
    ['testgui/data/pvt/complex_150p.odp', 'testgui/source/pvt/gui/Benchmark.java#L280', ['odp', 'pptx']],
    ['testuno/data/uno/sw/field/PageCountField.doc', 'testuno/source/fvt/uno/sw/field/PageCountField.java#L52', ['doc', 'docx']],
  ] as const) {
    const entry = entries.find((r) => r.file === 'openoffice/test/' + file);
    assert.ok(entry);
    const base = 'https://github.com/apache/openoffice/blob/085a44c2023a98250ef1ad97f49ab703c89f5773/test/';
    assert.equal(entry.source, base + file);
    assert.equal(entry.test, base + source);
    assert.deepEqual(targets(entry), targetsExpected);
  }
});

test('XML Spreadsheet inputs point back to Calc tests and run both export paths', () => {
  const selected = command('--list', '--format', 'xml-excel2003', '--only', '/sc/qa/unit/data/xml/');
  assert.equal(selected.status, 0, selected.stderr);
  const files = selected.stdout.trimEnd().split('\n').map((line) => JSON.parse(line));
  assert.equal(files.length, 17);
  for (const f of files) {
    assert.match(f.test, /\/sc\/qa\/unit\/subsequent_filters_test[234]?\.cxx#L\d+$/);
    assert.deepEqual(f.planned, ['xml-excel2003', 'xlsx']);
  }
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

test('retesting failures only selects known paths with the reviewed bytes', () => {
  mkdirSync(join(LAB, 'tmp'), { recursive: true });
  const dir = mkdtempSync(join(LAB, 'tmp', 'interop-')), path = join(dir, 'last.json');
  const [one, two] = inventory();
  const retry = (file: string, sha256: string) => {
    writeFileSync(path, JSON.stringify({ rows: [{ file, sha256, problems: [{}] }, { ...two, problems: [] }] }));
    return command('--list', '--failed', path);
  };
  try {
    const result = retry(one!.file, one!.sha256);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).file, one!.file);
    for (const [file, sha256] of [[one!.file, ''], ['../elsewhere', one!.sha256]] as const) {
      const rejected = retry(file, sha256);
      assert.equal(rejected.status, 1);
      assert.match(rejected.stderr, /Unknown or changed fixture/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('retrying a report reruns optional checks only on the pinned inventory', () => {
  mkdirSync(join(LAB, 'tmp'), { recursive: true });
  const dir = mkdtempSync(join(LAB, 'tmp', 'interop-')), path = join(dir, 'last.json');
  try {
    const file = inventory().find((f) => f.file.endsWith('/functions/text/fods/find.fods'))!;
    writeFileSync(path, JSON.stringify({ rows: [{ ...file, source: 'replaced', problems: [
      { stage: 'xlsx.validate.py' }, { stage: 'read', what: 'Calc B3' },
    ] }] }));
    const result = command('--list', '--failed', path);
    assert.equal(result.status, 0, result.stderr);
    const row = JSON.parse(result.stdout);
    assert.equal(row.checkPackage, true);
    assert.equal(row.requireCalc, true);
    assert.equal(row.source, file.source);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('only a matching diagnostic in the same part can be inherited', () => {
  const original = { stage: 'docx.validate.py', what: 'invalid 17', detail: 'word/header1.xml', count: 2 };
  assert.equal(inherited(original, [original]), true);
  assert.equal(inherited({ ...original, count: 1 }, [original]), true);
  for (const change of [{ what: 'invalid 18' }, { stage: 'docx.rules.py' }, { detail: 'word/header2.xml' }, { count: 3 }])
    assert.equal(inherited({ ...original, ...change }, [original]), false);
  const error = { ...original, detail: '' };
  assert.equal(inherited(error, [error]), false);
});

test('the native Excel exception requires the exact empty stock plot and its two axes', () => {
  const file = 'libreoffice/chart2/qa/extras/data/odt/testEmptyCharts.odt';
  const issue = { stage: 'docx.validate.py', detail: 'word/charts/chart5.xml',
    what: "Element 'hiLowLines': This element is not expected. Expected is ( ser )." };
  const zip = (content: string) => () => writeZip([{ name: issue.detail, data: Buffer.from(
    '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea>' +
    '<c:stockChart>' + content + '</c:stockChart></c:plotArea></c:chart></c:chartSpace>') }]);
  const plot = '<c:hiLowLines/><c:axId val="1"/><c:axId val="2"/>';
  assert.equal(emptyStockChart(file, issue, zip(plot)), true);
  assert.equal(emptyStockChart(file, issue, zip('<c:ser/>' + plot)), false);
  assert.equal(emptyStockChart(file, issue, zip('<c:hiLowLines/>')), false);
  assert.equal(emptyStockChart('unrelated.odt', issue, zip(plot)), false);
  for (const change of [{ detail: 'word/charts/chart2.xml' }, { count: 2 }, { what: 'other error' }])
    assert.equal(emptyStockChart(file, { ...issue, ...change }, zip(plot)), false);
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
  const filter = ['--list', '--only', 'libreoffice/sc/qa/unit/data/functions/text/fods/find.fods'];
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
  assert.equal(distinct.size, 79);
  assert.equal([...distinct.values()].reduce((n, ref) => n + ref.pages.length, 0), 226);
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
