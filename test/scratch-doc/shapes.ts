// Which drawings come out of real files, and which shapes in the file have no drawing.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../../tools/documents.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { read } from '../../src/word/doc/read.ts';
import { open } from '../../src/word/doc/open.ts';
import { readPlc } from '../../src/word/doc/plc.ts';
const totals: Record<string, number> = {}, examples: Record<string, string> = {};
const add = (key: string, path: string): void => { totals[key] = (totals[key] ?? 0) + 1; examples[key] ??= path; };
function walk(value: unknown, visit: (item: Record<string, unknown>) => void): void {
  if (Array.isArray(value)) { for (const item of value) walk(item, visit); return; }
  if (!value || typeof value !== 'object' || value instanceof Uint8Array) return;
  visit(value as Record<string, unknown>);
  for (const inner of Object.values(value)) walk(inner, visit);
}
for (const { path, password, format } of await corpus()) {
  if (format !== 'doc' && format !== 'dot') continue;
  try {
    const data = readFileSync(join(LAB, 'corpus', path)), options = password === undefined ? {} : { password };
    const document = read(data, options), { fib, streams } = open(data, options);
    const plc = (name: 'shapes' | 'headerShapes'): number => { const [at, length] = fib.parts.get(name) ?? [0, 0]; return length ? readPlc(streams.table.subarray(at, at + length), 26).entries.length : 0; };
    let floating = 0;
    walk([document.body, document.headers, document.comments], (item) => {
      if (item['type'] !== 'drawing' || !item['drawing']) return;
      const drawing = item['drawing'] as { type: string; frame?: { width: number; height: number }; geometry?: unknown; image?: { media?: string } };
      if (item['anchor']) floating++;
      add(`${item['anchor'] ? 'floating' : 'inline'} ${drawing.type}`, path);
      if (!drawing.frame || !Number.isFinite(drawing.frame.width) || !Number.isFinite(drawing.frame.height)) add('no usable frame', path);
      else if (drawing.frame.width <= 0 && drawing.frame.height <= 0) add('empty frame', path);
      if (drawing.type === 'picture' && !drawing.image?.media) add('picture without an image', path);
    });
    const wanted = plc('shapes') + plc('headerShapes');
    if (wanted !== floating) { add(`shapes ${wanted > floating ? 'lost' : 'extra'}`, `${path} ${wanted} in the file, ${floating} read`); if (Math.abs(wanted - floating) > 0) console.log(path, wanted, floating); }
  } catch { /* told by the other script */ }
}
for (const key of Object.keys(totals).sort()) console.log(totals[key], key, '--', examples[key]);
