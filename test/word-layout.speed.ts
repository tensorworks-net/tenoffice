// How long it takes to lay out a long Word document, to show its first page, and to follow a keystroke, also while the rest is
// still being laid out in pieces and in a table of thousands of rows, and how long the longest of those pieces takes:
//   ./dev node test/word-layout.speed.ts [pages] [fixed]
// `fixed` leaves out what measuring real fonts takes, so that only layout itself is seen. Times are those of the processor, for
// other programs may be running.
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { isParagraph, paragraph, richText, run, type Block } from '../src/core/text/text.ts';
import { layoutDocument, paintPage, type WordLayout } from '../src/word/layout/index.ts';
import type { Table, WordDocument } from '../src/word/model.ts';
import { book, table, words } from './long-document.ts';

const clock = (): number => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
const time = <T>(what: string, run: () => T): T => {
  const start = clock(), result = run();
  console.log(`${what.padEnd(44)}${(clock() - start).toFixed(1).padStart(9)} ms`);
  return result;
};
const typed = (document: WordDocument, index: number, text: string): WordDocument => {
  const { blocks } = document.body, block = blocks[index]!;
  return isParagraph(block) ? { ...document,
    body: richText(blocks.with(index, { ...block, content: [run(text), ...block.content.slice(1)] })) } : document;
};

const fonts = process.argv[3] === 'fixed' ? fixedFonts(0.2) : (await import('../tools/environment.ts')).fonts;
const document = book(Number(process.argv[2] ?? 300));
time('first page', () => { const layout = layoutDocument(document, { fonts }); paintPage(layout.context, layout.pageAt(0)!); });
let layout = time('all pages', () => layoutDocument(document, { fonts }).finish());
console.log(`${layout.pages.length} pages, ${document.body.blocks.length} blocks`);
time('drawing all of them', () => { for (const page of layout.pages) paintPage(layout.context, page); });

// What an application does: the first page, then the rest in pieces while somebody types on the first page.
const longest = (what: string, layout: WordLayout): void => {
  let most = 0;
  for (let more = true; more;) {
    const start = clock();
    more = layout.advance(0);
    most = Math.max(most, clock() - start);
  }
  console.log(`${`the longest piece of ${what}`.padEnd(44)}${most.toFixed(1).padStart(9)} ms`);
};
longest('all pages', layoutDocument(document, { fonts }));
longest('a table of 5000 rows', layoutDocument({ ...document, body: richText([table(5000), paragraph('')]) }, { fonts }));
{
  let partly = layoutDocument(document, { fonts }), most = 0;
  partly.pageAt(0);
  for (let i = 0; i < 50; i++) {
    const next = typed(partly.document as WordDocument, 2, `${words(30)} ${'typed'.slice(0, i % 6)}`), start = clock();
    partly = partly.update(next);
    paintPage(partly.context, partly.pageAt(0)!);
    most = Math.max(most, clock() - start);
    partly.advance(5);
  }
  console.log(`${'the longest keystroke with the rest not laid out'.padEnd(44)}${most.toFixed(1).padStart(5)} ms; then ${partly.pages.length} pages were there`);
}

// Types into the same place again and again, and draws the page it is on each time.
function keystrokes(where: string, from: WordLayout, edit: (document: WordDocument, text: string) => WordDocument, isOn: (layout: WordLayout) => number,
  count = 200): WordLayout {
  const times: number[] = [];
  let layout = from;
  for (let i = 0; i < count; i++) {
    const next = edit(layout.document as WordDocument, `${words(5)} ${'typed'.slice(0, i % 6)}`), page = isOn(layout);
    const start = clock();
    layout = layout.update(next);
    const laid = layout.pageAt(page);
    if (laid) paintPage(layout.context, laid);
    layout.finish();
    times.push(clock() - start);
  }
  times.sort((a, b) => a - b);
  console.log(`a keystroke ${where}`.padEnd(44) + `${times[count >> 1]!.toFixed(1).padStart(9)} ms (worst ${times.at(-1)!.toFixed(1)})`);
  return layout;
}
const PLACES = [['at the start', 0.01], ['in the middle', 0.5], ['at the end', 0.99]] as const;
for (const [name, share] of PLACES) {
  let index = Math.floor(document.body.blocks.length * share);
  while (!isParagraph(document.body.blocks[index])) index++;
  layout = keystrokes(name, layout, (from, text) => typed(from, index, `${words(25)} ${text}`),
    ({ pages }) => pages.findLast(({ start }) => start.at.block <= index)!.index);
}
for (const [kind, props] of [['', {}], [', fitted to its content', { width: 'auto' }], [', of fixed width', { layout: 'fixed' }]] as const) {
  const whole = table(5000) as unknown as Table, blocks = [paragraph(words(20)), { ...whole, props: { ...whole.props, ...props } } as unknown as Block, paragraph('')];
  let rows = time(`a table of 5000 rows${kind}`, () => layoutDocument({ ...document, body: richText(blocks) }, { fonts }).finish());
  for (const [name, share] of PLACES) {
    const at = Math.floor(5000 * share);
    rows = keystrokes(`${name} of it`, rows, (from, text) => {
      const held = from.body.blocks[1] as unknown as Table, row = held.rows[at]!;
      return { ...from, body: richText(from.body.blocks.with(1, { ...held, rows: held.rows.with(at, { ...row,
        cells: row.cells.with(1, { ...row.cells[1]!, content: richText(text) }) }) } as unknown as Block)) };
    }, ({ pages }) => pages.findLast(({ start }) => start.at.block < 1 || (start.at.row ?? 0) <= at)!.index, 50);
  }
}
