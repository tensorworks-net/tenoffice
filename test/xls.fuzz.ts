// Damages binary workbooks of the corpus at random, record by record, and reads them:
//
//   ./dev node test/xls.fuzz.ts [part of a path] [--formats xls,xlsb] [--seed 1] [--seconds 60] [--only <file>:<round>]
//
// Whatever is in a file, it is read, refused with a DocumentError, or has a warning; it is written again if it was read;
// and none of it takes long. What is being tried stands in tmp/xls/fuzz.txt, should it never end. --only tries one again.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { findStorage, readCfb, readStream, writeCfb } from '../src/core/package/cfb.ts';
import { concat } from '../src/core/ole/records.ts';
import { readZip, writeZip } from '../src/core/package/zip.ts';
import { read, write, type WorkbookFormat } from '../src/sheets/index.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice, pick, type Dice } from './dice.ts';

const { values: options, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true,
  options: {
    formats: { type: 'string', default: 'xls,xlsb' }, seed: { type: 'string', default: '1' },
    seconds: { type: 'string', default: '60' },
    only: { type: 'string' },
  },
});
const LARGEST = 300_000, SLOW = 3000, ROUNDS = 40, SPECIAL = [0, 1, 2, 0x7f, 0x80, 0xff];

// A record is what stands in front of its data, and that.
interface Piece { readonly type: number; readonly data: Uint8Array }

function piecesOf(data: Uint8Array): Piece[] {
  const pieces: Piece[] = [], view = new DataView(data.buffer, data.byteOffset, data.length);
  for (let at = 0; at + 4 <= data.length;) {
    const end = at + 4 + view.getUint16(at + 2, true);
    pieces.push({ type: view.getUint16(at, true), data: data.subarray(at + 4, end) });
    at = end;
  }
  return pieces;
}
const headOf = ({ type, data }: Piece): Uint8Array => new Uint8Array(new Uint16Array([type, data.length]).buffer);

function shortPiecesOf(data: Uint8Array): Piece[] {
  const pieces: Piece[] = [];
  const number = (at: number, most: number): readonly [number, number] => {
    let value = 0, i = 0;
    for (; i < most; i++) {
      const byte = data[at + i] ?? 0;
      value |= (byte & 0x7f) << (7 * i);
      if (byte < 0x80) break;
    }
    return [value, at + i + 1];
  };
  for (let at = 0; at < data.length;) {
    const [type, next] = number(at, 2), [length, start] = number(next, 4);
    pieces.push({ type, data: data.subarray(start, start + length) });
    at = start + length;
  }
  return pieces;
}
const shortHeadOf = ({ type, data }: Piece): Uint8Array => {
  const bytes = type < 0x80 ? [type] : [(type & 0x7f) | 0x80, type >> 7];
  for (let left = data.length; ; left >>= 7) {
    bytes.push((left & 0x7f) | (left > 0x7f ? 0x80 : 0));
    if (left <= 0x7f) return Uint8Array.from(bytes);
  }
};

// Of the types in use each is as likely as any other, or it would always be cells that are hit.
function anyOf(pieces: readonly Piece[], roll: Dice): number {
  const type = pick(roll, [...new Set(pieces.map((piece) => piece.type))]);
  const places = pieces.flatMap((piece, i) => (piece.type === type ? [i] : []));
  return pick(roll, places);
}
const changed = (pieces: readonly Piece[], at: number, ...by: Piece[]): readonly Piece[] =>
  [...pieces.slice(0, at), ...by, ...pieces.slice(at + 1)];
const DAMAGE: readonly ((pieces: readonly Piece[], at: number, roll: Dice) => readonly Piece[])[] = [
  ...Array.from({ length: 4 }, () => (pieces: readonly Piece[], at: number, roll: Dice) => {
    const { type } = pieces[at]!, data = pieces[at]!.data.slice();
    for (let n = 1 + roll(3); n > 0 && data.length; n--) data[roll(data.length)] = roll(2) ? pick(roll, SPECIAL) : roll(256);
    return changed(pieces, at, { type, data });
  }),
  (pieces, at, roll) =>
    changed(pieces, at, { ...pieces[at]!, data: pieces[at]!.data.subarray(0, roll(pieces[at]!.data.length + 1)) }),
  (pieces, at, roll) =>
    changed(pieces, at, { ...pieces[at]!, data: concat([pieces[at]!.data, new Uint8Array(roll(40)).fill(pick(roll, SPECIAL))]) }),
  (pieces, at) => changed(pieces, at),
  (pieces, at, roll) => changed(pieces, at, ...Array.from({ length: 2 + roll(3) }, () => pieces[at]!)),
  (pieces, at, roll) => { const other = pieces[anyOf(pieces, roll)]!; return changed(pieces, at, other, pieces[at]!); },
  (pieces, at, roll) => changed(pieces, at, { type: pieces[anyOf(pieces, roll)]!.type, data: pieces[at]!.data }),
  (pieces, at, roll) => (roll(4) ? pieces : pieces.slice(0, at)),
];
const damaged = (data: Uint8Array, roll: Dice, split: typeof piecesOf, head: typeof headOf): Uint8Array => {
  let pieces: readonly Piece[] = split(data);
  for (let n = 1 + roll(3); n > 0 && pieces.length; n--) pieces = pick(roll, DAMAGE)(pieces, anyOf(pieces, roll), roll);
  return concat(pieces.flatMap((piece) => [head(piece), piece.data]));
};

