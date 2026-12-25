// Compares the table styles that are built in with what files that name them say: `./dev node test/table-styles.corpus.ts`.
// Programs other than PowerPoint write some of them differently, so what most files say counts.
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DrawingTableStyle } from '../src/core/drawing/model.ts';
import { MediaReader } from '../src/core/drawing/ooxml/context.ts';
import { readTableStyles } from '../src/core/drawing/ooxml/table.ts';
import { builtInTableStyles } from '../src/core/drawing/paint/table-styles.ts';
import { equal } from '../src/core/equal.ts';
import { Package } from '../src/core/package/opc.ts';

const root = join(homedir(), 'tenoffice/corpus'), part = '/ppt/tableStyles.xml';
const found = new Map<string, Map<string, number>>();
for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(ppt|pot|pps)[xm]$/i.test(name))) {
  try {
    const source = Package.read(readFileSync(join(root, file))), list = source.xml(part);
    if (!list) continue;
    for (const [id, style] of Object.entries(readTableStyles(list, { package: source, source: part, media: new MediaReader(source) }).styles)) {
      const known = found.get(id) ?? new Map<string, number>(), text = JSON.stringify(plain(style));
      known.set(text, (known.get(text) ?? 0) + 1);
      found.set(id, known);
    }
  } catch { /* damaged files are looked at elsewhere */ }
}

// Without what makes no difference: parts that say nothing, and black, which the reference to the font names beside the color.
function plain(style: DrawingTableStyle): unknown {
  const parts = Object.entries(style.parts).filter(([, part]) => Object.keys(part).length).sort(([a], [b]) => (a < b ? -1 : 1));
  return { background: style.background, parts: Object.fromEntries(parts) };
}

const count = { same: 0, different: 0, unseen: 0 };
for (const [id, style] of builtInTableStyles()) {
  const variants = [...(found.get(id) ?? [])].sort((a, b) => b[1] - a[1]), own = JSON.parse(JSON.stringify(plain(style)));
  if (!variants.length) { count.unseen++; console.log(`${style.name}: in no file`); continue; }
  const at = variants.findIndex(([text]) => equal(JSON.parse(text), own));
  if (at >= 0) { count.same++; continue; }
  count.different++;
  const theirs = JSON.parse(variants[0]![0]) as { parts: Record<string, unknown>; background?: unknown }, ours = own as typeof theirs;
  console.log(`${style.name} (${variants[0]![1]} files)`);
  if (!equal(theirs.background, ours.background)) console.log('  background', JSON.stringify(theirs.background), '≠', JSON.stringify(ours.background));
  for (const name of new Set([...Object.keys(theirs.parts), ...Object.keys(ours.parts)])) {
    if (!equal(theirs.parts[name], ours.parts[name])) console.log(`  ${name}\n    file ${JSON.stringify(theirs.parts[name])}\n    ours ${JSON.stringify(ours.parts[name])}`);
  }
}
console.log(count);
