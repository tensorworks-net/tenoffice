// Scratch: paragraphs with labels and list levels. Not to be kept.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { surveyOf, textBetween } from '../src/word/fields/index.ts';
import { listOf, styleSheet } from '../src/word/resolve/index.ts';
import * as formats from '../src/word/docx/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
const [, , wanted = '', pattern = '.'] = process.argv;
const { path, format } = (await corpus()).find(({ format, path }) => format in formats && path.includes(wanted))!;
const document = await formats[format as keyof typeof formats].read!(readFileSync(join(LAB, 'corpus', path)));
const { paragraphs, bookmarks } = surveyOf(document), used = new Set<string>();
for (const at of paragraphs) {
  const list = listOf(document, at.paragraph.props), marks = [...bookmarks.values()].filter((mark) => mark.at === at).map(({ name }) => name).join(',');
  if (!list || !new RegExp(pattern).test(marks)) continue;
  used.add(list.id);
  console.log(marks, `list ${list.id} level ${list.level}`, JSON.stringify(at.label?.text), at.label?.numbers.join('.'), textBetween(at.text, at.start, at.start + 60).slice(0, 60));
}
for (const id of used) {
  console.log('list', id, JSON.stringify(document.lists[id]));
  for (let level = 0; level < 5; level++) { const own = styleSheet(document).level({ id, level }); console.log('  ', level, own && JSON.stringify({ ...own, paragraph: undefined, character: undefined })); }
}
