// The style and the colors of a chart (cs:chartStyle and cs:colorStyle), parts that Office 2013 and later put beside it.
// Charts in ChartML repeat what these say in their own formatting; for the newer kinds they are the only place.
import type { Color, ColorChange } from '../../color.ts';
import type { ShapeStyle } from '../../drawing/model.ts';
import { readColor } from '../../drawing/ooxml/color.ts';
import type { ReadContext } from '../../drawing/ooxml/context.ts';
import { readStyle } from '../../drawing/ooxml/look.ts';
import { readBody, readCharacterProps } from '../../drawing/ooxml/text.ts';
import { localName } from '../../drawing/ooxml/values.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../package/xml.ts';
import { isEmpty } from '../../text/text.ts';
import type { ChartLook, StyleSheet, TextLook } from '../model.ts';
import { look } from './looks.ts';

type Entry = StyleSheet['looks'][string];

const METHODS = ['withinLinear', 'acrossLinear', 'withinLinearReversed', 'acrossLinearReversed'] as const;
const colorIn = (element: XmlElement): Color | undefined => readColor(xml('cs:color', null, element));

export function readStyleSheet(style: XmlElement | undefined, colors: XmlElement | undefined, context: ReadContext): StyleSheet | undefined {
  if (!style && !colors) return undefined;
  const method = METHODS.find((known) => known === attribute(colors, 'meth')), looks = [...elements(style)].map((entry) => [localName(entry), readEntry(entry, context)] as const);
  return {
    looks: Object.fromEntries(looks.filter(([, entry]) => !isEmpty(entry))),
    colors: [...elements(colors)].flatMap((color) => (color.name === 'cs:variation' ? [] : colorIn(color) ?? [])),
    variations: [...elements(colors, 'cs:variation')].map((variation): readonly ColorChange[] => colorIn({ ...variation, name: 'a:schemeClr', attributes: { val: 'phClr' } })?.changes ?? []),
    ...(method && { method }),
  };
}

function readEntry(entry: XmlElement, context: ReadContext): Entry {
  // References into the theme are written as elsewhere, but for the color of the series, cs:styleClr.
  const references = [...elements(entry)].map((reference) => ({
    ...reference, name: reference.name.replace('cs:', 'a:'), children: [...elements(reference)].map((color) => (color.name === 'cs:styleClr' ? xml('a:schemeClr', { val: 'phClr' }) : color)),
  }));
  const { font: named, ...rest } = readStyle({ ...entry, children: references }) ?? {}, props = child(entry, 'cs:defRPr'), text = child(entry, 'cs:bodyPr');
  const style: ShapeStyle = Object.fromEntries(Object.entries(rest).filter(([, { index }]) => index > 0)), own: ChartLook = {};
  look('cs:spPr').read(entry, own, context);
  const { extra: _, ...looks } = own, font: TextLook['font'] = { ...(named?.color && { color: named.color }), ...(props && readCharacterProps(props, context)) }, body = text && readBody(text, context);
  return { ...looks, ...(!isEmpty(style) && { style }), ...(!isEmpty(font) && { font }), ...(body && !isEmpty(body) && { body }) };
}
