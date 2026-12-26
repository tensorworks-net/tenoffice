// What a diagram (SmartArt) is laid out from: the parts that the document keeps of it as media, with what it says now.
import type { Media } from '../../document/document.ts';
import type { DiagramFrame } from '../model.ts';
import { dataOf, openDiagram } from '../ooxml/diagram-data.ts';
import type { DiagramSource } from './layout.ts';

// Undefined if a part is missing or damaged.
export function diagramSource(diagram: Pick<DiagramFrame, 'parts' | 'content'>, media: Readonly<Record<string, Media>>): DiagramSource | undefined {
  const open = openDiagram(diagram, media), { layout, style, colors } = open.parts, data = dataOf(diagram, open);
  return data && layout ? { data, layout, ...(style && { style }), ...(colors && { colors }), context: open.read } : undefined;
}
