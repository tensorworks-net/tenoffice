// Temporary: how long each step of laying out a real document takes, and which pages take longest.
import { findDocuments, readDocument } from '../tools/documents.ts';
import { fonts } from '../tools/environment.ts';
import { layoutDocument, loadPainters, paintPage } from '../src/word/layout/index.ts';
import type { WordDocument } from '../src/word/model.ts';
const clock = (): number => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
for (const name of process.argv.slice(2)) {
  const [file] = await findDocuments(name);
  let at = clock();
  const { document } = await readDocument(file!) as unknown as { document: WordDocument };
  const read = clock() - at; at = clock();
  const options = { fonts, ...await loadPainters(document) };
  const load = clock() - at; at = clock();
  const layout = layoutDocument(document, options), made = clock() - at;
  const steps: { page: number; ms: number }[] = [];
  for (let i = 0; ; i++) { const t = clock(), page = layout.pageAt(i); steps.push({ page: i, ms: clock() - t }); if (!page) break; }
  const paints: { page: number; ms: number }[] = [];
  for (const page of layout.pages) { const t = clock(); paintPage(layout.context, page); paints.push({ page: page.index, ms: clock() - t }); }
  const sum = (list: { ms: number }[]) => list.reduce((s, { ms }) => s + ms, 0).toFixed(0), worst = (list: { page: number; ms: number }[]) =>
    list.toSorted((a, b) => b.ms - a.ms).slice(0, 6).map(({ page, ms }) => `${page + 1}: ${ms.toFixed(0)}`).join(', ');
  console.log(`${name.slice(-50)}\n  read ${read.toFixed(0)}, load ${load.toFixed(0)}, begin ${made.toFixed(1)}; ${layout.pages.length} pages, ${document.body.blocks.length} blocks, layout ${sum(steps)}, worst pages ${worst(steps)}; paint ${sum(paints)}, worst ${worst(paints)}`);
}
