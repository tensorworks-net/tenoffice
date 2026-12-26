// Which points of a diagram each of its shapes shows, so that who clicks on a shape can write in it: the text that is edited
// is the point's, and the shape only shows it, often with those of the points below.
import type { Media } from '../../document/document.ts';
import { textLength } from '../../text/text.ts';
import type { DiagramFrame } from '../model.ts';
import { boxesOf, type Box } from './boxes.ts';
import { within } from './constraints.ts';
import { readData } from './data.ts';
import { captionsOf, idOf } from './shapes.ts';
import { diagramSource } from './source.ts';

export type Shown = ReadonlyMap<string, readonly number[]>; // by the id of the shape: the points in its text, by their places in the outline

const known = new WeakMap<DiagramFrame, Shown>();

export function shownIn(diagram: DiagramFrame, media: Readonly<Record<string, Media>>): Shown {
  let shown = known.get(diagram);
  if (!shown) known.set(diagram, shown = find(diagram, media));
  return shown;
}

function find(diagram: DiagramFrame, media: Readonly<Record<string, Media>>): Shown {
  const source = diagramSource(diagram, media), data = source && readData(source.data), root = data && boxesOf(source.layout, data), shown = new Map<string, readonly number[]>();
  if (!root) return shown;
  const places = new Map(diagram.content?.points.map(({ id }, i) => [id, i])), boxes: readonly Box[] = [root, ...within(root)];
  const isText = ({ shape, algorithm, texts }: Box): boolean => shape !== undefined && algorithm === 'tx' && texts.length > 0;
  const captions = captionsOf(boxes, isText);
  for (const box of boxes) {
    const speaker = captions.get(box) ?? box, points = isText(speaker) ? speaker.texts.flatMap(({ id }) => places.get(id) ?? []) : [];
    if (points.length) shown.set(idOf(box, `${diagram.id}/`), points);
  }
  return shown;
}

export interface PointPlace {
  readonly point: number;                  // its text is at ['content', 'points', point, 'text'] of the diagram
  readonly offset: number;
}
export interface ShapePlace {
  readonly shape: string;                  // its id
  readonly offset: number;
}

// What is at an offset of a shape's text. The texts of its points follow each other there, as whole paragraphs.
export function pointAt({ content }: DiagramFrame, shown: Shown, { shape, offset }: ShapePlace): PointPlace | undefined {
  const points = shown.get(shape) ?? [];
  let from = 0;
  for (const point of points) {
    const length = textLength(content!.points[point]!.text);
    if (offset < from + length || point === points.at(-1)) return { point, offset: Math.max(0, Math.min(length - 1, offset - from)) };
    from += length;
  }
  return undefined;
}

// Where a place in a point's text is seen. A point may be shown by several shapes, or by none.
export function placesOf({ content }: DiagramFrame, shown: Shown, { point, offset }: PointPlace): ShapePlace[] {
  return [...shown].flatMap(([shape, points]) => {
    const at = points.indexOf(point);
    return at < 0 ? [] : [{ shape, offset: points.slice(0, at).reduce((sum, one) => sum + textLength(content!.points[one]!.text), offset) }];
  });
}
