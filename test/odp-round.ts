// Temporary: writes some presentations and says what differs when they are read again.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import * as formats from '../src/slides/odp/index.ts';
import { differences } from './differences.ts';

const [dir = 'x', every = '40', from = '0', most = '12', name = ''] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const all = (await corpus()).filter(({ format, path }) => /^(odp|otp|fodp)$/.test(format) && path.includes(name)), files = all.filter((_, i) => i % Number(every) === Number(from) % Number(every));
const places = new Map<string, { readonly files: Set<string>; readonly count: number; readonly values: string }>();
for (const { path, format } of files) {
  const started = performance.now(), own = formats[format as 'odp'];
  try {
    const document = await own.read!(new Uint8Array(readFileSync(join(LAB, 'corpus', path)))), written = await own.write!(document);
    writeFileSync(join(dir, basename(path)), written);
    const found = [...differences(document, await own.read!(written))].filter(([place]) => place !== '.properties.application');
    console.log(`${found.length ? 'DIFFERS' : 'ok'} ${path} ${Math.round(performance.now() - started)} ms ${found.length || ''}`);
    for (const [place, values] of found) {
      const known = places.get(place) ?? { files: new Set(), count: 0, values: `${basename(path)}: ${values}` };
      places.set(place, { ...known, files: known.files.add(path), count: known.count + 1 });
    }
  } catch (error) {
    console.log(`FAILED ${path} ${(error as Error).name === 'DocumentError' ? (error as Error).message : (error as Error).stack?.split('\n').slice(0, 4).join(' ')}`);
  }
}
for (const [place, { files: { size }, count, values }] of [...places].sort((a, b) => b[1].files.size - a[1].files.size).slice(0, Number(most))) console.log(`${size}/${count}`, place, '|', values.slice(0, 330));
