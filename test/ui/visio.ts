// The page of test/ui.browser.ts for drawings: the interface around one of Visio, and around a sketch.
import { plainText } from '../../src/core/text/text.ts';
import { blankBoard } from '../../src/visio/board.ts';
import { createDrawing } from '../../src/visio/create.ts';
import { frameOf, guidesIn } from '../../src/visio/edit/index.ts';
import { fromBase64 } from '../../src/core/base64.ts';
import { read, write } from '../../src/visio/files.ts';
import type { VisioDocument, VisioShape } from '../../src/visio/model.ts';
import { pageSheets } from '../../src/visio/resolve/sheets.ts';
import { sizeOf } from '../../src/visio/resolve/pages.ts';
import { openVisio, type ChartUi, type Toolbars, type VisioOptions } from '../../src/ui/visio/index.ts';

export const SAMPLE = (): VisioDocument => createDrawing({
  pages: [
    {
      name: 'How an order goes', shapes: [
        { x: 60, y: 60, width: 144, height: 72, text: 'Order comes in', name: 'in' }, { x: 300, y: 48, width: 144, height: 96, outline: 'diamond', text: 'In stock?', name: 'ask' }, { x: 540, y: 60, width: 144, height: 72, text: 'Send it', name: 'send' }, { x: 300, y: 260, width: 144, height: 72, outline: 'ellipse', text: 'Make it', name: 'make' },
      ], lines: [{ from: 'in', to: 'ask', look: { ends: { end: 4 } } }, { from: 'ask', to: 'send', text: 'Yes', look: { ends: { end: 4 } } }, { from: 'ask', to: 'make', text: 'No', look: { ends: { end: 4 } } }, { from: 'make', to: 'send', look: { ends: { end: 4 } } }],
    },
    { name: 'The shop', shapes: [{ x: 100, y: 100, width: 300, height: 200, text: 'Counter' }] },
  ],
});
// A board without edges, as Excalidraw has them.
export const SKETCH = blankBoard;

const app = {
  kept: undefined as Toolbars | undefined,
  shapes: (ui?: ChartUi): readonly VisioShape[] => (ui ?? app.ui!).sheet!.shapes,
  texts: (ui?: ChartUi): string[] => app.shapes(ui).map(({ text }) => (text ? plainText(text) : '')),
  frames: (): (readonly number[])[] => { const { document, sheet } = app.ui!, size = sizeOf(document, sheet!); return pageSheets(document, sheet!).shapes.map((view) => { const { x, y, width, height } = frameOf(view, size); return [x, y, width, height].map(Math.round); }); },
  chosen: (): string => { const { selection } = app.ui!; return 'shapes' in selection ? `shapes ${selection.shapes.map(({ path }) => path.slice(3).filter((key) => key !== 'shapes').join('.')).join(',')}` : `text ${selection.anchor.offset}-${selection.focus.offset}`; },
  // Where something of the page is on the screen.
  place: (x: number, y: number): readonly [number, number] => { const { left, top } = app.ui!.view.bench.getBoundingClientRect(), [across, down] = app.ui!.view.placeOf([x, y]); return [left + across, top + down]; },
  ui: undefined as ChartUi | undefined,
  async open(document: VisioDocument = SAMPLE(), options: VisioOptions = {}): Promise<void> {
    app.ui?.stop();
    globalThis.document.body.replaceChildren();
    globalThis.document.body.style.cssText = 'margin: 0; height: 100dvh';
    app.ui = await openVisio(globalThis.document.body, document, { author: 'Ada', onToolbars: (toolbars) => { app.kept = toolbars; }, ...options });
  },
  file: async (data: string, options?: VisioOptions): Promise<void> => app.open(await read(fromBase64(data)), options),
  heads: (): Promise<void> => app.open(createDrawing({ pages: [{ lines: Array.from({ length: 46 }, (_, i) => ({ from: [60 + 180 * Math.floor(i / 12), 40 + 44 * (i % 12)] as const, to: [180 + 180 * Math.floor(i / 12), 40 + 44 * (i % 12)] as const, route: 'straight' as const, text: String(i), look: { line: { width: 1.5 }, ends: { end: i, endSize: 4 } } })) }] })),
  pair: () => createDrawing({ pages: [{ shapes: [{ x: 150, y: 150, width: 200, height: 140 }, { x: 280, y: 220, width: 200, height: 140, outline: 'ellipse' }] }] }),
  chain: () => createDrawing({ pages: [{ lines: [{ from: [150, 220], to: [280, 140] }, { from: [410, 220], to: [280, 140] }] }] }),
  sketch: (options?: VisioOptions): Promise<void> => app.open(SKETCH(), options),
  // Two people on one board, side by side: what each does goes to the other as plain data, as it would over a network.
  both: [] as ChartUi[],
  async together(): Promise<void> {
    app.ui?.stop();
    const { body } = globalThis.document, hosts = ['Ada', 'Bo'].map((name) => { const host = globalThis.document.createElement('div'); host.id = name; return host; });
    body.replaceChildren(...hosts);
    body.style.cssText = 'margin: 0; height: 100dvh; display: grid; grid-template-columns: 1fr 1fr; gap: 1px';
    const both = await Promise.all(hosts.map((host, i) => openVisio(host, SKETCH(), { author: ['Ada', 'Bo'][i]! }))), [a, b] = both as [ChartUi, ChartUi], copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
    app.both = both;
    [app.ui] = both;
    a.editor.on(({ origin }) => { if (origin !== 'remote') b.editor.merge(copy(a.editor.changes(b.editor.version))); });
    b.editor.on(({ origin }) => { if (origin !== 'remote') a.editor.merge(copy(b.editor.changes(a.editor.version))); });
    const one = a.seeOthers({ name: 'Ada', color: '#7c3aed' }, (sign) => { setTimeout(() => { two.receive(copy(sign)); }); }), two = b.seeOthers({ name: 'Bo', color: '#0f766e' }, (sign) => { setTimeout(() => { one.receive(copy(sign)); }); });
  },
  guides: async (format?: 'vsdx' | 'vdx') => {
    const { document, path } = app.ui!;
    return guidesIn(format ? await read(await write(document, format)) : document, path).map(({ direction, at }) => [direction, ...at.map(Math.round)]);
  },
  excalidraw: async (): Promise<string> => new TextDecoder().decode(await write(app.ui!.document, 'excalidraw')),
};
Object.assign(globalThis, { app });
await app.open();
