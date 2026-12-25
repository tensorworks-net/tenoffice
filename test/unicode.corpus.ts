// Runs Unicode's own conformance tests: node test/unicode.corpus.ts [bidi|bidi-characters|lines]. The files are
// brought by tools/unicode/generate.ts.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { bidiLevels, visualOrder } from '../src/core/text/unicode/bidi.ts';
import { BIDI_CLASS } from '../src/core/text/unicode/data.ts';
import { lineBreaks } from '../src/core/text/unicode/line-break.ts';

const lines = (name: string) => readFileSync(join(homedir(), 'tenoffice/specs/unicode', name), 'utf8').split('\n');
const fromHex = (text: string) => String.fromCodePoint(...text.trim().split(/\s+/).map((code) => parseInt(code, 16)));
const characters = (text: string) => [...text].map((_, i, all) => all.slice(0, i).join('').length); // where each starts

class Tally {
  passed = 0;
  readonly failures: string[] = [];
  readonly name: string;
  constructor(name: string) { this.name = name; }
  check(ok: boolean, describe: () => string): void {
    if (ok) this.passed++;
    else this.failures.push(describe());
  }
  print(): void {
    console.log(`${this.name}: ${this.passed} of ${this.passed + this.failures.length}`);
    for (const failure of this.failures.slice(0, 20)) console.log(`  ${failure}`);
    if (this.failures.length) process.exitCode = 1;
  }
}

const same = (levels: ArrayLike<number>, expected: readonly string[]) =>
  expected.every((level, i) => level === 'x' || Number(level) === levels[i]);
const orderOf = (levels: readonly number[], expected: readonly string[]) => {
  const kept = expected.flatMap((level, i) => (level === 'x' ? [] : [i]));
  return visualOrder(kept.map((i) => levels[i]!)).map((i) => kept[i]).join(' ');
};

function bidi(): void {
  const tally = new Tally('BidiTest.txt');
  const classes: readonly string[] = BIDI_CLASS.values;
  let levels: string[] = [], order = '';
  for (const line of lines('BidiTest.txt')) {
    if (line.startsWith('@Levels:')) levels = line.slice(8).trim().split(/\s+/);
    else if (line.startsWith('@Reorder:')) order = line.slice(9).trim();
    else if (line && !/^[#@]/.test(line)) {
      const [input, bitset] = line.split(';');
      const types = input!.trim().split(' ').map((name) => classes.indexOf(name));
      for (const [bit, base] of [[1, undefined], [2, 'ltr'], [4, 'rtl']] as const) {
        if (!(Number(bitset) & bit)) continue;
        const found = [...bidiLevels('a'.repeat(types.length), base, { classOf: (_, i) => types[i]! }).levels];
        tally.check(same(found, levels) && orderOf(found, levels) === order, () => `${input} ${base}: ${found}, not ${levels}`);
      }
    }
  }
  tally.print();
}

function bidiCharacters(): void {
  const tally = new Tally('BidiCharacterTest.txt');
  for (const line of lines('BidiCharacterTest.txt')) {
    if (!line || line.startsWith('#')) continue;
    const [input, direction, base, expected, order] = line.split(';');
    const text = fromHex(input!), levels = expected!.trim().split(' ');
    const result = bidiLevels(text, direction === '0' ? 'ltr' : direction === '1' ? 'rtl' : undefined);
    const found = characters(text).map((at) => result.levels[at]!);
    tally.check(result.base === Number(base) && same(found, levels) && orderOf(found, levels) === order!.trim(),
      () => `${input}: ${found}, not ${levels}`);
  }
  tally.print();
}

function lineBreaking(): void {
  const tally = new Tally('LineBreakTest.txt');
  for (const line of lines('LineBreakTest.txt')) {
    const content = line.replace(/#.*/, '').trim();
    if (!content) continue;
    const text = fromHex(content.replace(/[×÷]/g, ' '));
    const expected = content.match(/[×÷]/g)!.slice(1, -1).join('');
    const breaks = lineBreaks(text);
    const found = characters(text).slice(1).map((at) => (breaks[at] ? '÷' : '×')).join('');
    tally.check(found === expected, () => `${line}\n    ${found}, not ${expected}`);
  }
  tally.print();
}

const TESTS: Readonly<Record<string, () => void>> = { bidi, 'bidi-characters': bidiCharacters, lines: lineBreaking };
for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(TESTS)) TESTS[name]!();
