// The kinds of placeholders (PlaceholderEnum, MS-PPT 2.13.21), and the arrangements of them that slides had before
// layouts could be made freely (SlideLayoutType, 2.13.25), with the names these have in a .pptx.
import type { Placeholder } from '../../core/drawing/model.ts';
import { TEXT } from './names.ts';

type Kind = Pick<Placeholder, 'type' | 'vertical'>;

// By number. Those of masters come first, then those of slides.
export const PLACEHOLDERS: readonly (Kind | undefined)[] = [
  undefined, { type: 'title' }, { type: 'body' }, { type: 'centeredTitle' }, { type: 'subtitle' }, { type: 'slideImage' }, { type: 'body' }, { type: 'date' },
  { type: 'slideNumber' }, { type: 'footer' }, { type: 'header' }, { type: 'slideImage' }, { type: 'body' }, { type: 'title' }, { type: 'body' },
  { type: 'centeredTitle' }, { type: 'subtitle' }, { type: 'title', vertical: true }, { type: 'body', vertical: true }, { type: 'object' }, { type: 'chart' },
  { type: 'table' }, { type: 'clipArt' }, { type: 'diagram' }, { type: 'media' }, { type: 'object', vertical: true }, { type: 'picture' },
];
export const SIZES = ['full', 'half', 'quarter'] as const;
export const MASTER = { title: 1, body: 2, centeredTitle: 3, subtitle: 4, slideImage: 5, notes: 6, date: 7, slideNumber: 8, footer: 9, header: 10 } as const;
export const ON_SLIDE = {
  slideImage: 11, notes: 12, title: 13, body: 14, centeredTitle: 15, subtitle: 16, verticalTitle: 17, verticalBody: 18, object: 19, chart: 20, table: 21, clipArt: 22,
  diagram: 23, media: 24, verticalObject: 25, picture: 26,
} as const;

// Those that layouts and masters have for dates, footers and numbers, on slides by the same index as on their layout.
export const FOOTERS = { date: 10, footer: 11, slideNumber: 12 } as const;

// ---- arrangements ----

// A place in the area of the title or of the body, in shares of it.
export interface Place { readonly in: 'title' | 'body' | 'all' | 'page'; readonly x: number; readonly y: number; readonly width: number; readonly height: number }

export interface Arrangement {
  readonly name: string;
  readonly type: string;                   // ST_SlideLayoutType
  readonly places: readonly (Place | undefined)[]; // of the placeholders in turn; undefined: that of the master
  readonly text: readonly number[];        // which style their text has
}

const { title, body, centerTitle, centerBody, halfBody, quarterBody } = TEXT;
const part = (x: number, y: number, width: number, height: number, area: Place['in'] = 'body'): Place => ({ in: area, x, y, width, height });
const HALF = 0.4896, SECOND = 1 - HALF;    // with the space between them
const LEFT = part(0, 0, HALF, 1), RIGHT = part(SECOND, 0, HALF, 1), TOP = part(0, 0, 1, HALF), BOTTOM = part(0, SECOND, 1, HALF);
const TOP_LEFT = part(0, 0, HALF, HALF), TOP_RIGHT = part(SECOND, 0, HALF, HALF), BOTTOM_LEFT = part(0, SECOND, HALF, HALF), BOTTOM_RIGHT = part(SECOND, SECOND, HALF, HALF);

const ARRANGEMENTS: Readonly<Record<number, Arrangement>> = {
  0: { name: 'Title Slide', type: 'title', places: [part(0.075, 0.31, 0.85, 0.2144, 'page'), part(0.15, 0.5667, 0.7, 0.2556, 'page')], text: [centerTitle, centerBody] },
  1: { name: 'Title and Text', type: 'tx', places: [undefined, undefined], text: [title, body] },
  2: { name: 'Title Slide', type: 'title', places: [undefined, undefined], text: [centerTitle, centerBody] },
  7: { name: 'Title Only', type: 'titleOnly', places: [undefined], text: [title] },
  8: { name: 'Two Content', type: 'twoObj', places: [undefined, LEFT, RIGHT], text: [title, halfBody, halfBody] },
  9: { name: 'Two Rows', type: 'txOverObj', places: [undefined, TOP, BOTTOM], text: [title, halfBody, halfBody] },
  10: { name: 'Content and Two Content', type: 'objAndTwoObj', places: [undefined, LEFT, TOP_RIGHT, BOTTOM_RIGHT], text: [title, halfBody, quarterBody, quarterBody] },
  11: { name: 'Two Content and Content', type: 'twoObjAndObj', places: [undefined, TOP_LEFT, BOTTOM_LEFT, RIGHT], text: [title, quarterBody, quarterBody, halfBody] },
  13: { name: 'Two Content over Text', type: 'twoObjOverTx', places: [undefined, TOP_LEFT, TOP_RIGHT, BOTTOM], text: [title, quarterBody, quarterBody, halfBody] },
  14: { name: 'Four Content', type: 'fourObj', places: [undefined, TOP_LEFT, TOP_RIGHT, BOTTOM_LEFT, BOTTOM_RIGHT], text: [title, quarterBody, quarterBody, quarterBody, quarterBody] },
  15: { name: 'Content', type: 'objOnly', places: [part(0, 0, 1, 1, 'all')], text: [body] },
  16: { name: 'Blank', type: 'blank', places: [], text: [] },
  17: { name: 'Title and Vertical Text', type: 'vertTx', places: [undefined, undefined], text: [title, body] },
  18: { name: 'Vertical Title and Text', type: 'vertTitleAndTx', places: [part(0.75, 0, 0.25, 1, 'all'), part(0, 0, 0.73, 1, 'all')], text: [title, body] },
};
export const BLANK = 16, TITLE_SLIDE = 0, TITLE_MASTER = 2, TITLE_AND_BODY = 1, TITLE_ONLY = 7;
export const arrangementOf = (geometry: number): Arrangement => ARRANGEMENTS[geometry] ?? ARRANGEMENTS[BLANK]!;

// What of these a .pptx has a name of its own for, by the kinds of what stands under the title.
const NAMES: Readonly<Record<string, string>> = {
  '1 object': 'obj', '1 chart': 'chart', '1 table': 'tbl', '1 diagram': 'dgm', '8 body body': 'twoColTx', '8 object object': 'twoObj', '8 body object': 'txAndObj',
  '8 object body': 'objAndTx', '8 body chart': 'txAndChart', '8 chart body': 'chartAndTx', '8 body clipArt': 'txAndClipArt', '8 clipArt body': 'clipArtAndTx',
  '8 body media': 'txAndMedia', '8 media body': 'mediaAndTx', '9 body object': 'txOverObj', '9 object body': 'objOverTx', '10 body object object': 'txAndTwoObj',
  '10 object object object': 'objAndTwoObj', '11 object object body': 'twoObjAndTx', '11 object object object': 'twoObjAndObj', '13 object object body': 'twoObjOverTx',
  '18 title body': 'vertTitleAndTx',
};
export const layoutType = (geometry: number, kinds: readonly Placeholder['type'][]): string => NAMES[[geometry, ...kinds.slice(1)].join(' ')] ?? arrangementOf(geometry).type;
export const geometryOf = (type: string | undefined): number | undefined => {
  const named = Object.keys(NAMES).find((key) => NAMES[key] === type);
  if (named) return Number.parseInt(named, 10);
  const found = Object.keys(ARRANGEMENTS).find((key) => ARRANGEMENTS[Number(key)]!.type === type);
  return found === undefined ? undefined : Number(found);
};
