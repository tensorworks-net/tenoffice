// What animations call the shapes of a diagram. The layout makes a box of each point, or several, and Office's files name
// the box: that is the end of its shape's id. The point itself, as somebody wrote it, stands for all of its boxes.
import type { DiagramFrame, Drawing, Frame } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { isNowhere, NOWHERE, union } from '../../core/paint/bounds.ts';
import { child, elements, parseXml, type XmlElement } from '../../core/package/xml.ts';
import type { Presentation } from '../model.ts';
import { Memory, remember } from '../resolve/remember.ts';

export interface ShapeNames { readonly box: string; readonly point: string }
const known = new Memory<readonly ShapeNames[]>();

// By the shapes' order. A box that is not in the file has the name '<what the layout calls it>/<its point>'.
export const shapeNames = (diagram: DiagramFrame, shapes: readonly Drawing[], presentation: Presentation): readonly ShapeNames[] => known.get([diagram, shapes],
  () => shapes.map(({ id }) => { const box = id.slice(id.indexOf('/') + 1); return { box, point: pointOfBox(diagram, presentation, box) }; }));

// Which point a box stands for.
export function pointOfBox({ parts }: DiagramFrame, { media }: Presentation, box: string): string {
  const data = entryOf(media, parts.data ?? '')?.data;
  return (data && writtenIn(data).get(box)) ?? box.slice(box.lastIndexOf('/') + 1);
}
const writtenIn = remember((data: Uint8Array): ReadonlyMap<string | undefined, string | undefined> => {
  let points: readonly XmlElement[] = [];
  try { points = [...elements(child(parseXml(data), 'dgm:ptLst'), 'dgm:pt')]; } catch { /* damaged: then boxes are known by their own names alone */ }
  return new Map(points.map((point) => [point.attributes['modelId'], child(point, 'dgm:prSet')?.attributes['presAssocID']]));
});

// Where the shapes are, in the diagram, that an animation is for. Several of them come as one.
export function partBox(shapes: readonly Drawing[], names: readonly ShapeNames[], part: string): Frame | undefined {
  const own = shapes.flatMap(({ frame }, index) => (frame && (names[index]!.box === part || names[index]!.point === part) ? [frame] : [])), all = own.reduce(union, NOWHERE);
  return own.length === 1 ? own[0] : isNowhere(all) ? undefined : all;
}
