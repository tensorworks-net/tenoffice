// Computes the fields of the Word files in the corpus anew and compares with what they were saved with:
// `./dev node test/fields.corpus.ts [part of a path] [--every <n>] [--kind <name>] [--examples <n>]`. Differences are not
// all mistakes, for files are saved with results that are out of date; many of one kind are. What depends on pages is
// left out, and contents are compared without their page numbers.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { parseInstruction, surveyOf, textBetween, updateFields, type FieldPlace, type Pagination } from '../src/word/fields/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import * as formats from '../src/word/docx/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { every = '1', kind, examples = '3' }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { every: { type: 'string' }, kind: { type: 'string' }, examples: { type: 'string' } },
});
const documents = (await corpus()).filter(({ format, path }) => format in formats && path.includes(wanted)).filter((_, index) => index % Number(every) === 0);

const PAGED = new Set(['PAGE', 'NUMPAGES', 'SECTIONPAGES', 'PAGEREF', 'INDEX', 'TOA', 'NUMWORDS', 'NUMCHARS']), CONTENTS = 'TOC';
const kinds = new Map<string, { same: number; different: number; readonly examples: string[] }>();
const failures = new Map<string, string>();
let files = 0, slow = '', slowest = 0;
process.on('SIGTERM', () => { report(); process.exit(1); });

const paginate = (): Pagination => ({ pages: 1, pageOf: () => ({ index: 0, value: 1, text: '#', section: 1, sectionPages: 1 }) });
const kindOf = ({ field }: FieldPlace): string => parseInstruction(field.instruction).name;
const said = ({ at: { text }, start, end }: FieldPlace): string => textBetween(text, start + 1, end);

for (const { path, format } of documents) {
  let document: WordDocument;
  try {
    document = await formats[format as keyof typeof formats].read!(readFileSync(join(LAB, 'corpus', path)));
  } catch (error) {
    if (!(error instanceof DocumentError)) failures.set(String(error), path);
    continue;
  }
  const fields = surveyOf(document).fields.filter((place) => !place.field.locked && !place.within && !PAGED.has(kindOf(place)) && (!kind || kindOf(place) === kind.toUpperCase()));
  if (!fields.length) continue;
  files++;
  const start = performance.now();
  try {
    compare(document, fields.filter((place) => kindOf(place) !== CONTENTS), said);
    // Without the numbers, and one at a time, for each changes what is in the text.
    for (const place of fields.filter((each) => kindOf(each) === CONTENTS)) compare(document, [place], (each) => said(each).split('\n').map((line) => line.replace(/[\s.]*(?:[\divxlc]+|#)?\s*$/i, '').replace(/\s+/g, ' ')).join('\n').trim(), true);
  } catch (error) {
    failures.set(String((error as Error).stack?.split('\n').slice(0, 4).join(' ')), path);
  }
  const time = performance.now() - start;
  if (time > slowest) [slowest, slow] = [time, path];

  function compare(before: WordDocument, chosen: readonly FieldPlace[], text: (place: FieldPlace) => string, paged = false): void {
    if (!chosen.length) return;
    const now = new Set(chosen), after = updateFields(before, { which: (place) => now.has(place) || (paged && place.start === chosen[0]!.start && place.at.path.length === chosen[0]!.at.path.length), ...(paged && { paginate }) }).document;
    // Fields that came or went were in the results of others.
    const top = (document: WordDocument): FieldPlace[] => surveyOf(document).fields.filter(({ within }) => !within), old = top(before), fresh = top(after);
    for (const place of chosen) {
      const other = fresh[old.indexOf(place)];
      if (!other) continue;
      const [a, b] = [text(place), text(other)], name = kindOf(place);
      let count = kinds.get(name);
      if (!count) kinds.set(name, (count = { same: 0, different: 0, examples: [] }));
      if (a === b) count.same++;
      else {
        count.different++;
        const at = [...a].findIndex((letter, i) => letter !== b[i]), near = Math.max(0, (at < 0 ? a.length : at) - 30);
        if (count.examples.length < Number(examples) && (wanted || !count.examples.some((example) => example.includes(path)))) {
          count.examples.push(`${place.field.instruction.slice(0, 90)}: ${JSON.stringify(a.slice(near, near + 70))} → ${JSON.stringify(b.slice(near, near + 70))}\n        ${path}`);
        }
      }
    }
  }
}
report();

function report(): void {
  console.log(`${files} files with fields; slowest ${Math.round(slowest)} ms: ${slow}`);
  for (const [name, { same, different, examples: shown }] of [...kinds].sort((a, b) => b[1].different - a[1].different)) {
    console.log(`${name || '(none)'}: ${same} the same, ${different} different`);
    for (const example of shown) console.log(`    ${example}`);
  }
  for (const [failure, path] of failures) console.log(`failed: ${failure}\n    ${path}`);
}
