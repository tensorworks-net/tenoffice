// The looks of a diagram's boxes. Each has a label, for which one part of the diagram has the colors, box after box, and
// another the effects, as references into the theme.
import { mixLight, resolveColor, toHex, type Color, type ColorContext } from '../../color.ts';
import { child, elements, type XmlElement } from '../../package/xml.ts';
import type { ShapeLook, ShapeStyle } from '../model.ts';
import { readColors } from '../ooxml/color.ts';
import { readStyle } from '../ooxml/look.ts';
import { readDepth, readScene, readStage } from '../ooxml/scene.ts';
import { isTurned } from '../paint/depth/stage.ts';

export interface Looks {
  // For the box with this label that is the index-th of `count`.
  of(label: string, index: number, count: number): Pick<ShapeLook, 'style' | 'line' | 'scene3d'>;
  letters(label: string, index: number, count: number): Color | undefined; // of its text, if the colors say so
}

const OTHERWISE = 'node1';                 // the label of what has none, or one that the parts do not know

export function readLooks(colors: XmlElement | undefined, styles: XmlElement | undefined, context: ColorContext | undefined): Looks {
  const byName = (element: XmlElement | undefined): Map<string, XmlElement> =>
    new Map([...elements(element, 'dgm:styleLbl')].map((one) => [one.attributes['name'] ?? '', one]));
  const colorsOf = byName(colors), stylesOf = byName(styles), depthIn = isTurned(readStage(styles)) ? readDepth : readScene; // before one camera none has its own
  return {
    letters: (label, index, count) => colorAt(child(colorsOf.get(label), 'dgm:txFillClrLst'), index, count, context),
    of(label, index, count) {
      const own = colorsOf.get(label) ?? colorsOf.get(OTHERWISE), look = stylesOf.get(label) ?? stylesOf.get(OTHERWISE);
      const pick = (name: string): Color | undefined => colorAt(child(own, name), index, count, context);
      const { line, fill, effect, font } = readStyle(child(look, 'dgm:style')) ?? {}, scene3d = depthIn(look);
      const colored = <T extends object>(reference: T | undefined, color: Color | undefined): T | undefined =>
        (reference && color ? { ...reference, color } : reference);
      const style: ShapeStyle = {
        line: colored(line, pick('dgm:linClrLst')) ?? { index: 0 }, fill: colored(fill, pick('dgm:fillClrLst')) ?? { index: 0 },
        effect: colored(effect, pick('dgm:effectClrLst')) ?? { index: 0 },
        font: colored(font, pick('dgm:txFillClrLst')) ?? { role: 'minor' },
      };
      // A line has just the color of the list, without what the theme's line would make of it, as the drawings show that
      // PowerPoint keeps of its diagrams. Fills change it as the theme says.
      const lineColor = line?.index ? pick('dgm:linClrLst') : undefined;
      return { style, ...(lineColor && { line: { fill: { type: 'solid', color: lineColor } } }), ...(scene3d && { scene3d }) };
    },
  };
}

// The index-th of `count` colors that a list spreads over the boxes.
function colorAt(list: XmlElement | undefined, index: number, count: number, context: ColorContext | undefined): Color | undefined {
  const colors = readColors(list), { length } = colors, method = list?.attributes['meth'] ?? 'span';
  if (length < 2) return colors[0];
  if (method === 'repeat') return colors[index % length];
  // From the first to the last over all boxes; `cycle` goes there and back again.
  const there = method === 'cycle' ? 1 - Math.abs(1 - (2 * index) / Math.max(1, count)) : index / Math.max(1, count - 1);
  const at = Math.min(1, there) * (length - 1), before = Math.min(length - 2, Math.floor(at));
  const from = colors[before]!, to = colors[before + 1]!, part = at - before;
  if (part < 1e-6) return from;
  if (part > 1 - 1e-6) return to;
  const mixed = mixLight(resolveColor(from, context), resolveColor(to, context), part);
  return { rgb: toHex([mixed[0], mixed[1], mixed[2], 1]), ...(mixed[3] < 1 && { changes: [['alpha', mixed[3]]] }) };
}
