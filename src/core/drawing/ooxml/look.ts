// What a shape looks like: the *:spPr of any vocabulary, and the *:style that names the theme's looks for it.
import type { Backdrop, Frame, ShapeLook, ShapeStyle, StyleReference } from '../model.ts';
import { attribute, child, elements, serialize, xml, type XmlElement, type XmlRaw } from '../../package/xml.ts';
import { readColor, writeColor } from './color.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { readEffects, writeEffects } from './effects.ts';
import { readFill, writeFill } from './fill.ts';
import { readGeometry, writeFrame, writeGeometry } from './geometry.ts';
import { readLine, writeLine } from './line.ts';
import { defined, localName, number } from './values.ts';

export function readLook(element: XmlElement | undefined, context: ReadContext): ShapeLook {
  const line = child(element, 'a:ln');
  return defined<ShapeLook>({
    geometry: readGeometry(element),
    fill: readFill(element, context),
    line: line && readLine(line, context),
    effects: readEffects(element, context),
    scene3d: readScene(element),
    blackWhite: attribute(element, 'bwMode'),
  });
}

export function writeLook(look: ShapeLook, name: string, context: WriteContext, frame?: Frame): XmlElement {
  return xml(name, { bwMode: look.blackWhite },
    frame && writeFrame(frame),
    look.geometry && writeGeometry(look.geometry),
    look.fill && writeFill(look.fill, context),
    look.line && writeLine(look.line, 'a:ln', context),
    look.effects && writeEffects(look.effects, context),
    writeScene(look.scene3d));
}

// What is behind a canvas (wpc:bg and wpc:whole) or a diagram (dgm:bg and dgm:whole).
export function readBackdrop(behind: XmlElement | undefined, whole: XmlElement | undefined, context: ReadContext): Backdrop {
  const { fill, effects: below } = readLook(behind, context), { line, effects = below } = readLook(whole, context);
  return defined<Backdrop>({ fill, line, effects });
}

export const writeBackdrop = ({ fill, ...rest }: Backdrop, words: 'wpc', context: WriteContext): XmlElement[] =>
  [writeLook(fill ? { fill } : {}, `${words}:bg`, context), writeLook(rest, `${words}:whole`, context)];

// The camera and lights (a:scene3d) and the depth of the shape (a:sp3d) are kept as XML, one after the other. The styles
// of diagrams have the same in a namespace of their own.
export function readScene(parent: XmlElement | undefined): string | undefined {
  const found = [...elements(parent)].filter(({ name }) => /^(a|dgm):(scene3d|sp3d)$/.test(name));
  return found.length ? found.map((element) => serialize({ ...element, name: `a:${localName(element)}` })).join('') : undefined;
}
export const writeScene = (scene: string | undefined): XmlRaw | undefined => (scene ? { raw: scene } : undefined);

// ---- the theme's looks ----

export function readStyle(element: XmlElement | undefined): ShapeStyle | undefined {
  if (!element) return undefined;
  const reference = (name: string): StyleReference | undefined => readReference([...elements(element)].find((inner) => localName(inner) === name));
  const font = child(element, 'a:fontRef'), role = attribute(font, 'idx');
  return defined<ShapeStyle>({
    line: reference('lnRef'),
    fill: reference('fillRef'),
    effect: reference('effectRef'),
    font: font && defined<NonNullable<ShapeStyle['font']>>({ role: role === 'major' || role === 'minor' ? role : 'none', color: readColor(font) }),
  });
}

export const readReference = (element: XmlElement | undefined): StyleReference | undefined =>
  element && defined<StyleReference>({ index: number(attribute(element, 'idx')) ?? 0, color: readColor(element) });
export const writeReference = (name: string, { index, color }: StyleReference = { index: 0 }): XmlElement => xml(name, { idx: index }, color && writeColor(color));

// The schema wants all four.
export function writeStyle(style: ShapeStyle, name: string): XmlElement {
  return xml(name, null, writeReference('a:lnRef', style.line), writeReference('a:fillRef', style.fill), writeReference('a:effectRef', style.effect),
    xml('a:fontRef', { idx: style.font?.role ?? 'none' }, style.font?.color && writeColor(style.font.color)));
}
