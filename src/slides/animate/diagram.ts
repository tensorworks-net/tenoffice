// Which point of a diagram each of its shapes stands for: animations go by points. The diagram's data has them twice, as
// what somebody wrote and as what the layout made of it, and the shapes name the latter.
import type { DiagramFrame, Drawing } from '../../core/drawing/model.ts';
import { child, elements, parseXml, type XmlElement } from '../../core/package/xml.ts';
import type { Presentation } from '../model.ts';

const known = new WeakMap<DiagramFrame, readonly (string | undefined)[]>();

// By the shapes' order. Undefined for one that belongs to no point. Those that this library laid out itself have the
// point's id behind the diagram's.
export function diagramPoints(diagram: DiagramFrame, shapes: readonly Drawing[], { media }: Presentation): readonly (string | undefined)[] {
  let points = known.get(diagram);
  if (!points) {
    try {
      const read = (id: string | undefined): XmlElement | undefined => { const data = id === undefined ? undefined : media[id]?.data; return data && parseXml(data); };
      const written = new Map([...elements(child(read(diagram.parts.data), 'dgm:ptLst'), 'dgm:pt')].map((point) => [point.attributes['modelId'], child(point, 'dgm:prSet')?.attributes['presAssocID']]));
      const own = diagram.parts.drawing === undefined ? shapes.map(({ id }) => id.slice(diagram.id.length + 1)) : [...elements(child(read(diagram.parts.drawing), 'dsp:spTree'), 'dsp:sp')].map(({ attributes: { modelId } }) => modelId);
      points = own.map((id) => (id === undefined ? undefined : written.get(id) ?? id));
    } catch {
      points = [];                         // damaged: then nothing is known of its points, and the diagram stands still
    }
    known.set(diagram, points);
  }
  return points;
}
