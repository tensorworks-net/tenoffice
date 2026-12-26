// What we give for formulas in a file, one a line: beside what tools/office has from Excel.
//
//   node test/values.corpus.ts <file>
import { readFileSync } from 'node:fs';
import { results } from '../src/sheets/formula/testing.ts';

const [file] = process.argv.slice(2);
if (!file) throw new Error('node test/values.corpus.ts <file>');
const formulas = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
const answers = await results(Object.fromEntries(formulas.map((formula) => [formula, 0])));
for (const formula of formulas) console.log(`${formula}\t${JSON.stringify(answers[formula])}`);
