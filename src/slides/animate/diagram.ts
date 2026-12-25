// Which point of a diagram each of its shapes stands for: animations go by points. The diagram's data has them twice, as
// what somebody wrote and as what the layout made of it, and the shapes name the latter.
import type { DiagramFrame, Drawing, Frame } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { isNowhere, NOWHERE, union } from '../../core/paint/bounds.ts';
import { child, elements, parseXml, type XmlElement } from '../../core/package/xml.ts';
import type { Presentation } from '../model.ts';
import { Memory } from '../resolve/remember.ts';

const known = new Memory<readonly (string | undefined)[]>();

// By the shapes' order. Their ids end with that of a point: of what the layout made, where the file has that, or of what
// somebody wrote. Damaged data tells nothing of them, and the diagram stands still.
export const diagramPoints = (diagram: DiagramFrame, shapes: readonly Drawing[], { media }: Presentation): readonly (string | undefined)[] => known.get([diagram, shapes], () => {
  const data = entryOf(media, diagram.parts.data ?? '')?.data;
  let points: readonly XmlElement[];
  try { points = data ? [...elements(child(parseXml(data), 'dgm:ptLst'), 'dgm:pt')] : []; } catch { return []; }
  const written = new Map(points.map((point) => [point.attributes['modelId'], child(point, 'dgm:prSet')?.attributes['presAssocID']]));
  return shapes.map(({ id }) => id.slice(id.lastIndexOf('/') + 1)).map((id) => written.get(id) ?? id);
});

// Where the shapes of a point are, in the diagram. Several of them come as one.
export function pointBox(shapes: readonly Drawing[], points: readonly (string | undefined)[], point: string): Frame | undefined {
  const own = shapes.flatMap(({ frame }, index) => (frame && points[index] === point ? [frame] : [])), all = own.reduce(union, NOWHERE);
  return own.length === 1 ? own[0] : isNowhere(all) ? undefined : all;
}
