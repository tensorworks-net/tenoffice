// The page of test/ui.browser.ts for presentations: the interface around one that has something of everything.
import { bullets, chart, createPresentation, line, shape, table } from '../../src/slides/index.ts';
import type { CharacterProps } from '../../src/core/text/properties.ts';
import { isParagraph, plainText } from '../../src/core/text/text.ts';
import type { Drawing } from '../../src/core/drawing/model.ts';
import { animationsOf } from '../../src/slides/edit/animations.ts';
import { notesOf } from '../../src/slides/resolve/index.ts';
import type { Presentation, Slide } from '../../src/slides/model.ts';
import { openSlides, type SlidesOptions, type SlidesUi, type Toolbars } from '../../src/ui/slides/index.ts';

export const SAMPLE = (): Presentation => createPresentation({
  slides: [
    { layout: 'Title Slide', title: 'The Workshop in 2026', content: 'Annual report', notes: 'Welcome everybody, and wait for the last of them.' },
    { title: 'What made the difference', content: bullets(['A second steam box', 'The new catalog', 'Fewer returns']), section: 'The year' },
    { title: 'Sales', content: chart('column', [['', '2025', '2026'], ['Chairs', 512, 583], ['Tables', 318, 331], ['Benches', 120, 205]], { title: 'Pieces sold' }) },
    { title: 'By product', content: table([['Product', '2025', '2026'], ['Chairs', '512', '583'], ['Tables', '318', '331']]) },
    {
      title: 'How it is made', section: 'The work', content: [
        shape('roundRect', { x: 90, y: 220, width: 200, height: 90 }, { text: 'Cut' }), shape('roundRect', { x: 380, y: 220, width: 200, height: 90 }, { text: 'Bend' }), shape('roundRect', { x: 670, y: 220, width: 200, height: 90 }, { text: 'Join' }),
        line([290, 265], [380, 265], { arrow: 'end' }), line([580, 265], [670, 265], { arrow: 'end' }),
      ],
    },
    { layout: 'Blank' },
  ],
});

const app = {
  kept: undefined as Toolbars | undefined,
  // What there is now, as short as can be.
  slide: (at?: number): Slide => app.ui!.document.slides[at ?? app.ui!.index]!,
  titles: (): string[] => app.ui!.document.slides.map(({ shapes }) => app.words(shapes[0])),
  words: (drawing: Drawing | undefined): string => (drawing?.type === 'shape' && drawing.text ? plainText(drawing.text) : ''),
  texts: (at?: number): string[] => app.slide(at).shapes.map(app.words),
  props: (shape: number, at?: number): readonly CharacterProps[] => { const one = app.slide(at).shapes[shape]; return one?.type === 'shape' ? one.text?.blocks.flatMap((block) => (isParagraph(block) ? block.content.map(({ props }) => props) : [])) ?? [] : []; },
  frames: (at?: number): (readonly number[])[] => app.slide(at).shapes.map(({ frame }) => (frame ? [frame.x, frame.y, frame.width, frame.height].map(Math.round) : [])),
  types: (at?: number): string[] => app.slide(at).shapes.map(({ type }) => type),
  chosen: (): string => { const { selection } = app.ui!; return 'slides' in selection ? `slides ${selection.slides.map(({ path }) => path[1])}` : 'drawings' in selection ? `drawings ${selection.drawings.map(({ path }) => path.at(-1))}` : `text ${selection.anchor.offset}-${selection.focus.offset}`; },
  notes: (at?: number): string => { const text = notesOf(app.slide(at)); return text ? plainText(text) : ''; },
  effects: (): string[] => animationsOf(app.ui!.document, ['slides', app.ui!.index]).map(({ shape, trigger, effectClass }) => `${shape && app.slide().shapes.findIndex(({ id }) => id === shape)} ${trigger} ${effectClass}`),
  // Where something of the slide is on the screen.
  place: (x: number, y: number): readonly [number, number] => { const { left, top } = app.ui!.view.bench.getBoundingClientRect(), [across, down] = app.ui!.view.placeOf([x, y]); return [left + across, top + down]; },
  ui: undefined as SlidesUi | undefined,
  async open(document: Presentation = SAMPLE(), options: SlidesOptions = {}): Promise<void> {
    app.ui?.stop();
    globalThis.document.body.replaceChildren();
    globalThis.document.body.style.cssText = 'margin: 0; height: 100dvh';
    app.ui = await openSlides(globalThis.document.body, document, { author: 'Ada', onToolbars: (toolbars) => { app.kept = toolbars; }, ...options });
  },
  blank: (options?: SlidesOptions) => app.open(createPresentation({ slides: [{ layout: 'Title Slide', title: '', content: '' }] }), options),
};
Object.assign(globalThis, { app });
await app.open();
