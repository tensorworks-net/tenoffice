// The shapes of a diagram (SmartArt) whose file has no drawing of it, or that was edited, from the parts that the document
// keeps as media.
import type { Media } from '../../document/document.ts';
import type { DiagramFrame, Shape } from '../model.ts';
import { dataOf, openDiagram } from '../ooxml/diagram-data.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { layOutDiagram, type DiagramSource } from './layout.ts';

// In the diagram's own coordinates. None if a part is missing or damaged.
export function diagramShapes(diagram: DiagramFrame, media: Readonly<Record<string, Media>>, environment: DrawingEnvironment): readonly Shape[] {
  const source = diagramSource(diagram, media), { id, frame } = diagram;
  return source && frame ? layOutDiagram(source, frame.width, frame.height, environment, `${id}/`) : [];
}

export function diagramSource(diagram: Pick<DiagramFrame, 'parts' | 'content'>, media: Readonly<Record<string, Media>>): DiagramSource | undefined {
  const open = openDiagram(diagram, media), { layout, style, colors } = open.parts, data = dataOf(diagram, open);
  return data && layout ? { data, layout, ...(style && { style }), ...(colors && { colors }), context: open.read } : undefined;
}
