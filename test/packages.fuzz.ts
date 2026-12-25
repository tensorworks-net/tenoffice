// Damages files of the corpus and reads them:  ./dev node test/packages.fuzz.ts [seconds] [seed] [part of a path] [reader]
// Whatever is in a file, reading it ends soon, takes no more memory than it should, and fails with a DocumentError if it
// fails. Prints what does not, with the seed that makes the same damage again.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DocumentError } from '../src/core/error.ts';
import { readOdfProperties } from '../src/core/document/odf-properties.ts';
import { DOCUMENT_SUMMARY, readOleProperties, SUMMARY } from '../src/core/document/ole-properties.ts';
import { isCfb, isEncryptedOoxml, readCfb, readStream, type CfbStorage } from '../src/core/package/cfb.ts';
import { Package } from '../src/core/package/opc.ts';
import { sniff } from '../src/core/package/sniff.ts';
import { unlockOdf, unlockOoxml } from '../src/core/package/unlock.ts';
import { decodeXml, parseXml, writeXml } from '../src/core/package/xml.ts';
import { isZip, readZip } from '../src/core/package/zip.ts';
import { decryptWord, isEncryptedWord, openWorkbook } from '../src/core/package/crypto/binary.ts';
import { decryptOdf } from '../src/core/package/crypto/odf.ts';
import { decryptOoxml } from '../src/core/package/crypto/ooxml.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const [seconds = '60', firstSeed = '1', wanted = '', only] = process.argv.slice(2);
const LARGEST = 300_000, SLOW = 1000, MUCH = 600; // bytes of a file, ms, MB

function randomOf(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}
type Random = ReturnType<typeof randomOf>;

function damage(data: Uint8Array, random: Random): Uint8Array<ArrayBuffer> {
  const out = data.slice();
  if (!out.length) return out;
  const place = (): number => (random(3) ? random(out.length) : random(Math.min(out.length, 1024))); // headers are where it hurts
  switch (random(5)) {
    case 0: return out.slice(0, random(out.length));
    case 1: for (let i = random(20); i >= 0; i--) out[place()]! ^= 1 << random(8); return out;
    case 2: for (let i = random(6); i >= 0; i--) out[place()] = [0, 0xff, 0x7f, 0x80, 1][random(5)]!; return out;
    case 3: out.copyWithin(place(), place(), place()); return out;
    default: { const at = place(); return out.fill(random(2) ? 0xff : 0, at, at + 1 + random(16)); }
  }
}

function* streams(storage: CfbStorage, path = ''): Generator<string> {
  for (const [name, entry] of storage.entries) {
    if ('read' in entry) { entry.read(); yield path + name; } else yield* streams(entry, `${path}${name}/`);
  }
}

// Long runs of the same: what takes a pattern or a loop time that grows with the square of the size, or worse.
const TOKENS = ['<!--', '-->', '<!---->', '<', '>', '<a>', '</a>', '<a ', '/>', ' ', '\n', '\r\n', '\t', '"', "'", '=', ' b="c"', ' xmlns:b="c"', '&', '&#', ';', '&lt;', '[', ']', '](', '<!DOCTYPE a ', '<!DOCTYPE a [',
  '<!ENTITY a "', '<!ENTITY', '<?', '?>', '<![CDATA[', ']]>', 'a:', ': ', '\n b', ',', '#', '-', '|', 'a', '0', 'TABLE\n', '%PDF', '{\\rtf'];

function repeats(random: Random): Uint8Array<ArrayBuffer> {
  const parts = Array.from({ length: 1 + random(4) }, () => {
    const pattern = Array.from({ length: 1 + random(3) }, () => TOKENS[random(TOKENS.length)]!).join('');
    return pattern.repeat(random(4) ? random(40_000 / pattern.length) : 1);
  });
  return new TextEncoder().encode(parts.join(''));
}

