// Whether paragraphs have the numbers in our hands that they had in the program that wrote the file. RTF saves them beside
// the words that make them, for programs that cannot count:  ./dev light node test/rtf-numbers.ts [part of a path]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Paragraph } from '../src/core/text/text.ts';
import type { BookmarkStart } from '../src/word/model.ts';
import { labelsOf } from '../src/word/resolve/index.ts';
import { read } from '../src/word/rtf/read.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';

const SAVED = /\{\\(?:listtext|pntext)\b((?:[^{}]|\{[^{}]*\})*)\}/g, NAME = /^saved (\d+)$/;
const plain = (group: string): string => group.replace(/[{}\r\n]/g, '').replace(/\\tab\b.*|\t.*/, '').replace(/\\[a-z]+-?\d* ?/g, '').replace(/\\'([\da-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))).trim();

const [, , wanted = ''] = process.argv, latin = new TextDecoder('latin1'), different: string[] = [];
let same = 0;
for (const { path, format } of await corpus()) {
  if (format !== 'rtf' || !path.includes(wanted)) continue;
  const labels: string[] = [];
  // Bookmarks tell which paragraph a number was saved with.
  const text = latin.decode(readFileSync(join(LAB, 'corpus', path))).replace(SAVED, (group, inside: string) => `{\\*\\bkmkstart saved ${labels.push(plain(inside)) - 1}}${group}`);
  if (!labels.length) continue;
  try {
    const document = read(Uint8Array.from(text, (letter) => letter.charCodeAt(0))), { paragraphs } = labelsOf(document, document.body), wrong: string[] = [];
    for (const [i, block] of document.body.blocks.entries()) {
      const name = (block as Paragraph).content?.map(({ embed }) => (embed?.type === 'bookmarkStart' ? NAME.exec((embed as BookmarkStart).name)?.[1] : undefined)).find(Boolean);
      const saved = name && labels[Number(name)], label = paragraphs.get(i);
      if (!saved || !/^[\x20-\x7e]*[\dA-Za-z][\x20-\x7e]*$/.test(saved) || label?.level.format === 'bullet') continue; // bullets are letters of all kinds of fonts
      const text = (block as Paragraph).content.map(({ text = '' }) => text).join('');
      if (label ? label.text.trim() === saved : text.trimStart().startsWith(saved)) same++; // in the text, if there is no list for it
      else wrong.push(`${saved} → ${label?.text ?? 'none'}`);
    }
    if (wrong.length) different.push(`${String(wrong.length).padStart(5)}  ${path}  ${wrong.slice(0, 8).join(' | ')}`);
  } catch { /* what cannot be read is for rtf.corpus.ts to say */ }
}
console.log(`${same} numbers are as they were saved, ${different.reduce((sum, line) => sum + parseInt(line, 10), 0)} are not\n${different.sort().reverse().join('\n')}`);
