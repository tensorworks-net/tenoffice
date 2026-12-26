// What somebody has remarked on a page, as notes that readers open (ISO 32000-1, 12.5.6).
import type { Rgba } from '../../color.ts';
import { rectPath, solid, type Page, type PathData, type Rect, type Scene } from '../scene.ts';
import { NOWHERE, union } from '../bounds.ts';
import { rectangle } from './paint.ts';
import { name, type PdfDictionary, raw, type Ref } from './file.ts';
import { pdfDate } from './metadata.ts';

// A page with more to it than what is printed.
export interface PdfPage extends Page {
  readonly notes?: readonly Note[];
}

export interface Note {
  readonly text: string;
  readonly author?: string;
  readonly date?: string;                  // ISO 8601
  readonly x: number;                      // where its sign is: its top left on the page
  readonly y: number;
  readonly on?: readonly Rect[];           // or the words that it is about, which are marked instead
  readonly color?: Rgba;
}

const YELLOW: Rgba = [255, 220, 100, 1], EDGE: Rgba = [90, 80, 40, 1];
const SIZE = 16, PRINTED = 4, UPRIGHT = 8 | 16; // stays as it is however the page is enlarged or turned

// A sheet with some lines on it.
const SHEET: PathData = [['M', 1, 1], ['L', 15, 1], ['L', 15, 11], ['L', 8, 11], ['L', 4.5, 15], ['L', 4.5, 11], ['L', 1, 11], ['Z']];
const signOf = (color: Rgba): Scene => [
  { type: 'path', path: SHEET, fill: solid(color), stroke: { paint: solid(EDGE), width: 0.75, join: 'round' } },
  ...[4, 6, 8].map((y): Scene[number] => ({ type: 'path', path: [['M', 3.5, y], ['L', 12.5, y]], stroke: { paint: solid(EDGE), width: 0.6 } })),
];

export interface NoteLook {
  readonly bounds: Rect;                   // on the page, from the top
  readonly scene: Scene;
}

export function lookOf({ x, y, on, color = YELLOW }: Note): NoteLook {
  if (!on?.length) return { bounds: { x, y, width: SIZE, height: SIZE }, scene: [{ type: 'group', transform: [1, 0, 0, 1, x, y], items: signOf(color) }] };
  const items: Scene = on.map((rect) => ({ type: 'path', path: rectPath(rect), fill: solid(color) }));
  return { bounds: on.reduce(union, NOWHERE), scene: [{ type: 'group', items, blend: 'multiply' }] };
}

// `height` is the page's. Notes are for the screen, but an archive has nothing that is not printed.
export function noteAnnotation({ text, author, date, on, color = YELLOW }: Note, { bounds }: NoteLook, look: Ref, height: number, isArchive: boolean, number: number | undefined): PdfDictionary {
  const up = ({ x, y, width, height: high }: Rect): Rect => ({ x, y: height - y - high, width, height: high }), [red, green, blue] = color, when = pdfDate(date);
  return {
    Type: name('Annot'), Subtype: name(on?.length ? 'Highlight' : 'Text'), Rect: rectangle(up(bounds)), Contents: text, T: author || undefined, M: when, CreationDate: when,
    C: [red / 255, green / 255, blue / 255], F: (isArchive ? PRINTED : 0) | (on?.length ? 0 : UPRIGHT), StructParent: number, AP: { N: look },
    ...(on?.length ? { QuadPoints: on.map(up).flatMap(({ x, y, width, height }) => [x, y + height, x + width, y + height, x, y, x + width, y]) } : { Name: name('Comment'), Open: raw('false') }),
  };
}
