import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus } from '../../tools/documents.ts';
import { LAB } from '../../tools/corpus/source.ts';
import { read } from '../../src/word/doc/read.ts';
const kinds: Record<string, number> = {}, first: Record<string, string> = {};
function walk(value: unknown, visit: (item: Record<string, unknown>) => void): void {
  if (Array.isArray(value)) { for (const item of value) walk(item, visit); return; }
  if (!value || typeof value !== 'object' || value instanceof Uint8Array) return;
  visit(value as Record<string, unknown>);
  for (const inner of Object.values(value)) walk(inner, visit);
}
type Item = { text?: string; embed?: { type: string; instruction?: string; anchor?: unknown; drawing?: { type: string; image?: { media?: string; url?: string }; crop?: unknown } } };
const say = ({ text, embed }: Item): string => (text !== undefined ? 'text' : embed!.type === 'fieldStart' ? `[${embed!.instruction!.trim().split(/\s/)[0]}` : embed!.type === 'fieldEnd' ? ']' : embed!.type === 'drawing' ? `${embed!.anchor ? 'floating' : 'inline'}-${embed!.drawing!.type}${embed!.drawing!.type === 'picture' && !embed!.drawing!.image?.media && !embed!.drawing!.image?.url ? '-EMPTY' : ''}` : embed!.type);
for (const { path, password, format } of await corpus()) {
  if (format !== 'doc' && format !== 'dot') continue;
  try {
    const document = read(readFileSync(join(LAB, 'corpus', path)), password === undefined ? {} : { password });
    walk([document.body, document.headers], (item) => {
      const content = item['content'];
      if (!Array.isArray(content)) return;
      const said = (content as Item[]).filter((c) => c && typeof c === 'object' && ('text' in c || 'embed' in c)).map(say);
      said.forEach((word, i) => { if (word.endsWith('EMPTY')) { const key = said.slice(Math.max(0, i - 2), i + 2).join(' '); kinds[key] = (kinds[key] ?? 0) + 1; first[key] ??= path; } });
    });
  } catch { /* told by the other script */ }
}
for (const [key, n] of Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(n, key, '--', first[key]);