// Gives the file with something else wrong each time.
function damager(data: Uint8Array, format: string): ((roll: Dice) => Uint8Array) | undefined {
  if (format === 'xls') {
    const root = readCfb(data), name = ['Workbook', 'Book'].find((one) => readStream(root, one));
    const stream = name && readStream(root, name);
    if (!stream) return undefined;
    // Half of the time what a pivot table is of is damaged, if there is any
    const storage = ['_SX_DB_CUR', '_SX_DB'].find((one) => findStorage(root, one)) ?? '', caches = findStorage(root, storage);
    const numbers = [...caches?.entries.keys() ?? []];
    return (roll) => {
      const spoil = (bytes: Uint8Array): Uint8Array => damaged(bytes, roll, piecesOf, headOf);
      const number = numbers.length && roll(2) ? pick(roll, numbers) : undefined;
      const cache = caches && number !== undefined ? readStream(caches, number) : undefined;
      return writeCfb({
        entries: [...root.entries].map(([one, entry]) => {
          if (!cache) return [one, one === name ? spoil(stream) : entry];
          if (one !== storage) return [one, entry];
          return [one, { entries: [...caches!.entries].map(([at, old]) => [at, at === number ? spoil(cache) : old]) }];
        }),
      });
    };
  }
  const files = [...readZip(data).values()].map((entry) => ({ name: entry.name, data: entry.read() }));
  const parts = files.flatMap(({ name }, i) => (/\.bin$/i.test(name) && !/vba|printer|embed|activeX/i.test(name) ? [i] : []));
  return parts.length ? (roll) => {
    const at = pick(roll, parts);
    return writeZip(files.map((file, i) =>
      (i === at ? { ...file, data: damaged(file.data, roll, shortPiecesOf, shortHeadOf) } : file)));
  } : undefined;
}

const formats = options.formats.split(','), all = (await corpus()).filter(({ format, path, password, flags }) =>
  formats.includes(format) && path.includes(wanted) && password === undefined && !flags?.length
    && statSync(join(LAB, 'corpus', path)).size < LARGEST);
const counts = { tried: 0, refused: 0, warned: 0, slow: 0, failed: 0 }, failures = new Map<string, string>();
const [onlyFile, onlyRound] = options.only?.split(':').map(Number) ?? [];
const end = performance.now() + Number(options.seconds) * 1000;
mkdirSync(join(LAB, 'tmp/xls'), { recursive: true });

for (let i = onlyFile ?? 0; performance.now() < end; i++) {
  const base = Number(options.seed) * 1_000_000 + i * 1000, { path, format } = pick(dice(base), all);
  let damage: ReturnType<typeof damager>;
  try { damage = damager(readFileSync(join(LAB, 'corpus', path)), format); } catch { continue; }
  for (let round = onlyRound ?? 0; damage && round < ROUNDS; round++) {
    const place = `${path}, --seed ${options.seed} --only ${i}:${round}`, start = performance.now();
    writeFileSync(join(LAB, 'tmp/xls/fuzz.txt'), place);
    const fail = (error: unknown, doing: string): void => {
      counts.failed++;
      const where = error instanceof Error
        ? (error.stack ?? '').split('\n').slice(0, 5).join(' ').replace(/file:\/\/\S*\/src\//g, '') : String(error);
      if (!failures.has(where)) failures.set(where, `${doing}, ${place}`);
    };
    let book: Awaited<ReturnType<typeof read>> | undefined, warned = false;
    counts.tried++;
    try {
      book = await read(damage(dice(base + round + 1)), { name: `x.${format}`, onWarning: () => { warned = true; } });
      if (warned) counts.warned++;
    } catch (error) {
      if (error instanceof DocumentError) counts.refused++;
      else fail(error, 'reading');
    }
    const middle = performance.now();
    try {
      // Without what is put back as it was, all is written anew
      if (book) await read(await write(round % 2 ? { ...book, kept: undefined } : book, format as WorkbookFormat));
    } catch (error) { fail(error, 'writing and reading again'); }
    const took = performance.now() - start;
    if (took > SLOW) {
      counts.slow++;
      failures.set(`slow: ${Math.round(took)} ms, reading ${Math.round(middle - start)}`, place);
    }
    if (onlyRound !== undefined) break;
  }
  if (onlyFile !== undefined) break;
}
console.log(counts);
for (const [where, example] of failures) console.log(`${where.slice(0, 600)}\n    ${example}`);
