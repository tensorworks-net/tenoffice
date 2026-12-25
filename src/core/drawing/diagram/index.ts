// The shapes of a diagram (SmartArt) whose file has no drawing of it, from the parts that the document keeps as media.
import type { Media } from '../../document/document.ts';
import { Package } from '../../package/opc.ts';
import { parseXml, type XmlElement } from '../../package/xml.ts';
import type { DiagramFrame, Shape } from '../model.ts';
import { MediaReader } from '../ooxml/context.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { layOutDiagram, type DiagramSource } from './layout.ts';

// What the parts refer to are media already, by their ids.
class KnownMedia extends MediaReader {
  override add(id: string): string { return id; }
}

const SOURCE = 'data';

// In the diagram's own coordinates. None if a part is missing or damaged.
export function diagramShapes(diagram: DiagramFrame, media: Readonly<Record<string, Media>>, environment: DrawingEnvironment): readonly Shape[] {
  const source = diagramSource(diagram, media), { id, frame } = diagram;
  return source && frame ? layOutDiagram(source, frame.width, frame.height, environment, `${id}/`) : [];
}

export function diagramSource({ parts }: DiagramFrame, media: Readonly<Record<string, Media>>): DiagramSource | undefined {
  const read = (part: string | undefined): XmlElement | undefined => {
    const data = part === undefined ? undefined : media[part]?.data;
    try { return data && parseXml(data); } catch { return undefined; }
  };
  const data = read(parts.data), layout = read(parts.layout), style = read(parts.style), colors = read(parts.colors);
  if (!data || !layout) return undefined;
  const references = new Package();
  for (const { type, target, ...options } of media[parts.data!]?.relationships ?? []) references.relate(SOURCE, type, target, options);
  return { data, layout, ...(style && { style }), ...(colors && { colors }), context: { package: references, source: SOURCE, media: new KnownMedia(references) } };
}
