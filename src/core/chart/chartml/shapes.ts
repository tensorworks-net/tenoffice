// Shapes drawn on a chart (cdr:relSizeAnchor, cdr:absSizeAnchor), in a part of their own.
import { forPart, type ReadContext, type WriteContext } from '../../drawing/ooxml/context.ts';
import { readDrawings, writeDrawing } from '../../drawing/ooxml/drawing.ts';
import { ShapeIds, ShapeNumbers } from '../../drawing/ooxml/ids.ts';
import type { Drawing } from '../../drawing/model.ts';
import { length } from '../../drawing/ooxml/values.ts';
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../package/xml.ts';
import { fromEmu } from '../../units.ts';
import type { ChartShape } from '../model.ts';

type Place = readonly [number, number];

export function readShapes(part: string, from: ReadContext): ChartShape[] {
  const root = from.package.xml(part);
  if (!root) return [];
  const context: ReadContext = { ...forPart(from, part), ids: new ShapeIds(root) };
  return [...elements(root)].flatMap((anchor) => {
    const to = child(anchor, 'cdr:to'), size = child(anchor, 'cdr:ext');
    const at: Omit<ChartShape, 'drawing'> = {
      from: place(child(anchor, 'cdr:from')),
      ...(to && { to: place(to) }),
      ...(size && { size: [length(attribute(size, 'cx')) ?? 0, length(attribute(size, 'cy')) ?? 0] as const }),
    };
    return readDrawings(anchor, context).map((drawing) => ({ ...at, drawing }));
  });
}

const place = (element: XmlElement | undefined): Place => {
  const at = (name: string): number => Number(textContent(child(element, name))) || 0;
  return [at('cdr:x'), at('cdr:y')];
};

export function writeShapes(shapes: readonly ChartShape[], from: WriteContext): XmlElement {
  const context: WriteContext = { ...from, ids: new ShapeNumbers(shapes.flatMap(({ drawing }) => idsOf(drawing))) };
  return xml('c:userShapes', null, shapes.map(({ from: start, to, size, drawing }) => {
    const drawn = writeDrawing(drawing, 'cdr', context);
    if (size) return xml('cdr:absSizeAnchor', null, corner('cdr:from', start), xml('cdr:ext', { cx: fromEmu(size[0]), cy: fromEmu(size[1]) }), drawn);
    const [x1, x2] = fit(start[0], to?.[0] ?? start[0]), [y1, y2] = fit(start[1], to?.[1] ?? start[1]);
    return xml('cdr:relSizeAnchor', null, corner('cdr:from', [x1, y1]), corner('cdr:to', [x2, y2]), drawn);
  }));
}

// Like Excel, move a protruding shape inside the chart before shortening it.
function fit(a: number, b: number): Place {
  const shift = Math.max(-Math.min(a, b), Math.min(0, 1 - Math.max(a, b)));
  return [a + shift, b + shift];
}
const coordinate = (value: number) => String(Math.max(0, Math.min(1, value)));
const corner = (name: string, [x, y]: Place): XmlElement => xml(name, null, xml('cdr:x', null, coordinate(x)), xml('cdr:y', null, coordinate(y)));

const idsOf = (drawing: Drawing): string[] => [drawing.id, ...(drawing.type === 'group' ? drawing.children.flatMap(idsOf) : [])];
