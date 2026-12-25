// The words of a PDF, each where its letters stand on their line. That is the same whatever the PDF says about the heights
// of its fonts, which every program takes from another table of the font. mutool has the place of each letter.
import { spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { LAB } from '../corpus/source.ts';
import { unescapeXml } from '../reference/render.ts';
import type { Word } from './words.ts';

export async function wordsInFile(path: string, mostPages: number): Promise<Word[]> {
  const { stdout } = spawn('mutool', ['draw', '-q', '-F', 'stext', path, `1-${mostPages}`], { stdio: ['ignore', 'pipe', 'ignore'] });
  const words: Word[] = [];
  let page = -1, size = 0, word: { -readonly [name in keyof Word]: Word[name] } | undefined;
  for await (const line of createInterface({ input: stdout })) {
    if (line.startsWith('<char')) {
      const [, topRight, bottomRight, x, y, escaped = ''] = CHARACTER.exec(line) ?? [], text = unescapeXml(escaped);
      if (!text.trim()) { word = undefined; continue; }
      if (!word) words.push(word = { text: '', page, x: Infinity, right: -Infinity, y: Number(y), size });
      word.text += text;
      word.x = Math.min(word.x, Number(x));
      word.right = Math.max(word.right, Number(topRight), Number(bottomRight));
    } else if (line.startsWith('<font')) size = Number(/ size="([\d.]+)"/.exec(line)?.[1] ?? 0);
    else if (line.startsWith('<line')) word = undefined;
    else if (line.startsWith('<page')) page++;
  }
  return words;
}
const CHARACTER = /^<char quad="\S+ \S+ (\S+) \S+ \S+ \S+ (\S+) [^"]*" x="([^"]*)" y="([^"]*)".* c="([^"]*)"/;

let count = 0;
export async function wordsOfPdf(pdf: Uint8Array, mostPages: number): Promise<Word[]> {
  const path = join(LAB, `tmp/words-${process.pid}-${count++}.pdf`); // mutool does not read from a pipe
  await writeFile(path, pdf);
  try {
    return await wordsInFile(path, mostPages);
  } finally {
    await rm(path);
  }
}
