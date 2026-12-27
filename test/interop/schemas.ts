// Validate exactly the bytes used in the round trip. Stage the curated set by default.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { child, elements, parseXml } from '../../src/core/package/xml.ts';
import { readZip } from '../../src/core/package/zip.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { cases, rejections } from './cases.ts';
import type { Problem, Result } from './check.ts';
import { officeFormat as format, targets, type Fixture } from './history.ts';

type Answers = Record<string, Problem[]>;

// An archive with 2.4 million cells can take half a minute to validate on its
// own. Bound both the bytes and the argument count under each time limit.
export function* batches<T>(items: T[], sizeOf: (item: T) => number): Generator<T[]> {
  let start = 0, bytes = 0;
  for (const [i, item] of items.entries()) {
    const size = sizeOf(item);
    if (i > start && (i - start >= 200 || bytes + size > 12_000_000)) {
      yield items.slice(start, i);
      start = i;
      bytes = 0;
    }
    bytes += size;
  }
  if (start < items.length) yield items.slice(start);
}

function inspect(script: string, paths: string[]): Answers {
  if (!paths.length) return {};
  const args = ['-I', join(import.meta.dirname, 'validate.py'), script, ...paths];
  const answers: Answers = JSON.parse(execFileSync(join(LAB, 'venv/bin/python'), args, {
    encoding: 'utf8', timeout: 120_000, maxBuffer: 8_000_000,
  }));
  for (const path of paths) {
    const file = basename(path), findings = answers[file];
    if (!Array.isArray(findings) || !findings.every((p) =>
      typeof p.what === 'string' && typeof p.detail === 'string' && Number.isSafeInteger(p.count) && p.count! > 0))
      throw Error(script + ' returned incomplete results for ' + file);
    answers[file] = findings.map(({ what, detail, count }) => ({ stage: script, what, detail, ...(count !== 1 && { count }) }));
  }
  return answers;
}

// Excel 2021 writes an empty stock chart with hiLowLines and both axes after the last
// series is deleted (tools/office/charts.ps1). CT_StockChart requires at least three.
// Restrict this observation to the corresponding empty plot in the upstream example.
export function emptyStockChart(file: string, issue: Problem, bytes: () => Uint8Array): boolean {
  if (file !== 'libreoffice/chart2/qa/extras/data/odt/testEmptyCharts.odt' ||
      issue.stage !== 'docx.validate.py' || issue.detail !== 'word/charts/chart5.xml' || (issue.count ?? 1) !== 1 ||
      issue.what !== "Element 'hiLowLines': This element is not expected. Expected is ( ser ).") return false;
  const part = readZip(bytes()).get(issue.detail);
  if (!part) return false;
  const plot = child(parseXml(part.read()), 'c:chart', 'c:plotArea', 'c:stockChart');
  return elements(plot).map((e) => e.name).join() === 'c:hiLowLines,c:axId,c:axId';
}

export function inherited(issue: Problem, source: readonly Problem[]): boolean {
  // Missing part names include exceptions thrown in the validator. Never accept those.
  return !!issue.detail && source.some((p) => p.stage === issue.stage && p.detail === issue.detail &&
    p.what === issue.what && (p.count ?? 1) >= (issue.count ?? 1));
}

export function stagePackages(chosen: readonly Fixture[], all = false) {
  const casesToCheck = chosen.filter(({ file }) => all ? !rejections.has(file) : cases.has(file));
  if (!casesToCheck.length) throw Error('No positive examples selected for schema validation');
  mkdirSync(join(LAB, 'tmp'), { recursive: true });
  const dir = mkdtempSync(join(LAB, 'tmp/interop-'));
  const paths = new Map(casesToCheck.map((item, i) => [item.file, join(dir, i + '.' + targets(item).at(-1))]));
  return {
    paths,
    remove: () => rmSync(dir, { recursive: true, force: true }),
    validate(results: Map<string, Result>, source: (item: Fixture) => string) {
      for (const [app, fixtures] of Map.groupBy(casesToCheck, (item) => item.app)) {
        const submitted = fixtures.filter(({ file }) => {
          if (existsSync(paths.get(file)!)) return true;
          results.get(file)!.problems.push({ stage: 'validation', what: 'no package', detail: format[app] });
          return false;
        });
        const scripts = app === 'sheets' ? ['validate'] : ['validate', 'rules'];
        for (const batch of batches(submitted, ({ file }) => statSync(paths.get(file)!).size)) for (const name of scripts) {
          const script = format[app] + '.' + name + '.py';
          const outputs = batch.map(({ file }) => paths.get(file)!);
          const answers = inspect(script, outputs);
          // Compare only uncurated, same-format packages that actually raised a finding.
          // Recheck the bytes to make sure the input has not changed since the worker ran.
          const inputs = new Map<string, string>();
          for (const [j, fixture] of batch.entries()) {
            const saved = basename(outputs[j]!);
            if (!answers[saved]!.length || cases.has(fixture.file) || targets(fixture).length !== 1) continue;
            const bytes = readFileSync(source(fixture)), path = join(dir, 'original-' + saved);
            if (createHash('sha256').update(bytes).digest('hex') !== fixture.sha256) throw Error('Changed input ' + fixture.file);
            writeFileSync(path, bytes);
            inputs.set(saved, path);
          }
          const originals = inspect(script, [...inputs.values()]);
          for (const [j, { file }] of batch.entries()) {
            const result = results.get(file)!, output = outputs[j]!, saved = basename(output), input = inputs.get(saved);
            (result.validators ??= []).push(script);
            for (const issue of answers[saved]!) {
              if (input && inherited(issue, originals[basename(input)]!)) (result.inherited ??= []).push(issue);
              else if (emptyStockChart(file, issue, () => readFileSync(output))) (result.officeExceptions ??= []).push(issue);
              else result.problems.push(issue);
            }
          }
        }
      }
    },
  };
}
