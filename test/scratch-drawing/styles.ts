import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MediaReader } from '../../src/core/drawing/ooxml/context.ts';
import { readTableStyles } from '../../src/core/drawing/ooxml/table.ts';
import { builtInTableStyles } from '../../src/core/drawing/paint/table-styles.ts';
import { equal } from '../../src/core/equal.ts';
import { Package } from '../../src/core/package/opc.ts';
import { parseXml } from '../../src/core/package/xml.ts';
const raw = JSON.parse(readFileSync(join(homedir(), 'tenoffice/tmp/drawing/tablestyles.json'), 'utf8')) as Record<string, unknown>;
const entries = Object.entries(raw);
console.log(entries.length, JSON.stringify(entries[0]).slice(0, 300));
const source = new Package(), found = new Map<string, unknown>();
for (const [id, value] of entries) {
  const body = (value as [string, string])[1];
  if (!body) continue;
  try {
    const { styles } = readTableStyles(parseXml(`<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="">${body}</a:tblStyleLst>`), { package: source, source: '/x', media: new MediaReader(source) });
    found.set(id.toUpperCase(), Object.values(styles)[0]);
  } catch (error) { console.log(id, String(error).slice(0, 100)); }
}
const plain = (style: { background?: unknown; parts: object }) => JSON.parse(JSON.stringify({ background: style.background, parts: Object.fromEntries(Object.entries(style.parts).filter(([, part]) => Object.keys(part as object).length)) }));
const count = { same: 0, different: 0, unseen: 0 };
for (const [id, style] of builtInTableStyles()) {
  const theirs = found.get(id.toUpperCase()) as never;
  if (!theirs) { count.unseen++; console.log('unseen', id, style.name); continue; }
  const a = plain(theirs), b = plain(style as never);
  if (equal(a, b)) { count.same++; continue; }
  count.different++;
  console.log('DIFFERS', style.name);
  if (!equal(a.background, b.background)) console.log('  background', JSON.stringify(a.background), '≠', JSON.stringify(b.background));
  for (const name of new Set([...Object.keys(a.parts), ...Object.keys(b.parts)])) if (!equal(a.parts[name], b.parts[name])) console.log(`  ${name}\n    file ${JSON.stringify(a.parts[name])}\n    ours ${JSON.stringify(b.parts[name])}`);
}
console.log(count);
