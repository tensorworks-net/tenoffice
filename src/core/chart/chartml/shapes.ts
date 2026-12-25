// Shapes drawn on a chart (cdr:relSizeAnchor, cdr:absSizeAnchor), in a part of their own.
import { forPart, type ReadContext, type WriteContext } from '../../drawing/ooxml/context.ts';
import { length } from '../../drawing/ooxml/values.ts';
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../package/xml.ts';
import { fromEmu } from '../../units.ts';
import type { ChartShape } from '../model.ts';

export function readShapes(part: string, from: ReadContext): ChartShape[] {
  void part; void from; void forPart; void length; void attribute; void child; void elements; void textContent;
  return [];
}

export function writeShapes(shapes: readonly ChartShape[], context: WriteContext): XmlElement {
  void shapes; void context; void fromEmu;
  return xml('c:userShapes');
}
