// The page of test/ui.browser.ts for presentations: the interface around one that has something of everything.
import { bullets, chart, createPresentation, line, shape, table } from '../../src/slides/index.ts';
import type { CharacterProps } from '../../src/core/text/properties.ts';
import { isParagraph, plainText } from '../../src/core/text/text.ts';
import type { Drawing } from '../../src/core/drawing/model.ts';
import { animationsOf } from '../../src/slides/edit/animations.ts';
import { notesOf } from '../../src/slides/resolve/index.ts';
import type { Presentation, Slide } from '../../src/slides/model.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import { solid, type PathData } from '../../src/core/paint/scene.ts';
import { openSlides, type SlidesOptions, type SlidesUi, type Toolbars } from '../../src/ui/slides/index.ts';
import { sideBySide, told } from './together.ts';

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
  // Whether something is seen there, over the slide or beside it.
  isMarked: (x: number, y: number): boolean => {
    const { bench } = app.ui!.view, [across, down] = app.place(x, y);
    return [...bench.querySelectorAll('canvas')].slice(1).some((canvas) => {
      const { left, top, width, height } = canvas.getBoundingClientRect();
      return !canvas.hidden && width > 0 && canvas.getContext('2d')!.getImageData((across - left) * canvas.width / width, (down - top) * canvas.height / height, 1, 1).data[3]! > 0;
    });
  },
  // How far each picture in the list is from the edges of what is seen around it when it is selected.
  margins: (): number[][] => [...document.querySelectorAll('.to-thumb')].map((row) => {
    const around = row.getBoundingClientRect(), own = row.querySelector('canvas')!.getBoundingClientRect();
    return [own.top - around.top, around.right - own.right, around.bottom - own.bottom, own.left - around.left].map((value) => Math.round(value * 2) / 2);
  }),
  numbered: (): boolean => [...document.querySelectorAll('.to-thumb')].every((row, i) => {
    const picture = row.querySelector('canvas')!.getBoundingClientRect(), number = row.querySelector('.to-slide-number')!;
    const label = number.getBoundingClientRect(), right = picture.right - label.right, bottom = picture.bottom - label.bottom;
    return number.textContent === String(i + 1) && label.width > 0 && label.height > 0 && right > 0 && right < 10 && bottom > 0 && bottom < 10;
  }),
  // How many pixels are neither in nor out where a circle is cut from something on a canvas that is in no page.
  softPixels: (): number => {
    const canvas = new OffscreenCanvas(60, 60), context = canvas.getContext('2d')!, r = 25, k = 0.5523 * r, c = 30;
    const circle: PathData = [['M', c, c - r], ['C', c + k, c - r, c + r, c - k, c + r, c], ['C', c + r, c + k, c + k, c + r, c, c + r], ['C', c - k, c + r, c - r, c + k, c - r, c], ['C', c - r, c - k, c - k, c - r, c, c - r], ['Z']];
    paintScene(context, [{ type: 'group', clip: circle, items: [{ type: 'path', path: [['M', 0, 0], ['L', 60, 0], ['L', 60, 60], ['L', 0, 60], ['Z']], fill: solid([255, 0, 0, 1]) }] }]);
    return context.getImageData(0, 0, 60, 60).data.filter((value, i) => i % 4 === 3 && value > 8 && value < 247).length;
  },
  ui: undefined as SlidesUi | undefined,
  async open(document: Presentation = SAMPLE(), options: SlidesOptions = {}): Promise<void> {
    app.ui?.stop();
    globalThis.document.body.replaceChildren();
    globalThis.document.body.style.cssText = 'margin: 0; height: 100dvh';
    app.ui = await openSlides(globalThis.document.body, document, { author: 'Ada', onToolbars: (toolbars) => { app.kept = toolbars; }, ...options });
  },
  hanging: () => createPresentation({ slides: [{ layout: 'Blank', content: shape('ellipse', { x: 330, y: 400, width: 300, height: 300 }) }] }),
  blank: (options?: SlidesOptions) => app.open(createPresentation({ slides: [{ layout: 'Title Slide', title: '', content: '' }] }), options),
  both: [] as readonly SlidesUi[],
  told: [] as unknown[],                   // of Ada's show
  async together(columns?: string): Promise<void> {
    app.ui?.stop();
    const document = SAMPLE();
    app.both = await sideBySide((host, author) => openSlides(host, document, { author }), columns);
    [app.ui] = app.both;
    app.told = [];
    app.ui!.audience = (show) => { app.told.push(told(show)); app.both[1]!.watch(told(show)); };
  },
  // What is painted, in short.
  look: (selector: string): string => { const canvas = globalThis.document.querySelector<HTMLCanvasElement>(selector)!, { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height); let sum = 7; for (let i = 0; i < data.length; i += 97) sum = (sum * 31 + data[i]!) | 0; return String(sum); },
};
Object.assign(globalThis, { app });
await app.open();
