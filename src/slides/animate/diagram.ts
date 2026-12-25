// Which point of a diagram each of its shapes stands for: animations go by points. The diagram's data has them twice, as
// what somebody wrote and as what the layout made of it, and the shapes name the latter.
import type { DiagramFrame, Drawing } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { child, elements, parseXml, type XmlElement } from '../../core/package/xml.ts';
import type { Presentation } from '../model.ts';

const known = new WeakMap<DiagramFrame, readonly (string | undefined)[]>();

// By the shapes' order. Their ids end with that of a point: of what the layout made, where the file has that, or of what
// somebody wrote.
export function diagramPoints(diagram: DiagramFrame, shapes: readonly Drawing[], { media }: Presentation): readonly (string | undefined)[] {
  let points = known.get(diagram);
  if (!points) {
    try {
      const read = (id: string | undefined): XmlElement | undefined => { const data = id === undefined ? undefined : entryOf(media, id)?.data; return data && parseXml(data); };
      const written = new Map([...elements(child(read(diagram.parts.data), 'dgm:ptLst'), 'dgm:pt')].map((point) => [point.attributes['modelId'], child(point, 'dgm:prSet')?.attributes['presAssocID']]));
      points = shapes.map(({ id }) => id.slice(id.lastIndexOf('/') + 1)).map((id) => written.get(id) ?? id);
    } catch {
      points = [];                         // damaged: then nothing is known of its points, and the diagram stands still
    }
    known.set(diagram, points);
  }
  return points;
}
