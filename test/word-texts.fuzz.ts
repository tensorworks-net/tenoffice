// Damages the text formats of Word at random and reads them: `./dev node test/word-texts.fuzz.ts [part of a path]
// [--format rtf|html|markdown|text] [--seed <n>] [--seconds <n>] [--keep <file>]`. Whatever is in a file, it is read or refused with a
// `DocumentError`; what was read is written and read again; and none of it takes long. The corpus has only RTF: the others
// are what we write of its documents.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import type { Format } from '../src/core/document/document.ts';
import { html } from '../src/word/html/index.ts';
import { markdown } from '../src/word/markdown/index.ts';
import { read as readWord } from '../src/word/index.ts';
import type { WordDocument } from '../src/word/model.ts';
import { rtf } from '../src/word/rtf/index.ts';
import { text } from '../src/word/text/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
import { dice, pick } from './dice.ts';

const FORMATS: Readonly<Record<string, Format<WordDocument>>> = { rtf, html, markdown, text };
const { values, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { format: { type: 'string', default: 'rtf' }, seed: { type: 'string', default: '1' }, seconds: { type: 'string', default: '15' }, keep: { type: 'string' } },
});
const LARGEST = 200_000, SLOW = 3000, format = FORMATS[values.format]!;
const files = (await corpus()).filter((file) => file.format === (format === rtf ? 'rtf' : 'docx') && file.password === undefined && file.path.includes(wanted) && statSync(join(LAB, 'corpus', file.path)).size < LARGEST);

// Where a piece of these files may begin and end: at a word of RTF, at a tag, at a sign of Markdown.
const SEAMS = /[\\{}<>&;"'=\n*_`[\]()|]/g;
const NUMBERS = ['0', '-1', '1', '9', '255', '32767', '-32768', '65535', '2147483647', '99999999999999', ''];

function damage(source: string, other: string, seed: number): string {
  const roll = dice(seed);
  let content = source;
  const place = (within: string): number => { SEAMS.lastIndex = roll(within.length || 1); return SEAMS.exec(within)?.index ?? within.length; };
  const piece = (within: string): string => { const from = place(within); return within.slice(from, from + 1 + roll(roll(4) ? 60 : 5000)); };
  for (let left = 1 + roll(8); left > 0; left--) {
    const at = place(content), before = content.slice(0, at);
    switch (roll(6)) {
      case 0: content = before + content.slice(at + piece(content).length); break;              // something is missing
      case 1: content = before + piece(content).repeat(1 + roll(roll(5) ? 2 : 300)) + content.slice(at); break; // or too often there
      case 2: content = before + piece(other) + content.slice(at); break;                       // or it is of another file
      case 3: content = before + content.slice(at).replace(/-?\d+/, () => pick(roll, NUMBERS)); break;
      case 4: content = before + String.fromCharCode(roll(256)) + content.slice(at + 1); break;
      case 5: if (!roll(4)) content = before; break;
    }
  }
  return content;
}

// One character for every byte. Empty if the file is not to be read.
async function sourceOf(path: string): Promise<string> {
  const data = readFileSync(join(LAB, 'corpus', path));
  if (format === rtf) return data.toString('latin1');
  try { return Buffer.from(await format.write!(await readWord(data))).toString('latin1'); } catch { return ''; }
}

const end = performance.now() + Number(values.seconds) * 1000, counts = { files: files.length, tried: 0, read: 0, refused: 0, longest: 0 };
const failures = new Map<string, string>();
for (let seed = Number(values.seed); performance.now() < end && files.length; seed++) {
  const roll = dice(seed), { path } = pick(roll, files), { path: other } = pick(roll, files);
  const bytes = new Uint8Array(Buffer.from(damage(await sourceOf(path), await sourceOf(other), seed), 'latin1')), start = process.cpuUsage();
  if (values.keep) writeFileSync(values.keep, bytes);
  let step = 'reading';
  counts.tried++;
  try {
    const document = await format.read!(bytes);
    counts.read++;
    step = 'writing';
    const written = await format.write!(document);
    step = 'reading again';
    await format.read!(written);
  } catch (error) {
    if (step === 'reading' && error instanceof DocumentError) counts.refused++;
    else {
      const { message, stack = '' } = error as Error, where = stack.split('\n').filter((line) => line.includes('/src/')).slice(0, 3).map((line) => line.replace(/^.*\/src\//, '')).join(' < ');
      const key = `${step}: ${message.slice(0, 120)} (${where})`;
      if (!failures.has(key)) failures.set(key, `${path} with ${other}, seed ${seed}`);
    }
  }
  const { user, system } = process.cpuUsage(start), time = Math.round((user + system) / 1000); // of the processor, which others use as well
  counts.longest = Math.max(counts.longest, time);
  if (time > SLOW) failures.set(`slow while ${step}: ${time} ms`, `${path} with ${other}, seed ${seed}`);
}
console.log(counts);
for (const [problem, example] of failures) console.log(`${problem}\n    ${example}`);
