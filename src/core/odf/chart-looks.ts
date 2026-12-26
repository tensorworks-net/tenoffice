// Small changes to the looks and the texts of charts, where the model and OpenDocument have them in different places.
import type { ChartLook } from '../chart/model.ts';
import { isElement, textContent, xml, type XmlElement, type XmlNode } from '../package/xml.ts';
import { equal } from '../equal.ts';
import { isParagraph, type Inline, type RichText } from '../text/text.ts';
import type { Color } from '../color.ts';
import type { CharacterProps } from '../text/properties.ts';
import { color, defined, length, opacityOf, percent, toLength, toPercent, withOpacity, type Attributes } from './values.ts';

// Without letting anything through
export const opaque = (fill: ChartLook['fill']): ChartLook['fill'] => {
  if (fill?.type !== 'solid' || !fill.color.changes) return fill;
  const { changes, ...color } = fill.color, left = changes.filter(([change]) => !change.startsWith('alpha'));
  return { type: 'solid', color: left.length ? { ...color, changes: left } : color };
};

// What the runs of a text have where they say nothing
export const withFont = ({ blocks }: RichText, font: CharacterProps | undefined): RichText => ({
  blocks: blocks.map((block) => (isParagraph(block) ? { ...block, content: block.content.map((inline) => ('props' in inline ? { ...inline, props: { ...font, ...inline.props } } : inline)) } : block)),
});

// The same lines, with this much room above the first.
export const apart = ({ blocks: [first, ...rest] }: RichText, spaceBefore: number): RichText => ({ blocks: first && isParagraph(first) ? [{ ...first, props: { ...first.props, spaceBefore } }, ...rest] : first ? [first, ...rest] : [] });

// The text of something with a font of its own, without what its letters say of that once more.
export const withoutFont = ({ blocks }: RichText, font: CharacterProps | undefined): RichText => ({
  blocks: blocks.map((block) => {
    if (!isParagraph(block)) return block;
    const content: Inline[] = [];
    for (const inline of block.content) {
      const props = Object.fromEntries(Object.entries(inline.props).filter(([key, value]) => !equal(value, font?.[key as keyof CharacterProps]))), last = content.at(-1);
      if (last?.text !== undefined && inline.text !== undefined && equal(last.props, props)) content[content.length - 1] = { text: last.text + inline.text, props };
      else content.push({ ...inline, props });
    }
    return { ...block, content };
  }),
});

// What a label says instead of its amount. LibreOffice has each part in a span, and new lines as such in one of their own.
export function labelText(label: XmlElement | undefined): XmlElement | undefined {
  if (!label || !textContent(label).trim()) return undefined;
  const line = (node: XmlNode): XmlNode => (isElement(node) && textContent(node) === '\n' ? xml('text:line-break') : node);
  return { ...label, children: label.children.map((node) => (isElement(node) ? { ...node, children: node.children.map(line) } : node)) };
}

// The box around the labels of a series is in the properties of the series, whose own look is that of its bars.
export function labelBox(properties: Attributes): ChartLook {
  const get = (name: string): string | undefined => properties[`loext:label-${name}`];
  const solid = (name: string, opacity: string): ChartLook['fill'] => { const rgb = color(get(name)); return rgb && { type: 'solid', color: withOpacity(rgb, percent(get(opacity))) }; };
  const fill = get('fill') === 'solid' ? solid('fill-color', 'opacity') : undefined, line = get('stroke') === 'solid' ? solid('stroke-color', 'stroke-opacity') : undefined;
  return defined<ChartLook>({ fill, line: line && { fill: line, width: length(get('stroke-width')) ?? 0 } });
}

export function writeLabelBox({ fill, line }: ChartLook, rgb: (color: Color) => string): Record<string, string | undefined> {
  const [box, edge] = [fill, line?.fill].map((one) => (one?.type === 'solid' ? one.color : undefined)), share = (one: typeof box): string | undefined => (one && opacityOf(one) < 1 ? toPercent(opacityOf(one)) : undefined);
  return {
    'loext:label-stroke': edge && 'solid', 'loext:label-stroke-color': edge && `#${rgb(edge)}`, 'loext:label-stroke-width': edge && toLength(line?.width ?? 0.75), 'loext:label-stroke-opacity': share(edge),
    'loext:label-fill': box && 'solid', 'loext:label-fill-color': box && `#${rgb(box)}`, 'loext:label-opacity': share(box),
  };
}
