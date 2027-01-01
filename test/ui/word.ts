// The page of test/ui.browser.ts for texts: the interface around a document that has something of everything.
import { bullets, createDocument, footnote, heading, numbers, paragraph, run, table } from '../../src/word/index.ts';
import type { CharacterProps } from '../../src/core/text/properties.ts';
import { plainText, type Paragraph, type RichText } from '../../src/core/text/text.ts';
import type { Table, WordDocument } from '../../src/word/model.ts';
import { openWord, type Toolbars, type WordOptions, type WordUi } from '../../src/ui/word/index.ts';
import { sideBySide } from './together.ts';

const long = 'Sales rose by nine percent and the workshop made more chairs than ever before. As the figures show, most of it came in the last quarter, when the new catalog had reached everybody who had asked for it.';
export const SAMPLE = (): WordDocument => createDocument([
  paragraph('The Workshop in 2026', { style: 'Title' }), paragraph('Annual report', { style: 'Subtitle' }),
  heading(1, 'Summary'),
  paragraph(['Sales rose by ', run('nine percent', { bold: true }), footnote('Without the shop in Malmö.'), ' and the workshop made more chairs than ever before.']),
  'Three things made the difference:', bullets(['a second steam box', 'the new catalog', 'fewer returns']),
  heading(1, 'Sales'), heading(2, 'By quarter'), long, heading(2, 'By product'),
  table([['Product', '2025', '2026'], ['Chairs', '512', '583'], ['Tables', '318', '331']], { style: 'TableGrid', headerRows: 1 }),
  heading(1, 'Next year'), numbers(['a new saw', 'a second van', 'an apprentice']), ...Array.from({ length: 24 }, () => long),
]);

const app = {
  kept: undefined as Toolbars | undefined,
  // What there is now, as short as can be.
  block: (at: number) => app.ui!.document.body.blocks[at] as Paragraph,
  text: (at: number): string => plainText({ blocks: [app.block(at)] }),
  plain: (text: RichText): string => plainText(text),
  props: (at: number): readonly CharacterProps[] => app.block(at).content.map(({ props }) => props),
  runs: (at: number) => app.block(at).content.map(({ text, props }) => [text, props.bold ?? false]),
  style: (at: number): string | undefined => app.block(at).props.style,
  table: () => app.ui!.document.body.blocks.find((block) => block.type === 'table') as unknown as Table,
  cell: (at = 0): string => plainText(app.table().rows[at]!.cells[0]!.content),
  ui: undefined as WordUi | undefined,
  async open(document: WordDocument = SAMPLE(), options: WordOptions = {}): Promise<void> {
    app.ui?.stop();
    globalThis.document.body.replaceChildren();
    globalThis.document.body.style.cssText = 'margin: 0; height: 100dvh';
    app.ui = await openWord(globalThis.document.body, document, { author: 'Ada', onToolbars: (toolbars) => { app.kept = toolbars; }, ...options });
  },
  blank: (options?: WordOptions) => app.open(createDocument(''), options),
  book: () => app.open(createDocument(Array.from({ length: 120 }, (_, i) => paragraph(long, { pageBreakBefore: i > 0 }))), { readOnly: true }),
  both: [] as readonly WordUi[],
  async together(columns?: string): Promise<void> {
    app.ui?.stop();
    const document = SAMPLE();
    app.both = await sideBySide((host, author) => openWord(host, document, { author }), columns);
    [app.ui] = app.both;
  },
};
Object.assign(globalThis, { app });
await app.open();
