// Opt-in release tests. See docs/interop.md for data, scope, sources and interpreting failures.
// ./dev node test/interop.corpus.ts [--examples] [--app word] [--only tdf#168598] [--report /path/to/results.json]
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { runInPool } from '../tools/compare/pool.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { cases, rejections } from './interop/cases.ts';
import { calcSource } from './interop/calc.ts';
import type { Result } from './interop/check.ts';
import { attachments, fixtureRoot, inventory, references, releaseFile, targets, tracker, type Fixture } from './interop/history.ts';
import { origins } from './interop/origins.ts';
import { stagePackages } from './interop/schemas.ts';

const { values } = parseArgs({ options: {
  app: { type: 'string' }, only: { type: 'string' }, format: { type: 'string' }, examples: { type: 'boolean' },
  root: { type: 'string' }, report: { type: 'string' }, failed: { type: 'string' }, list: { type: 'boolean' }, strict: { type: 'boolean' },
  references: { type: 'boolean' }, schemas: { type: 'boolean' }, 'all-schemas': { type: 'boolean' }, 'require-calc': { type: 'boolean' },
  jobs: { type: 'string', default: '2' }, timeout: { type: 'string' }, sample: { type: 'string' }, attachments: { type: 'boolean' },
} });
const every = inventory(), names = new Set(every.map((f) => f.file));
const matches = attachments(every), office = references(every);
const calcFiles = new Set(every.filter((f) => calcSource(f)).map((f) => f.file));
// These files have passed Calc's own B3 check with caches cleared. Protect each one
// individually, including on first open, even when another file has improved.
const required = new Set(readFileSync(new URL('./interop/calc-expected.txt', import.meta.url), 'utf8')
  .trimEnd().split(/\r?\n/).map((path) => 'libreoffice/sc/qa/unit/data/functions/' + path));
for (const file of readFileSync(new URL('./interop/calc-release-expected.txt', import.meta.url), 'utf8').trimEnd().split(/\r?\n/))
  required.add(file);
