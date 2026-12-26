// Damages binary Word documents of the corpus at random and reads them: `./dev node test/doc.fuzz.ts [part of a path]
// [--format docx] [--seed <n>] [--seconds <n>]`. Those of another format are written as .doc first. Whatever is in a file, it is
// read, refused with a `DocumentError`, or has a warning; if it was read it is written again, as a file that is as it should be
// (test/strict/); and none of it takes long.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { isCfb, readCfb, writeCfb } from '../src/core/package/cfb.ts';
import { read } from '../src/word/doc/read.ts';
import type { WordDocument } from '../src/word/model.ts';
import { write } from '../src/word/doc/write.ts';
import { corpus, openDocument } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
import { strictFile } from './strict/doc.ts';

const { values: { format: wantedFormat = 'doc', seed = '1', seconds = '15' }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { format: { type: 'string' }, seed: { type: 'string' }, seconds: { type: 'string' } },
});
const LARGEST = 300_000, SLOW = 3000;
let state = Number(seed) * 2654435761 >>> 0;
const random = (below: number): number => { // xorshift
  state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
  return state % below;
};
const SPECIAL = [0, 1, 0x7f, 0x80, 0xff];

function spoil(data: Uint8Array): Uint8Array {
  const bytes = data.slice(), start = random(4) === 0 ? 0 : random(bytes.length || 1), length = 1 + random(random(2) ? 600 : bytes.length || 1);
  for (let left = 1 + random(12); left > 0 && bytes.length; left--) {
    const at = Math.min(bytes.length - 1, start + random(length)), before = bytes[at];
    bytes[at] = random(2) ? SPECIAL[random(SPECIAL.length)]! : random(256);
    if (bytes[at] !== before) counts.bytes++;
  }
  return random(12) === 0 ? bytes.subarray(0, random(bytes.length || 1)) : bytes;
}
// Streams are damaged one by one, for damage to the compound file around them would mostly be found at once.
function damage(data: Uint8Array): Uint8Array {
  if (!isCfb(data)) return spoil(data);
  return writeCfb({ entries: [...readCfb(data).entries].map(([name, entry]) => [name, 'read' in entry && /WordDocument|Table|Data/.test(name) && random(3) ? spoil(entry.read()) : entry] as const) });
}

const files = (await corpus()).filter(({ path, format, password, flags = [] }) => format === wantedFormat && path.includes(wanted) && password === undefined && !flags.includes('corrupt') && statSync(join(LAB, 'corpus', path)).size < LARGEST);
const end = performance.now() + Number(seconds) * 1000, counts = { files: files.length, tried: 0, bytes: 0, read: 0, refused: 0, warned: 0 }, failures = new Map<string, string>();
// Writing takes longer than all the rest, so that a few files are damaged often.
const known = new Map<string, Uint8Array>(), some = wantedFormat === 'doc' ? files : files.length ? Array.from({ length: 40 }, () => files[random(files.length)]!) : [];
async function dataOf(path: string): Promise<Uint8Array> {
  const data = readFileSync(join(LAB, 'corpus', path));
  if (wantedFormat === 'doc') return data;
  if (!known.has(path)) {
    const { app, document } = await openDocument(data, path);
    known.set(path, app === 'word' ? write(document as WordDocument) : data);
  }
  return known.get(path)!;
}
while (performance.now() < end && files.length) {
  const { path } = some[random(some.length)]!, before = state, start = process.cpuUsage();
  let damaged: Uint8Array, written: Uint8Array | undefined, warned = false, step = 'reading';
  try { damaged = damage(await dataOf(path)); } catch { continue; } // it was damaged before
  counts.tried++;
  try {
    const document = read(damaged, { onWarning: () => { warned = true; } });
    counts.read++;
    if (warned) counts.warned++;
    step = 'writing';
    written = write(document);
    step = 'reading again';
    read(written);
  } catch (error) {
    if (step === 'reading' && error instanceof DocumentError) counts.refused++;
    else {
      const { message, stack = '' } = error as Error, where = stack.split('\n').filter((line) => /\/src\/(?!core\/image\/reader)/.test(line)).slice(0, 3).map((line) => line.replace(/^.*\/src\//, '')).join(' < ');
      const key = `${step}: ${message.slice(0, 120)} (${where})`;
      if (!failures.has(key)) failures.set(key, `${path} state ${before}`);
    }
  }
  const { user, system } = process.cpuUsage(start), time = (user + system) / 1000; // the machine may be busy with other things
  if (time > SLOW) failures.set(`slow while ${step}: ${Math.round(time)} ms`, `${path} state ${before}`);
  for (const { rule, detail } of written ? strictFile(written) : []) if (!failures.has(rule)) failures.set(rule, `${path} state ${before}: ${detail}`);
}
console.log(counts);
for (const [problem, example] of failures) console.log(`${problem}\n    ${example}`);
