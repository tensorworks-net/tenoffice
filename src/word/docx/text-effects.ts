// What Word 2010 added to run properties ([MS-DOCX] 2.6): OpenType features, and text that is filled, outlined and lit
// like a shape. The latter is DrawingML in a namespace of its own, so it is read and written as DrawingML.
import type { CharacterProps } from '../../core/text/properties.ts';
import { equal } from '../../core/equal.ts';
import type { Effects, Line } from '../../core/drawing/model.ts';
import { readEffects, writeEffects } from '../../core/drawing/ooxml/effects.ts';
import { readFill, writeFill } from '../../core/drawing/ooxml/fill.ts';
import { readLine, writeLine } from '../../core/drawing/ooxml/line.ts';
import { child, elements, isElement, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { isOn, property, type Codec, type Codecs } from './codec.ts';

const text = (key: 'ligatures' | 'numberForm' | 'numberSpacing'): Codec<CharacterProps> =>
  property<CharacterProps, typeof key>(key, (element) => element.attributes['w14:val'], (value, name) => xml(name, { 'w14:val': value }));

// ---- between w14 and DrawingML ----

// Everything is spelled the same but for the prefixes, and that w14:alpha says how transparent a color is, not how opaque.
function translate(element: XmlElement, from: string, to: string, attributeFrom: string, attributeTo: string): XmlElement {
  const rename = (name: string): string => (name.startsWith(from) ? to + name.slice(from.length) : name);
  const alpha = element.name === `${from}alpha`;
  const attributes = Object.fromEntries(Object.entries(element.attributes).map(([name, value]) => [
    name.startsWith(attributeFrom) && (attributeFrom || !name.includes(':')) ? attributeTo + name.slice(attributeFrom.length) : name,
    alpha ? String(100_000 - Number(value)) : value,
  ]));
  return {
    name: rename(element.name), attributes,
    children: element.children.map((node): XmlNode => (isElement(node) ? translate(node, from, to, attributeFrom, attributeTo) : node)),
  };
}
const toDrawing = (element: XmlElement, name = `a:${element.name.slice(4)}`): XmlElement => ({ ...translate(element, 'w14:', 'a:', 'w14:', ''), name });
const fromDrawing = (element: XmlElement, name = `w14:${element.name.slice(2)}`): XmlElement => ({ ...translate(element, 'a:', 'w14:', '', 'w14:'), name });

// Glow, shadow and reflection are one property, for a drawing's effects are.
const effect = (key: 'glow' | 'outerShadow' | 'reflection', drawing: string): Codec<CharacterProps> => ({
  read(element, props, context) {
    const effects = readEffects(xml('a:rPr', null, xml('a:effectLst', null, toDrawing(element, drawing))), context);
    if (effects) props.effects = { ...props.effects, ...effects };
  },
  write({ effects }, name, context) {
    if (!effects?.[key]) return undefined;
    const written = child(writeEffects({ [key]: effects[key] } as Effects, context), drawing);
    return written && fromDrawing(written, name);
  },
});

// What the old w:outline means when it is off. Others are outlines of the new kind.
export const NO_OUTLINE: Line = { fill: { type: 'none' } };

export const TEXT_EFFECTS: Codecs<CharacterProps> = {
  'w14:glow': effect('glow', 'a:glow'),
  'w14:shadow': effect('outerShadow', 'a:outerShdw'),
  'w14:reflection': effect('reflection', 'a:reflection'),
  'w14:textOutline': property('outline', (element, context) => readLine(toDrawing(element, 'a:ln'), context),
    (outline, name, context) => (outline === true || equal(outline, NO_OUTLINE) ? undefined : fromDrawing(writeLine(outline, 'a:ln', context), name))),
  'w14:textFill': property('fill', (element, context) => readFill(toDrawing(element), context), (fill, name, context) => xml(name, null, fromDrawing(writeFill(fill, context)))),
  'w14:scene3d': null,
  'w14:props3d': null,
  'w14:ligatures': text('ligatures'),
  'w14:numForm': text('numberForm'),
  'w14:numSpacing': text('numberSpacing'),
  'w14:stylisticSets': property('stylisticSets',
    (element) => [...elements(element, 'w14:styleSet')].filter((set) => isOn(set.attributes['w14:val'])).map((set) => Number(set.attributes['w14:id'])),
    (sets, name) => xml(name, null, sets.map((id) => xml('w14:styleSet', { 'w14:id': id })))),
  'w14:cntxtAlts': property('contextualAlternates', (element) => isOn(element.attributes['w14:val']), (on, name) => xml(name, on ? null : { 'w14:val': 0 })),
};
