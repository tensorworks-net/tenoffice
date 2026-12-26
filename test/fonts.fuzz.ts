// Damages the font files of the lab at random and reads them: they have to give a FontError or whatever can still be
// read, soon, in little memory and without any other error, since documents bring fonts with them.
//
//   ./dev long node test/fonts.fuzz.ts [how many] [first seed]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FontError, readFonts } from '../src/core/fonts/files/index.ts';
import { index, root } from '../tools/lab-fonts.ts';
import { dice, type Dice } from './dice.ts';

const [count = 1500, first = 1] = process.argv.slice(2).map(Number);
const TEXTS = ['office AVATAR é', 'السلام', 'क्षत्रिय', 'ภาษา', 'ខ្មែរ', 'မြန်မာ', '日本'];
const SLOW = 1500, MUCH = 600; // ms, MB
const fonts = Object.values(index.families).map(({ faces }) => faces[0]!).filter(({ size }) => size < 600_000);

// Some bytes near the start of one of the tables become others, and now and then the end is missing.
function damage(data: Uint8Array, roll: Dice): Uint8Array {
  const view = new DataView(data.buffer, data.byteOffset, data.length), tables = Math.max(1, Math.min(40, view.getUint16(4)));
  const entry = 12 + 16 * roll(tables), [from, length] = entry + 16 <= data.length
    ? [view.getUint32(entry + 8), view.getUint32(entry + 12)] : [0, data.length];
  for (let i = roll(12); i >= 0; i--) {
    const reach = Math.max(1, Math.min(length, roll(3) ? 200 : 100_000));
    data[Math.min(data.length - 1, from + roll(reach))] = roll(3) ? roll(256) : roll(2) * 255;
  }
  return roll(6) ? data : data.subarray(0, roll(data.length));
}

const wrong: string[] = [];
let refused = 0;
for (let seed = first; seed < first + count; seed++) {
  const roll = dice(seed), { file, index: at } = fonts[roll(fonts.length)]!, start = process.cpuUsage().user,
    before = process.memoryUsage().rss;
  try {
    const font = readFonts(damage(new Uint8Array(readFileSync(join(root, file))), roll))[at];
    const glyphs = font ? TEXTS.flatMap((text) => font.shape(text)).map(({ glyph }) => glyph) : [];
    for (const glyph of glyphs) font!.outline(glyph);
    font?.subset(glyphs);
  } catch (error) {
    if (error instanceof FontError) refused++;
    else wrong.push(`seed ${seed}, ${file}: ${error instanceof Error ? error.stack : String(error)}`);
  }
  const time = (process.cpuUsage().user - start) / 1000;
  const much = (process.memoryUsage().rss - before) / 2 ** 20;
  if (time > SLOW || much > MUCH) wrong.push(`seed ${seed}, ${file}: ${time.toFixed(0)} ms, ${much.toFixed(0)} MB`);
}
console.log(`${count} damaged fonts: ${refused} refused, ${wrong.length} wrong`);
for (const text of wrong.slice(0, 10)) console.log(text);
if (wrong.length) process.exitCode = 1;