for (const file of required) assert.ok(calcFiles.has(file), 'Missing Calc function test ' + file);
if (values.strict) {
  // An incomplete update of either TSV must not silently shrink the release run.
  assert.equal(every.length, 10665, 'Review the document inventory for this revision');
  const older = every.filter((f) => releaseFile(f.file));
  assert.equal(older.length, 1118, 'Review older versions of the regression files');
  assert.equal(new Set(older.map((f) => f.collection)).size, 30, 'Review the LibreOffice release tags');
  assert.equal(every.filter((f) => f.test?.includes('.cxx#')).length, 7641, 'Review the C++ regression sources');
  assert.equal(every.filter((f) => f.test?.includes('.py#')).length, 352, 'Review the Python regression sources');
  assert.equal(every.filter((f) => f.test?.includes('.java#')).length, 63, 'Review the Java regression sources');
  assert.equal(new Set([...matches.values()].flat()).size, 1215, 'Review the attachment index for this revision');
  assert.equal(office.size, 79, 'Review the Office measurements for this revision');
  assert.equal(new Set(every.map((f) => f.sha256)).size, 10471, 'Check the number of distinct fixtures');
  const changed = every.filter((f) => f.commit);
  assert.equal(changed.length, 375, 'Review the archived LibreOffice paths');
  assert.equal(new Set(changed.map((f) => f.commit)).size, 163, 'Review the archived LibreOffice commits');
  assert.equal(calcFiles.size, 1169, 'Review the Calc function inventory');
  assert.equal(required.size, 668, 'Review the required Calc results');
  assert.equal([...required].filter(releaseFile).length, 361, 'Review the required results in older Calc versions');
  assert.equal(cases.size, 869, 'Check for missing regression files');
  assert.equal([...cases.values()].flat().length, 870, 'Check for missing regression cases');
  assert.equal(rejections.size, 20, 'Review the expected errors');
  assert.equal(every.reduce((n, f) => n + (rejections.has(f.file) ? 0 : targets(f).length), 0), 17336, 'Review the planned saves');
  const indexed = new Map(every.map((item) => [item.file, item.issues]));
  for (const [file, origin] of origins) assert.deepEqual(indexed.get(file), origin.issues, 'Review the source commits for ' + file);
}
const links = (fixture: Fixture) => fixture.issues.flatMap((id) => /^(tdf|fdo)#/.test(id) ? matches.get(fixture.sha256 + ':' + id.slice(4)) ?? [] : []);
for (const file of rejections.keys()) assert.ok(names.has(file) && !cases.has(file), 'Missing or conflicting rejection test ' + file);
for (const [file, examples] of cases) {
  assert.ok(names.has(file), 'Missing example in history.tsv: ' + file);
  for (const item of examples) assert.ok(item.title && item.issue && item.source.startsWith('https://'), 'Missing source for ' + file);
}
const jobs = Number(values.jobs), timeout = Number(values.timeout ?? 30) * 1000, sample = Number(values.sample ?? every.length);
for (const n of [jobs, timeout, sample]) assert.ok(Number.isSafeInteger(n) && n > 0, 'Expected a positive number');
const root = values.root ?? join(LAB, 'corpus'), only = values.only?.toLowerCase();
const location = (file: string) => values.root ?? fixtureRoot(file);
// A report is a filter over the pinned inventory. Never take paths, hashes
// or expectations for a new run from the previous run's results.
const failed = new Set<string>(), retryCalc = new Set<string>();
let allSchemas = values['all-schemas'];
if (values.failed !== undefined) {
  const indexed = new Map(every.map((f) => [f.file, f.sha256]));
  const previous = JSON.parse(readFileSync(values.failed, 'utf8'));
  assert.ok(Array.isArray(previous.rows), 'Expected an interop report');
  for (const { file, sha256, problems } of previous.rows) {
    assert.ok(Array.isArray(problems), 'Missing problems list in report');
    if (!problems.length) continue;
    assert.ok(indexed.has(file) && indexed.get(file) === sha256, 'Unknown or changed fixture in report: ' + file);
    failed.add(file);
    // A retry must still run the optional check that failed. Scripts, input paths
    // and calculation expectations always come from the current suite.
    for (const { stage, what } of problems) {
      if (stage === 'validation' || /\.py$/.test(stage)) allSchemas = true;
      if (what === 'Calc B3') retryCalc.add(file);
    }
  }
}
const eligible = every.filter((fixture) => {
  const { file, app, format, issues, labels, sha256 } = fixture;
  if (values.failed !== undefined && !failed.has(file)) return false;
  if ((values.app && app !== values.app) || (values.format && format !== values.format)) return false;
  if (values.examples && !cases.has(file) && !rejections.has(file)) return false;
  if (values.attachments && !links(fixture).length) return false;
  if (values.references && !office.has(sha256)) return false;
  if (values['require-calc'] && !calcFiles.has(file)) return false;
  const terms = [file, fixture.collection ?? '', fixture.test ?? '', fixture.commit ?? '', fixture.changed ?? '',
    sha256, ...issues, ...labels, ...links(fixture),
    ...(cases.get(file) ?? []).flatMap((c) => [c.title, c.issue])];
  return !only || terms.some((s) => s.toLowerCase().includes(only));
});
assert.ok(eligible.length, 'No matching fixtures');
const chosen = sample >= eligible.length ? eligible : Array.from({ length: sample }, (_, i) => eligible[Math.floor(i * eligible.length / sample)]!);
const detail = (fixture: Fixture) => ({
  ...fixture, trackers: fixture.issues.map(tracker), expectedRejection: rejections.get(fixture.file),
  planned: rejections.has(fixture.file) ? [] : targets(fixture),
  ...(calcFiles.has(fixture.file) && { calcSource: calcSource(fixture),
    requireCalc: required.has(fixture.file) || !!values['require-calc'] || retryCalc.has(fixture.file) }),
  checkPackage: !rejections.has(fixture.file) && (!!allSchemas || !!values.schemas && cases.has(fixture.file)),
  attachments: links(fixture), commits: origins.get(fixture.file)?.commits, reference: office.get(fixture.sha256),
  examples: cases.get(fixture.file)?.map(({ title, issue, source, office }) => ({ title, issue, source, office })),
});
const total = chosen.length;
console.error(total, 'files,', new Set(chosen.flatMap((f) => f.issues)).size, 'issue references,',
  chosen.reduce((n, f) => n + (cases.get(f.file)?.length ?? 0), 0), 'specific cases');
if (values.list) {
  for (const item of chosen) console.log(JSON.stringify(detail(item)));
} else {
  // The small lab stores one copy under its canonical name. A different hash still fails in the worker.
  const copies = new Map<string, string>();
  if (!values.root && chosen.some((f) => !existsSync(join(location(f.file), f.file))) && existsSync(join(root, 'index.json'))) {
    const byHash = new Map((await corpus()).map((d) => [d.sha256, d.path]));
    for (const f of chosen) {
      const path = byHash.get(f.sha256);
      if (path && path !== f.file && !existsSync(join(location(f.file), f.file))) copies.set(f.file, path);
    }
  }
  const results = new Map<string, Result>();
  const folder = (file: string) => copies.has(file) ? root : location(file);
  const packages = values.schemas || allSchemas ? stagePackages(chosen, allSchemas) : undefined;
  try {
    const tasks = chosen.map((fixture) => ({
      fixture, root: folder(fixture.file), copy: copies.get(fixture.file),
      reference: office.get(fixture.sha256), output: packages?.paths.get(fixture.file),
    }));
    // The performance suites include 2.4 million cells, a chart fed by 262,000
    // formulas and 19 complex sheets. Respect an explicit timeout for every input.
    const groups = Map.groupBy(tasks, ({ fixture: { file } }) => {
      const benchmark = file.startsWith('sheetjs-libreoffice/calc/perf/') || file.startsWith('openoffice/test/testgui/data/pvt/');
      return values.timeout === undefined && benchmark ? 90_000 : timeout;
    });
    for (const [budget, group] of groups) {
      await runInPool(join(import.meta.dirname, 'interop/worker.ts'), group, { jobs, timeout: budget }, ({ fixture }, answer) => {
        const result: Result = typeof answer === 'string' ?
          { saved: [], checks: 0, problems: [{ stage: 'fixture or worker', what: 'error', detail: answer }] } : answer as Result;
        results.set(fixture.file, result);
        if (results.size % 250 === 0) console.error(results.size, 'of', total);
      });
    }
    packages?.validate(results, ({ file }) => join(folder(file), copies.get(file) ?? file));
  } finally {
    packages?.remove();
  }
  const rows = chosen.map((f) => ({ ...detail(f), copy: copies.get(f.file), ...results.get(f.file)! }));
  for (const row of rows) {
    if (row.problems.length) continue;
    if (!!row.expectedRejection !== !!row.refused || row.saved.join() !== row.planned.join())
      row.problems.push({ stage: 'coverage', what: 'unexpected saves', detail: 'Expected ' + row.planned.join() + ', got ' + row.saved.join() });
    if (row.refused) continue;
    if (row.checkPackage && row.validators?.length !== (row.app === 'sheets' ? 1 : 2))
      row.problems.push({ stage: 'validation', what: 'incomplete run', detail: 'Missing validator result' });
    if (row.calcSource) {
      if (row.calc?.length !== 1 + row.planned.length)
        row.problems.push({ stage: 'coverage', what: 'missing calculation', detail: 'Expected B3 at each stage' });
      // A conversion must not break a successful Calc test. Some tests require Calc-specific
      // behavior. Keep their outcomes visible independently from Office conformance.
      if (row.calc?.[0]?.passed || row.requireCalc) {
        for (const { stage, passed, result } of row.calc ?? []) if (!passed)
          row.problems.push({ stage, what: 'Calc B3', detail: 'Expected TRUE, got ' + JSON.stringify(result) });
      }
    }
    const expected = (row.examples ?? []).reduce((n, example) => n + 2 + Number(row.planned.length > 1 && example.office === true), 0);
    if (row.reference && row.matchedPages !== row.reference.pages.length)
      row.problems.push({ stage: 'coverage', what: 'missing Office check', detail: row.reference.pdf });
    if (row.checks !== expected)
      row.problems.push({ stage: 'coverage', what: 'incomplete run', detail: row.checks + ' of ' + expected + ' checks' });
  }
  const failures = rows.flatMap((row) => row.problems.map((p) => ({ ...p, file: row.file, issues: row.issues })));
  const summary = {
    files: total, distinctFiles: new Set(rows.map((r) => r.sha256)).size,
    officePageSizesMatched: new Set(rows.filter((r) => r.matchedPages).map((r) => r.sha256)).size,
    packagesChecked: rows.filter((r) => r.validators?.length).length,
    schemaChecks: rows.reduce((n, r) => n + (r.validators?.length ?? 0), 0),
    inheritedFindings: rows.reduce((n, r) => n + (r.inherited?.length ?? 0), 0),
    officeExceptions: rows.reduce((n, r) => n + (r.officeExceptions?.length ?? 0), 0),
    calcWorkbooks: rows.filter((r) => r.calcSource).length,
    calcAgreements: rows.filter((r) => r.calc?.length === 1 + r.planned.length && r.calc.every((check) => check.passed)).length,
    attachmentLinks: new Set(rows.flatMap((r) => r.attachments)).size, refusedAsExpected: rows.filter((r) => r.refused).length,
    reopened: rows.reduce((n, r) => n + r.saved.length, 0), checksPassed: rows.reduce((n, r) => n + r.checks, 0),
    failures: failures.length, failedFiles: new Set(failures.map((p) => p.file)).size,
  };
  if (values.report) await writeFile(values.report, JSON.stringify({ summary, rows }, null, 2) + '\n');
  if (summary.inheritedFindings) console.error(summary.inheritedFindings, 'schema findings also present in the input package. See --report for details.');
  for (const row of rows) for (const p of row.officeExceptions ?? [])
    console.error('Verified Office exception', row.file, p.stage, p.what, p.detail);
  for (const { issues, file, stage, what, detail } of failures) console.error(issues.join(',') || 'QA', file, stage, what, detail);
  console.log(JSON.stringify(summary));
  if (failures.length || results.size !== total) process.exitCode = 1;
}
