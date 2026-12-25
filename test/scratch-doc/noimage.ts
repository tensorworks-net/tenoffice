import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../../tools/documents.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { read } from '../../src/word/doc/read.ts';
function walk(value: unknown, visit: (item: Record<string, unknown>) => void): void {
  if (Array.isArray(value)) { for (const item of value) walk(item, visit); return; }
  if (!value || typeof value !== 'object' || value instanceof Uint8Array) return;
  visit(value as Record<string, unknown>);
  for (const inner of Object.values(value)) walk(inner, visit);
}
const kinds: Record<string, number> = {}, first: Record<string, string> = {};
for (const { path, password, format } of await corpus()) {
  if (format !== 'doc' && format !== 'dot') continue;
  try {
    const document = read(readFileSync(join(LAB, 'corpus', path)), password === undefined ? {} : { password });
    let here = 0;
    walk([document.body, document.headers, document.comments], (item) => {
      const drawing = item['drawing'] as { type: string; image?: { media?: string } } | undefined;
      if (item['type'] !== 'drawing' || drawing?.type !== 'picture' || drawing.image?.media) return;
      here++;
      const key = `${item['anchor'] ? 'floating' : 'inline'} ${JSON.stringify(drawing, (name, value: unknown) => (typeof value === 'number' ? 0 : typeof value === 'string' && name !== 'type' ? '…' : value)).slice(0, 260)}`;
      kinds[key] = (kinds[key] ?? 0) + 1; first[key] ??= path;
    });
    if (here) console.log(here, path);
  } catch { /* told by the other script */ }
}
for (const [key, n] of Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(n, key, '--', first[key]);
