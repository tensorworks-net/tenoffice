// Damages workbooks of the corpus at random and reads them: that may be refused with a DocumentError, but nothing else
// may be thrown, it may not take long, and what was read can be written and read again.
//
//   ./dev long node test/sheets.fuzz.ts [--seed 1] [--files 100] [--rounds 20] [--formats xlsx,xlsm]
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { readZip, writeZip } from '../src/core/package/zip.ts';
import { read, write, type WorkbookFormat } from '../src/sheets/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice, pick, type Dice } from './dice.ts';

const { values } = parseArgs({ options: { seed: { type: 'string', default: '1' }, files: { type: 'string', default: '100' }, rounds: { type: 'string', default: '20' }, formats: { type: 'string', default: 'xlsx,xlsm' } } });
const WORDS = ['0', '-1', '1', '4294967296', '1e308', 'NaN', '', 'A1', 'XFD1048576', 'A1:XFD1048576', 'A0', '#REF!', '99999999999999999999', 'true', '&amp;', '𝒳', 'rId1', '../../../x', '_x0000_'];
// Tags are taken out, doubled, or moved; attributes and texts get other values; text is cut off.
const DAMAGE: readonly ((text: string, roll: Dice) => string)[] = [
  (text, roll) => { const tags = [...text.matchAll(/<[\w:]+[^<>]*\/>/g)]; if (!tags.length) return text; const { 0: tag, index } = pick(roll, tags); return text.slice(0, index) + text.slice(index + tag.length); },
  (text, roll) => { const tags = [...text.matchAll(/<[\w:]+[^<>]*\/>/g)]; if (!tags.length) return text; const { 0: tag, index } = pick(roll, tags); return text.slice(0, index) + tag.repeat(1 + roll(4)) + text.slice(index); },
  (text, roll) => { const tags = [...text.matchAll(/<([\w:]+)[^<>]*>[^<>]*<\/\1>/g)]; if (tags.length < 2) return text; const { 0: tag } = pick(roll, tags), { index } = pick(roll, tags); return text.slice(0, index) + tag + text.slice(index); },
  (text, roll) => { const found = [...text.matchAll(/="([^"]*)"/g)]; if (!found.length) return text; const { 0: whole, index } = pick(roll, found); return `${text.slice(0, index)}="${pick(roll, WORDS)}"${text.slice(index + whole.length)}`; },
  (text, roll) => { const found = [...text.matchAll(/ [\w:]+="[^"]*"/g)]; if (!found.length) return text; const { 0: whole, index } = pick(roll, found); return text.slice(0, index) + text.slice(index + whole.length); },
  (text, roll) => { const found = [...text.matchAll(/>([^<>]+)</g)]; if (!found.length) return text; const { 0: whole, index } = pick(roll, found); return `${text.slice(0, index)}>${pick(roll, WORDS)}<${text.slice(index + whole.length)}`; },
  (text, roll) => text.slice(0, roll(text.length)),
];

const formats = values.formats.split(','), all = (await corpus()).filter(({ format, path, password, flags }) => formats.includes(format) && password === undefined && !flags?.length && statSync(join(LAB, 'corpus', path)).size < 60_000);
const counts = { read: 0, refused: 0, slow: 0, failed: 0 }, failures = new Map<string, string>();
const decoder = new TextDecoder(), encoder = new TextEncoder();
for (let i = 0; i < Number(values.files); i++) {
  const base = Number(values.seed) * 1_000_000 + i * 1000, { path, format } = pick(dice(base), all);
  let files: { name: string; data: Uint8Array }[];
  try { files = [...readZip(readFileSync(join(LAB, 'corpus', path))).values()].map((entry) => ({ name: entry.name, data: entry.read() })); } catch { continue; }
  const texts = files.flatMap(({ name }, at) => (/\.(?:xml|rels|vml)$/i.test(name) ? [at] : []));
  if (!texts.length) continue;
  for (let round = 0; round < Number(values.rounds); round++) {
    const roll = dice(base + round + 1), damaged = [...files], start = performance.now();
    for (let n = 1 + roll(3); n > 0; n--) {
      const at = pick(roll, texts), { name, data } = damaged[at]!;
      damaged[at] = { name, data: encoder.encode(pick(roll, DAMAGE)(decoder.decode(data), roll)) };
    }
    const fail = (error: unknown, doing: string): void => {
      counts.failed++;
      const where = error instanceof Error ? (error.stack ?? '').split('\n').slice(0, 4).join(' ').replace(/file:\/\/\S*\/src\//g, '') : String(error);
      if (!failures.has(where)) failures.set(where, `${doing}, ${path}, file ${i}, round ${round}`);
    };
    let book: Awaited<ReturnType<typeof read>> | undefined;
    try {
      book = await read(writeZip(damaged), { name: `x.${format}` });
      counts.read++;
    } catch (error) {
      if (error instanceof DocumentError) counts.refused++;
      else fail(error, 'reading');
    }
    try { if (book) await read(await write(book, format as WorkbookFormat)); } catch (error) { fail(error, 'writing and reading again'); }
    if (performance.now() - start > 3000) { counts.slow++; failures.set(`slow: ${Math.round(performance.now() - start)} ms`, `${path}, file ${i}, round ${round}`); }
  }
}
console.log(counts);
for (const [where, example] of failures) console.log(`${where.slice(0, 500)}\n    ${example}`);