const READERS: Readonly<Record<string, (data: Uint8Array, random: Random, password: string | undefined) => unknown>> = { // false: not a file for it
  sniff: (data) => sniff(data),
  repeats(_, random) {
    const data = repeats(random);
    sniff(data);
    return parseXml(random(2) ? data : new TextEncoder().encode(`<a>${decodeXml(data)}`));
  },
  zip(data) {
    if (!isZip(data)) return false;
    let failure: unknown;
    for (const [, entry] of readZip(data)) try { entry.read(); } catch (error) { if (!(error instanceof DocumentError)) throw error; failure = error; }
    if (failure) throw failure;
    return true;
  },
  opc: (data) => isZip(data) && Package.read(data),
  xml(data, random) { // damaged inside, for damaged archives seldom get this far
    if (!isZip(data)) return false;
    const parts = [...readZip(data).values()].filter(({ name, size }) => /\.(xml|rels)$/.test(name) && size < 1e6);
    return parts.length > 0 && writeXml(parseXml(decodeXml(damage(parts[random(parts.length)]!.read(), random))));
  },
  odf(data) {
    const meta = isZip(data) && readZip(data).get('meta.xml');
    return meta ? readOdfProperties(parseXml(meta.read())) : false;
  },
  cfb: (data) => isCfb(data) && [...streams(readCfb(data))],
  ole(data, random) {
    if (!isCfb(data)) return false;
    const [summary, more] = [SUMMARY, DOCUMENT_SUMMARY].map((name) => readStream(readCfb(data), name)).map((stream) => stream && damage(stream, random));
    return readOleProperties(summary, more);
  },
  ooxml: async (data, _, password) => isCfb(data) && (await unlockOoxml(data, password)) !== data,
  password: async (data, _, password = 'x') => isZip(data) && (await unlockOdf(readZip(data), password)).size > 0,
  async sealed(data, random, password = 'password') { // what says how the file is encrypted
    const patched = <T>(entries: ReadonlyMap<string, T>, name: string, make: (data: Uint8Array<ArrayBuffer>) => T): Map<string, T> => {
      const entry = entries.get(name) as { read(): Uint8Array } | undefined;
      return new Map(entry ? [...entries, [name, make(damage(entry.read(), random))]] : entries);
    };
    if (isZip(data)) {
      const entries = readZip(data), manifest = 'META-INF/manifest.xml';
      if (await decryptOdf(entries, password).then((opened) => opened === entries, () => false)) return false;
      const opened = await decryptOdf(patched(entries, manifest, (bytes) => ({ name: manifest, size: bytes.length, read: () => bytes })), password);
      for (const entry of opened.values()) entry.read();
      return true;
    }
    const file = isCfb(data) ? readCfb(data) : undefined;
    if (!file || !isEncryptedOoxml(file)) return false;
    return decryptOoxml({ entries: patched(file.entries, 'EncryptionInfo', (bytes) => ({ size: bytes.length, read: () => bytes })) }, password);
  },
  binary(data, _, password) {
    if (!isCfb(data)) return false;
    const root = readCfb(data), workbook = readStream(root, 'Workbook'), main = readStream(root, 'WordDocument'), table = readStream(root, '1Table');
    if (workbook) return openWorkbook(workbook, password)?.(workbook) !== undefined;
    return main !== undefined && table !== undefined && isEncryptedWord(main) && decryptWord({ main, table, data: undefined }, password);
  },
};

const files = (await corpus()).filter(({ path, size }) => size < LARGEST && path.includes(wanted));
const encrypted = files.filter(({ flags }) => flags.includes('encrypted')); // few, but with much to go wrong
const outcomes = new Map(Object.keys(READERS).map((name) => [name, { read: 0, refused: 0, slowest: 0, seed: 0 }]));
const failures = new Map<string, { count: number; first: string }>(), end = performance.now() + Number(seconds) * 1000;
let seed = Number(firstSeed);
for (; performance.now() < end; seed++) {
  const random = randomOf(seed), from = encrypted.length && !random(20) ? encrypted : files, { path, password } = from[random(from.length)]!;
  const original = new Uint8Array(readFileSync(join(LAB, 'corpus', path))), data = damage(original, random);
  for (const [name, read] of Object.entries(READERS)) {
    if (only && name !== only) continue;
    // Those that damage what is inside get the file whole.
    const input = name === 'xml' || name === 'ole' || name === 'sealed' ? original : data;
    const before = process.memoryUsage().rss, start = process.cpuUsage();
    let what = '';
    try {
      if (await read(input, random, password) !== false) outcomes.get(name)!.read++;
    } catch (error) {
      if (error instanceof DocumentError) outcomes.get(name)!.refused++;
      else what = error instanceof Error ? `${error.name}: ${error.message}${error.stack?.split('\n').find((line) => line.includes('/src/')) ?? ''}` : String(error);
    }
    const ms = process.cpuUsage(start).user / 1000, mb = (process.memoryUsage().rss - before) / 2 ** 20;
    const outcome = outcomes.get(name)!;
    if (ms > outcome.slowest) Object.assign(outcome, { slowest: ms, seed });
    if (ms > SLOW) what ||= `slow: ${(ms / 1000).toFixed(0)} s`;
    if (mb > MUCH) what ||= 'much memory';
    if (!what) continue;
    const key = `${name}: ${what}`, known = failures.get(key);
    failures.set(key, { count: (known?.count ?? 0) + 1, first: known?.first ?? `seed ${seed}, ${path}${ms > SLOW || mb > MUCH ? ` (${ms.toFixed(0)} ms, ${mb.toFixed(0)} MB)` : ''}` });
  }
}
for (const [what, { count, first }] of [...failures].sort((a, b) => b[1].count - a[1].count)) console.log(`${count} × ${what}\n  ${first}`);
for (const [name, { read, refused, slowest, seed }] of outcomes) if (read + refused) console.log(`${name.padEnd(9)} ${read} read, ${refused} refused, at most ${slowest.toFixed(0)} ms (seed ${seed})`);
console.log(`${seed - Number(firstSeed)} damaged files, ${failures.size} kinds of failures`);
