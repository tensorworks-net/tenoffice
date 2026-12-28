// New drawings. Shapes have names here, so that lines can say which of them they lead from and to; everything is in points
// from the top left of the page, as in all of this library.
import { applyAll } from '../core/document/op.ts';
import type { Presets } from '../core/drawing/geometry/presets.ts';
import type { DocumentProperties } from '../core/document/document.ts';
import { blankDrawing, newPage } from './blank.ts';
import { settled } from './edit/settle.ts';
import { insertShapes, type EndPlace, type NewLine, type NewShape } from './edit/shapes.ts';
import type { VisioDocument } from './model.ts';
import type { Measure } from './resolve/sheets.ts';

export type { NewLine, NewShape };
export interface NewConnector extends Omit<NewLine, 'from' | 'to'> {
  readonly from: string | readonly [x: number, y: number]; // the `name` of a shape on the page, or a place
  readonly to: string | readonly [x: number, y: number];
}
export interface NewDrawingPage {
  readonly name?: string;
  readonly width?: number;                 // default: Letter, lying
  readonly height?: number;
  readonly shapes?: readonly NewShape[];   // from the back to the front
  readonly lines?: readonly NewConnector[];
}
export interface NewDrawing {
  readonly pages?: readonly NewDrawingPage[]; // default: an empty one
  readonly properties?: DocumentProperties;
  readonly presets?: Presets;              // `await loadPresets()` of core/drawing/geometry/presets.ts, for outlines beyond the plainest
  readonly measure?: Measure;              // `measuring(environment)` of visio/layout, for the labels of lines to be as large as their text
}

export function createDrawing({ pages = [{}], properties = {}, presets, measure }: NewDrawing = {}): VisioDocument {
  let drawing: VisioDocument = { ...blankDrawing(), properties, pages: pages.map(({ name, width, height }, i) => newPage(String(i), name ?? `Page-${i + 1}`, width, height)) };
  for (const [i, { shapes = [], lines = [] }] of pages.entries()) {
    const page = ['pages', i], made = insertShapes(drawing, page, shapes, { ...(presets && { presets }) }), ids = new Map(shapes.map(({ name }, at) => [name, made.ids[at]!]));
    drawing = applyAll(drawing, settled(drawing, made, measure).ops);
    const end = (one: NewConnector['from']): EndPlace => {
      if (typeof one !== 'string') return one;
      const shape = ids.get(one);
      if (shape === undefined) throw new RangeError(`There is no shape called ${one} on the page`);
      return { shape };
    };
    drawing = applyAll(drawing, settled(drawing, insertShapes(drawing, page, lines.map(({ from, to, ...more }) => ({ route: 'corners' as const, ...more, from: end(from), to: end(to) }))), measure).ops);
  }
  return drawing;
}
