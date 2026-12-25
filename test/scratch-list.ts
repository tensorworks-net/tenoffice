// Scratch: all fields of some kinds in the corpus with what they were saved with. Not to be kept.
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { surveyOf, textBetween } from '../src/word/fields/index.ts';
import * as formats from '../src/word/docx/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const pattern = new RegExp(process.argv[2]!, 'i'), every = Number(process.argv[3] ?? 1);
process.on('SIGTERM', () => process.exit(1));
for (const { path, format } of (await corpus()).filter(({ format }) => format in formats).filter((_, i) => i % every === 0)) {
  try {
    const document = await formats[format as keyof typeof formats].read!(readFileSync(join(LAB, 'corpus', path)));
    let shown = 0;
    for (const { field, at, start, end } of surveyOf(document).fields) if (pattern.test(field.instruction) && shown++ < 40) {
      console.log(`${basename(path).slice(0, 50)}\t${field.instruction.replace(/[\x13-\x15]/g, (c) => ({ '\x13': '{', '\x14': '|', '\x15': '}' })[c]!)}\t${JSON.stringify(textBetween(at.text, start + 1, end)).slice(0, 160)}`);
    }
  } catch { /* not this one */ }
}
