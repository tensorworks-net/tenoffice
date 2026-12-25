// Scratch: every field of some files, as saved and as computed. Not to be kept.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseInstruction, surveyOf, textBetween, updateFields, type FieldPlace } from '../src/word/fields/index.ts';
import * as formats from '../src/word/docx/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const [, , wanted = '', all = ''] = process.argv;
const said = ({ at: { text }, start, end }: FieldPlace): string => textBetween(text, start + 1, end);
for (const { path, format } of (await corpus()).filter(({ format, path }) => format in formats && path.includes(wanted))) {
  const document = await formats[format as keyof typeof formats].read!(readFileSync(join(LAB, 'corpus', path)));
  console.log(`== ${path}`);
  const top = (d: typeof document): FieldPlace[] => surveyOf(d).fields.filter((f) => !f.within && !['TOC'].includes(parseInstruction(f.field.instruction).name)), old = top(document);
  const now = new Set(old), fresh = top(updateFields(document, { which: (f) => now.has(f) }).document);
  old.forEach((place, i) => {
    const [a, b] = [said(place), fresh[i] ? said(fresh[i]) : '?'];
    if (a !== b || all) console.log(a === b ? '  ' : '≠ ', place.field.instruction.replace(/[\x13-\x15]/g, (c) => ({ '\x13': '{', '\x14': '|', '\x15': '}' })[c]!), '⇒', JSON.stringify(a), ...(a === b ? [] : [JSON.stringify(b)]), place.at.label ? `[${place.at.label.text}]` : '');
  });
}
