// What the pointer is on in a show, and what a click there does.
import { newNumber } from '../../core/drawing/edit/ids.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { invertMatrix, transformPoint } from '../../core/paint/scene.ts';
import { blockSelectionRects } from '../../core/text/layout.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import { blockStarts, inlineLength, isParagraph, type RichText } from '../../core/text/text.ts';
import { stateOf, stepsOf } from '../animate/scene.ts';
import type { ShapeState } from '../animate/state.ts';
import type { SlideEnvironment } from '../layout/environment.ts';
import { hitTest, type Hit } from '../layout/hit.ts';
import { placeOf, textAt } from '../layout/text.ts';
import type { Presentation, Slide } from '../model.ts';
import { behind, sheetOf, sheetOfLayout, sheetOfMaster, type Sheet } from '../resolve/index.ts';
import { isPlayer } from './media.ts';
import { currentSlide, goTo, momentOf, next, resume, runCustomShow, type ShowPlace, type ShowState } from './state.ts';

// Something that answers to the pointer, which should be a hand there.
export interface ShowSpot {
  readonly link?: Hyperlink;               // what a click follows. Its `url` is for the application to open
  readonly over?: Hyperlink;               // what the pointer follows as soon as it is here
  readonly shape?: string;                 // whose own animations, or film, a click plays
}

export function pointAt(presentation: Presentation, state: ShowState, x: number, y: number, now: number, environment: SlideEnvironment): ShowSpot | undefined {
  const slide = currentSlide(presentation, state);
  if (!slide || state.screen) return undefined;
  const there = asShown(presentation, slide, state, now, environment), sheet = sheetOf(presentation, there), hit = hitTest(sheet, x, y, environment);
  if (hit) return spotOf(hit, slide, sheet, x, y, environment);
  for (const { of } of behind(sheet).toReversed()) {
    const below = of === 'layout' ? sheetOfLayout(presentation, slide.layout) : sheetOfMaster(presentation, entryOf(presentation.layouts, slide.layout)?.master ?? presentation.masterOrder[0] ?? '');
    const found = hitTest(below, x, y, environment);
    if (found && ![...found.groups ?? [], found.drawing].some(({ placeholder }) => placeholder)) return spotOf(found, undefined, below, x, y, environment);
  }
  return undefined;
}

// The slide with its shapes where they are now, and without those that are not there.
function asShown(presentation: Presentation, slide: Slide, state: ShowState, now: number, environment: SlideEnvironment): Slide {
  const { shapes } = stateOf(presentation, slide, momentOf(presentation, state, now), environment), sheet = sheetOf(presentation, slide);
  if (!Object.keys(shapes).length) return slide;
  return { ...slide, id: newNumber(), shapes: slide.shapes.flatMap((drawing) => {
    const look = entryOf(shapes, drawing.id);
    return !look ? [drawing] : look.visible && look.opacity > 0 ? [moved(drawing, look, sheet)] : [];
  }) };
}
function moved(drawing: Drawing, { x, y, scaleX, scaleY, rotation }: ShapeState, sheet: Sheet): Drawing {
  const frame = placeOf({ drawing }, sheet);
  if (!frame || (!x && !y && !rotation && scaleX === 1 && scaleY === 1)) return drawing;
  const width = frame.width * Math.abs(scaleX), height = frame.height * Math.abs(scaleY);
  return { ...drawing, frame: { ...frame, x: frame.x + x + (frame.width - width) / 2, y: frame.y + y + (frame.height - height) / 2, width, height, rotation: (frame.rotation ?? 0) + rotation } };
}

function spotOf(hit: Hit, slide: Slide | undefined, sheet: Sheet, x: number, y: number, environment: SlideEnvironment): ShowSpot | undefined {
  const around = [hit.drawing, ...(hit.groups ?? []).toReversed()], find = (kind: 'link' | 'hoverLink'): Hyperlink | undefined => around.find((drawing) => leads(drawing[kind]))?.[kind];
  const inText = linkInText(hit, sheet, x, y, environment), link = inText ?? find('link'), over = find('hoverLink');
  const plays = inText || !slide ? undefined : around.find((drawing) => stepsOf(slide).some(({ trigger }) => trigger === drawing.id) || isPlayer(slide, drawing));
  return link || over || plays ? { ...(link && { link }), ...(over && { over }), ...(plays && { shape: plays.id }) } : undefined;
}
const leads = (link: Hyperlink | undefined): boolean => link !== undefined && (link.url !== undefined || link.anchor !== undefined || (link.action !== undefined && !/^ppaction:\/\/(media|noaction)/.test(link.action)));

function linkInText(hit: Hit, sheet: Sheet, x: number, y: number, environment: SlideEnvironment): Hyperlink | undefined {
  const layout = hit.part === 'text' ? textAt(hit, sheet, environment) : undefined, text = hit.cell ? cellText(hit) : hit.drawing.type === 'shape' ? hit.drawing.text : undefined;
  if (!layout || !text) return undefined;
  const [u, v] = transformPoint(invertMatrix(layout.matrix), x, y);
  return linksIn(text).find(({ from, to }) => blockSelectionRects(layout.block, from, to, environment.fonts).some((at) => u >= at.x && u <= at.x + at.width && v >= at.y && v <= at.y + at.height))?.link;
}
const cellText = ({ drawing, cell }: Hit): RichText | undefined => (drawing.type === 'table' && cell ? drawing.table.rows[cell.row]?.cells[cell.column]?.text : undefined);

function linksIn(text: RichText): { readonly link: Hyperlink; readonly from: number; readonly to: number }[] {
  const starts = blockStarts(text);
  return text.blocks.flatMap((block, i) => {
    let to = starts[i]!;
    return isParagraph(block) ? block.content.flatMap((inline) => { const from = to, { link } = inline.props; to += inlineLength(inline); return link && leads(link) ? [{ link, from, to }] : []; }) : [];
  });
}

// ---- clicks ----

// A click at a spot, or on nothing in particular, which goes on unless the slide does not want that.
export function click(presentation: Presentation, state: ShowState, spot: ShowSpot | undefined, now: number): ShowState {
  if (state.screen || state.paused !== undefined) return resume(state, now);
  if (spot?.shape !== undefined) state = { ...state, clicks: [...state.clicks, { at: now, shape: spot.shape }] };
  if (spot?.link) return follow(presentation, state, spot.link, now);
  if (spot?.shape !== undefined) return state;
  const stays = presentation.show?.type === 'kiosk' || (state.slide !== undefined && currentSlide(presentation, state)?.transition?.onClick === false);
  // Animations wait for clicks all the same.
  if (!stays) return next(presentation, state, now);
  const after = presentation.show?.type === 'kiosk' ? state : next(presentation, state, now);
  return after.slide === state.slide ? after : state;
}

const PLACES: Readonly<Record<string, ShowPlace>> = { nextslide: 'next', previousslide: 'previous', firstslide: 'first', lastslide: 'last', lastslideviewed: 'viewed', endshow: 'end' };

export function follow(presentation: Presentation, state: ShowState, { action = '', anchor }: Hyperlink, now: number): ShowState {
  const place = entryOf(PLACES, action), custom = /^ppaction:\/\/customshow\?id=(\d+)(&return=true)?/.exec(action);
  if (place) return goTo(presentation, state, place, now);
  if (custom) return runCustomShow(presentation, state, custom[1]!, now, Boolean(custom[2]));
  return anchor === undefined ? state : goTo(presentation, state, { slide: anchor }, now);
}
