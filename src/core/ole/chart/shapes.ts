// What is drawn on a chart, with places in parts of its width and height.
import type { ChartShape } from '../../chart/model.ts';
import { CLIENT_ANCHOR, readDrawings, type ArtHost, type ArtShape, type Box } from '../art/index.ts';
import { withText, type ArtRecords } from '../biff/art.ts';
import { Reader } from '../biff/bytes.ts';
import { PARTS } from './looks.ts';

export interface ChartAnchor extends Pick<ChartShape, 'from' | 'to'> { readonly box: Box }

export function readChartAnchor({ host }: ArtShape, width: number, height: number): ChartAnchor | undefined {
  const record = host.find(({ type }) => type === CLIENT_ANCHOR);
  if (!record || record.data.length < 18) return undefined;
  const reader = new Reader(record.data, 2), next = (): number => reader.i32() / PARTS, [left, top, right, bottom] = [next(), next(), next(), next()];
  return { from: [left, top], to: [right, bottom], box: { x: left * width, y: top * height, width: (right - left) * width, height: (bottom - top) * height } };
}

// On a chart of this size.
export function readChartShapes(records: ArtRecords, width: number, height: number, host: Pick<ArtHost, 'pictures' | 'scheme'>): ChartShape[] {
  if (records.length < 8) return [];
  const art = records.shapes(), anchors = new Map(art.shapes.map((shape) => [shape, readChartAnchor(shape, width, height)])), shapes = new Map<string, ArtShape>();
  const drawings = readDrawings(art, {
    ...host, box: (shape) => anchors.get(shape)?.box,
    finish: (drawing, shape, known) => {
      const text = records.textOf(shape);
      shapes.set(drawing.id, shape);
      return text?.text && drawing.type === 'shape' ? withText(drawing, text, known) : drawing;
    },
  });
  return drawings.flatMap((drawing) => {
    const shape = shapes.get(drawing.id), anchor = shape && anchors.get(shape);
    return anchor ? [{ from: anchor.from, to: anchor.to, drawing }] : [];
  });
}
