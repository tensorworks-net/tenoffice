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
  type Open = { -readonly [name in keyof Word]: Word[name] };
  let page = -1, size = 0, word: Open | undefined, parted: Open | undefined, isOtherFont = false;
  for await (const line of createInterface({ input: stdout })) {
    if (line.startsWith('<char')) {
      const [, topRight, bottomRight, x, y, escaped = ''] = CHARACTER.exec(line) ?? [], text = unescapeXml(escaped);
      if (!text.trim()) { word = parted = undefined; continue; }
      const right = Math.max(Number(topRight), Number(bottomRight));
      if (parted && isRightToLeft(parted, text) && isBeside(parted, Number(x), Number(y), right)) word = parted;
      else if (word && isRightToLeft(word, text) && !isBeside(word, Number(x), Number(y), right)) word = undefined;
      else if (word && isOtherFont && Number(x) - word.right > GAP * size) word = undefined;
      parted = undefined;
      isOtherFont = false;
      if (!word) words.push(word = { text: '', page, x: Infinity, right: -Infinity, y: Number(y), size });
      word.text += text;
      word.x = Math.min(word.x, Number(x));
      word.right = Math.max(word.right, right);
    } else if (line.startsWith('<font')) {
      size = Number(/ size="([\d.]+)"/.exec(line)?.[1] ?? 0);
      isOtherFont = true;
    }
    else if (line.startsWith('<line')) { parted = word ?? parted; word = undefined; }
    else if (line.startsWith('<page')) page++;
  }
  return words;
}
// mutool begins a line where the direction changes: at the comma after an Arabic word, or at each of its letters. That is one
// word all the same, on whichever side of it the letter stands. And it goes on in another place without a space between.
const isBeside = (word: Word, x: number, y: number, right: number): boolean =>
  Math.abs(word.y - y) < 0.3 * word.size && x - word.right < 0.1 * word.size && word.x - right < 0.1 * word.size;
const isRightToLeft = (word: Word, text: string): boolean => RIGHT_TO_LEFT.test(word.text + text);
// Between a bullet and the first word it says nothing of a space if the bullet is of a font of symbols.
const GAP = 0.15;
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufefc]/;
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
