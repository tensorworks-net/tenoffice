// Shows the first page of a Word document as soon as something can be read of it, and again when its fonts have come: see
// test/slow-line.browser.ts.
import { read } from '@tensorworks-net/tenoffice';
import { webFonts } from '@tensorworks-net/tenoffice/core/fonts/web';
import { showPage } from '@tensorworks-net/tenoffice/core/paint';
import { layoutDocument, loadPainters, paintPage, type WordLayout } from '@tensorworks-net/tenoffice/word/layout';

const times: Record<string, number> = {}, mark = (what: string): void => { times[what] = performance.now(); };
const [document, web] = await Promise.all([
  fetch('/document.docx').then(async (response) => read(new Uint8Array(await response.arrayBuffer()), { name: 'document.docx' })),
  webFonts('/fonts/').then((fonts) => { mark('list of fonts'); return fonts; }),
]);
if (document.kind !== 'word') throw new Error('This is no Word document');
const painters = await loadPainters(document), canvas = globalThis.document.createElement('canvas');
globalThis.document.body.append(canvas);

async function show(): Promise<readonly string[]> {
  const layout: WordLayout = layoutDocument(document as Parameters<typeof layoutDocument>[0], { fonts: web.fonts, hyphenate: web.hyphenate, ...painters }), page = layout.pageAt(0)!;
  await showPage(canvas, paintPage(layout.context, page), { media: document.media, fonts: web.fonts });
  return page.bands.flatMap(({ columns }) => columns.flatMap(({ blocks }) => blocks.flatMap((block) => (block.type === 'paragraph' ? block.layout.lines.map(({ start, end, top }) => `${start}-${end} at ${(block.y + top).toFixed(2)}`) : [`table ${block.height}`]))));
}
const first = await show();
mark('readable');
const before = canvas.toDataURL();
let last = first, rounds = 0;
while (await web.load()) { last = await show(); rounds++; }
mark('in its fonts');
Object.assign(globalThis, { done: { times, rounds, lines: last.length, moved: last.flatMap((line, i) => (line === first[i] ? [] : [`${first[i]} → ${line}`])) }, pictures: [before, canvas.toDataURL()] });
