// A presentation on paper: its slides as they are, one to a page; its slides with their notes; or handouts, with several
// slides to a page.
import { withoutColors } from '../../core/drawing/paint/tones.ts';
import { setEntry } from '../../core/entries.ts';
import type { Page, Rect, Scene } from '../../core/paint/scene.ts';
import { rectPath, solid } from '../../core/paint/scene.ts';
import type { PageEnvironment } from '../../core/paint/pages.ts';
import type { Presentation, PrintSettings, Slide } from '../model.ts';
import { frameOf, sheetOf, sheetOfHandouts, sheetOfNotes, type Sheet } from '../resolve/index.ts';
import type { accessSlide } from './access/index.ts';
import type { Live } from './live.ts';
import { sheetWithNotesBeside } from './beside.ts';
import { sizeOfSheet } from './environment.ts';
import { paintSheet, slideIn } from './paint.ts';

export interface PagesOptions extends PrintSettings {
  readonly beside?: boolean;               // notes: beside the slide on a page that lies. Default: below it
  readonly down?: boolean;                 // handouts: one slide below the other, then the next column. Default: line by line
}

// In a file for others: what the speaker says and what was remarked is not for them.
const ON_THE_SLIDE = { notes: false, comments: false };

type Environment = PageEnvironment & { readonly access?: typeof accessSlide; readonly live?: Live };

// The slides alone unless something else is asked for: `presentation.print` is what its author would have. An outline is for
// whoever prints.
export function* pages(presentation: Presentation, environment: Environment, { colors = 'color', ...options }: PagesOptions = {}): Generator<Page> {
  const paper = { ...environment, printing: true };
  for (const page of inColor(presentation, paper, options)) yield colors === 'color' ? page : { ...page, scene: withoutColors(page.scene, colors) };
}

function* inColor(presentation: Presentation, environment: Environment, { what = 'slides', perPage = 6, hidden = false, framed = what === 'handouts', down = false, beside = false }: Omit<PagesOptions, 'colors'>): Generator<Page> {
  const slides = presentation.slides.filter((slide) => hidden || !slide.hidden);
  if (what === 'handouts') return yield* handouts(presentation, slides, environment, { perPage, framed, down });
  for (const slide of slides) {
    const sheet = what === 'notes' ? (beside ? sheetWithNotesBeside : sheetOfNotes)(presentation, slide) : sheetOf(presentation, slide), { width, height } = sizeOfSheet(sheet), scene = paintSheet(sheet, environment);
    const access = what === 'slides' ? environment.access?.(presentation, slide, environment, ON_THE_SLIDE) : undefined;
    const page: Page = { width, height, scene: framed && what !== 'notes' ? [...scene, frame({ x: 0, y: 0, width, height })] : scene, anchors: { [slide.id]: [0, 0] }, ...(access && { access }) };
    yield (what === 'slides' && environment.live?.(presentation, slide, page)) || page;
  }
}

const frame = (rect: Rect): Scene[number] => ({ type: 'path', path: rectPath(rect), stroke: { width: 0.75, paint: solid([0, 0, 0, 1]) } });

// ---- handouts ----

// Columns and rows on a page that stands. On one that lies they change places, but for three slides, whose notes stay beside
// them or go below.
const GRIDS = { 1: [1, 1], 2: [1, 2], 3: [2, 3], 4: [2, 2], 6: [2, 3], 9: [3, 3] } as const;
const MARGIN = 36, GAP = 18, LINES = 7;

function* handouts(presentation: Presentation, slides: readonly Slide[], environment: PageEnvironment, { perPage, framed, down }: { readonly perPage: keyof typeof GRIDS; readonly framed: boolean; readonly down: boolean }): Generator<Page> {
  for (let from = 0, page = 1; from < slides.length; from += perPage, page++) {
    const sheet = sheetOfHandouts(presentation, page), { width, height } = sizeOfSheet(sheet), scene = [...paintSheet(sheet, environment)], anchors: Record<string, readonly [number, number]> = {};
    const lies = width > height, [across, along] = GRIDS[perPage], [columns, rows] = lies ? [along, across] : [across, along], room = roomOn(sheet, width, height);
    const cell = (column: number, row: number): Rect => {
      const wide = (room.width - GAP * (columns - 1)) / columns, high = (room.height - GAP * (rows - 1)) / rows;
      return { x: room.x + column * (wide + GAP), y: room.y + row * (high + GAP), width: wide, height: high };
    };
    for (const [i, slide] of slides.slice(from, from + perPage).entries()) {
      const [column, row] = perPage === 3 ? (lies ? [i, 0] : [0, i]) : down ? [Math.floor(i / rows), i % rows] : [i % columns, Math.floor(i / columns)];
      const { item, rect } = slideIn(presentation, slide, cell(column, row), environment);
      scene.push(item, ...(framed ? [frame(rect)] : []), ...(perPage === 3 ? linesIn(lies ? cell(i, 1) : { ...cell(1, i), y: rect.y, height: rect.height }) : []));
      setEntry(anchors, slide.id, [rect.x, rect.y] as const);
    }
    yield { width, height, scene, anchors };
  }
}

// What the header and the footer leave free.
function roomOn(sheet: Sheet, width: number, height: number): Rect {
  const frames = sheet.notesMaster!.shapes.flatMap((shape) => (shape.placeholder ? frameOf(shape, sheet) ?? [] : []));
  const top = Math.max(MARGIN, ...frames.filter(({ y, height: high }) => y + high / 2 < height / 4).map(({ y, height: high }) => y + high)), bottom = Math.min(height - MARGIN, ...frames.filter(({ y, height: high }) => y + high / 2 > height * 0.75).map(({ y }) => y));
  return { x: MARGIN, y: top + GAP, width: width - 2 * MARGIN, height: Math.max(1, bottom - top - 2 * GAP) };
}

const linesIn = ({ x, y, width, height }: Rect): Scene => Array.from({ length: LINES }, (_, i) => {
  const at = y + ((i + 1) * height) / LINES;
  return { type: 'path', path: [['M', x, at], ['L', x + width, at]], stroke: { width: 0.75, paint: solid([0, 0, 0, 1]) } };
});
