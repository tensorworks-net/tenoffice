// Damages binary presentations of the corpus at random and reads them: `./dev node test/ppt.fuzz.ts [part of a path]
// [--seed <n>] [--seconds <n>]`. Whatever is in a file, it is read, refused with a `DocumentError`, or has a warning; it is
// written again if it was read; and none of it takes long.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { readCfb, writeCfb } from '../src/core/package/cfb.ts';
import { read } from '../src/slides/ppt/read.ts';
import { write } from '../src/slides/ppt/write.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { seed = '1', seconds = '15', state: from }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { seed: { type: 'string' }, seconds: { type: 'string' }, state: { type: 'string' } }, // `state`: only the one try that a failure names
});
const LARGEST = 600_000, SLOW = 3000, HEAD = 8;
let state = from === undefined ? Number(seed) * 2654435761 >>> 0 : Number(from);
const random = (below: number): number => { // xorshift
  state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
  return state % below;
};
const SPECIAL = [0, 1, 2, 0x7f, 0x80, 0xff];

// Where records begin. Most bytes of a file are pictures and text, in which damage does little: heads and short records matter.
function headsOf(data: Uint8Array): number[] {
  const view = new DataView(data.buffer, data.byteOffset, data.length), found: number[] = [];
  const walk = (start: number, end: number, depth: number): void => {
    for (let at = start; at + HEAD <= end;) {
      const length = view.getUint32(at + 4, true), inside = at + HEAD;
      if (inside + length > end) return;
      found.push(at);
      if ((view.getUint16(at, true) & 15) === 15 && depth < 12) walk(inside, inside + length, depth + 1);
      at = inside + length;
    }
  };
  walk(0, data.length, 0);
  return found;
}

function spoil(data: Uint8Array): Uint8Array {
  const bytes = data.slice(), heads = headsOf(bytes);
  for (let left = 1 + random(12); left > 0 && bytes.length; left--) {
    const head = heads.length && random(4) ? heads[random(heads.length)]! : random(bytes.length), at = Math.min(bytes.length - 1, head + random(random(2) ? HEAD : 40));
    bytes[at] = random(2) ? SPECIAL[random(SPECIAL.length)]! : random(256);
  }
  if (heads.length > 1 && random(6) === 0) { // one record in the place of another
    const from = heads[random(heads.length)]!, to = heads[random(heads.length)]!, length = Math.min(4000, bytes.length - Math.max(from, to));
    bytes.copyWithin(to, from, from + length);
  }
  return random(12) === 0 ? bytes.subarray(0, random(bytes.length || 1)) : bytes;
}
const damage = (data: Uint8Array): Uint8Array => writeCfb({
  entries: [...readCfb(data).entries].map(([name, entry]) => [name, 'read' in entry && /^(PowerPoint Document|PP40|Pictures|Current User|PP97_DUALSTORAGE.*)$/.test(name) && (name.endsWith('Document') || random(3) === 0) ? spoil(entry.read()) : entry] as const),
});

const files = (await corpus()).filter(({ path, format, password, flags = [] }) => (format === 'ppt' || format === 'pps' || format === 'pot') && path.includes(wanted) && password === undefined
  && !flags.includes('corrupt') && statSync(join(LAB, 'corpus', path)).size < LARGEST);
const end = performance.now() + Number(seconds) * 1000, counts = { files: files.length, tried: 0, read: 0, refused: 0, warned: 0 }, failures = new Map<string, string>();
while (performance.now() < end && files.length) {
  const before = state, { path } = files[random(files.length)]!;
  let damaged: Uint8Array, warned = false, step = 'reading';
  try { damaged = damage(readFileSync(join(LAB, 'corpus', path))); } catch { continue; } // it was damaged before
  counts.tried++;
  const start = performance.now();
  try {
    const presentation = read(damaged, { onWarning: () => { warned = true; } });
    counts.read++;
    if (warned) counts.warned++;
    step = 'writing';
    const written = await write(presentation);
    step = 'reading again';
    read(written);
  } catch (error) {
    if (step === 'reading' && error instanceof DocumentError) counts.refused++;
    else {
      const { message, stack = '' } = error as Error, where = stack.split('\n').filter((line) => line.includes('/src/')).slice(0, 4).map((line) => line.replace(/^.*\/src\//, '')).join(' < ');
      const key = `${step}: ${message.slice(0, 120)} (${where})`;
      if (!failures.has(key)) failures.set(key, `${path} --state ${before}`);
    }
  }
  const time = performance.now() - start;
  if (time > SLOW) failures.set(`slow while ${step}: ${Math.round(time)} ms`, `${path} --state ${before}`);
  if (from !== undefined) break;
}
console.log(counts);
for (const [problem, example] of failures) console.log(`${problem}\n    ${example}`);
