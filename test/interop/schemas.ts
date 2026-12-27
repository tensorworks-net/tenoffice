// Validate exactly the bytes used in the round trip. Only the curated set is staged on disk.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { LAB } from '../../tools/corpus/source.ts';
import { cases } from './cases.ts';
import type { Result } from './check.ts';
import { officeFormat as format, type Fixture } from './history.ts';

type Answers = Record<string, Record<string, string>>;

export function stagePackages(chosen: readonly Fixture[]) {
  const casesToCheck = chosen.filter((item) => cases.has(item.file));
  if (!casesToCheck.length) throw Error('No positive examples selected for schema validation');
  mkdirSync(join(LAB, 'tmp'), { recursive: true });
  const dir = mkdtempSync(join(LAB, 'tmp/interop-'));
  const paths = new Map(casesToCheck.map(({ file, app }, i) => [file, join(dir, i + '.' + format[app])]));
  return {
    paths,
    remove: () => rmSync(dir, { recursive: true, force: true }),
    validate(results: Map<string, Result>) {
      for (const [app, fixtures] of Map.groupBy(casesToCheck, (item) => item.app)) {
        const submitted = fixtures.filter(({ file }) => {
          if (existsSync(paths.get(file)!)) return true;
          results.get(file)!.problems.push({ stage: 'validation', what: 'no package', detail: format[app] });
          return false;
        });
        if (!submitted.length) continue;
        for (const name of app === 'sheets' ? ['validate'] : ['validate', 'rules']) {
          const script = format[app] + '.' + name + '.py';
          const args = ['-I', join(import.meta.dirname, '..', script), '--json', ...submitted.map(({ file }) => paths.get(file)!)];
          const answers: Answers = JSON.parse(execFileSync(join(LAB, 'venv/bin/python'), args, { encoding: 'utf8', timeout: 120_000, maxBuffer: 8_000_000 }));
          for (const { file } of submitted) {
            const result = results.get(file)!, answer = answers[basename(paths.get(file)!)];
            if (!answer) result.problems.push({ stage: script, what: 'missing result', detail: file });
            else {
              (result.validators ??= []).push(script);
              for (const [what, detail] of Object.entries(answer)) result.problems.push({ stage: script, what, detail });
            }
          }
        }
      }
    },
  };
}
