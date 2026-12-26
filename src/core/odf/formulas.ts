// A formula is an object in a frame: a document of its own whose content is MathML. Beside it is the same in StarMath, the
// language LibreOffice has people type. MathML says all of it, so that is what is read, but LibreOffice wants both.
//
// In a text it stands among the letters, as an equation does here. Slides and sheets only have frames, so there it is a
// text box that holds nothing but an equation, and such a box is written as a formula again.
import type { Drawing, Frame, Shape, TextMath } from '../drawing/model.ts';
import { cascadeCharacter } from '../drawing/paint/paragraphs.ts';
import { fromMathML, toMathML } from '../math/mathml/index.ts';
import { equationIn } from '../math/omml.ts';
import { roughSize } from '../math/rough-size.ts';
import { toStarMath } from '../math/starmath/index.ts';
import { child, parseXml, serialize, writeXml, xml, type XmlElement } from '../package/xml.ts';
import type { ParagraphProps } from '../text/properties.ts';
import { embedded, isParagraph, paragraph } from '../text/text.ts';
import type { OdfInput } from './context.ts';
import { MIME, type OdfFile } from './package.ts';
import { VERSION, type OdfOutput } from './output.ts';
import { configItem, readConfiguration, writeSettings } from './settings.ts';

const HUNDREDTHS = 2540 / 72; // of a millimeter in a point
const USUAL_SIZE = 12; // points, of formulas that do not say theirs

export interface Formula {
  readonly omml: string;
  readonly size: number;                   // of its letters
  readonly isDisplay: boolean;             // set with large signs, as by itself, and not as within a line
  readonly margin?: { readonly left: number; readonly right: number }; // within its object
}

// That of a <draw:object>, if it is one.
export function readFormula(object: XmlElement, file: OdfFile): Formula | undefined {
  const inner = child(object, 'math:math'), part = inner ? undefined : file.object(object.attributes['xlink:href'], object);
  const root = inner ?? (part && (part.isFlat ? child(child(part.xml('content.xml'), 'office:body'), 'math:math') : part.xml('content.xml')));
  if (root?.name !== 'math:math') return undefined;
  const settings = part && readConfiguration(part), size = Number(settings?.get('BaseFontHeight')) || USUAL_SIZE;
  const [left = 0, right = 0] = ['LeftMargin', 'RightMargin'].map((name) => (Number(settings?.get(name)) || 0) / HUNDREDTHS);
  return { omml: serialize(fromMathML(root)), size, isDisplay: (root.attributes['display'] ?? root.attributes['math:display']) === 'block' && settings?.get('IsTextMode') !== true, ...((left || right) && { margin: { left, right } }) };
}

export function writeFormula({ omml, size, isDisplay }: Formula, out: OdfOutput): XmlElement {
  const typed = xml('math:annotation', { encoding: 'StarMath 5.0' }, toStarMath(equationIn({ omml })));
  const { children: [semantics] } = toMathML(parseXml(omml)) as { readonly children: readonly XmlElement[] };
  const root = xml('math:math', { display: isDisplay ? 'block' : undefined }, { ...semantics!, children: [...semantics!.children, typed] });
  if (out.flat) return xml('draw:object', null, root);
  const settings = writeSettings({ BaseFontHeight: Math.round(size), IsTextMode: !isDisplay }, undefined);
  const encode = (element: XmlElement): Uint8Array => new TextEncoder().encode(writeXml(element));
  return out.objectOf(`${MIME}formula`, new Map([['content.xml', encode(root)], ['settings.xml', encode(xml('office:document-settings', { 'office:version': VERSION }, settings))]]));
}

// ---- in frames ----

const NONE = { type: 'none' } as const, TIGHT = { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0, anchor: 'center', wrap: false } as const;

export function readFormulaBox(object: XmlElement, { file }: OdfInput): Omit<Shape, 'id'> | undefined {
  const formula = readFormula(object, file);
  if (!formula) return undefined;
  const { omml, size } = formula, math: TextMath = { type: 'math', omml, display: true };
  return {
    type: 'shape', textBox: true, geometry: { preset: 'rect' }, fill: NONE, line: { fill: NONE },
    text: { blocks: [paragraph([embedded(math, { size })], { align: 'center' })] }, body: TIGHT,
  };
}

// The equation of a box that shows nothing else, and the frame for it. One in a placeholder has to stay what it is.
// `usual`: the size of letters that do not say theirs.
export function formulaOf(drawing: Drawing, usual = 18): (Formula & { readonly frame: Frame }) | undefined {
  if (drawing.type !== 'shape' || drawing.placeholder || isPainted(drawing.fill) || isPainted(drawing.line?.fill)) return undefined;
  const [block, ...others] = drawing.text?.blocks ?? [];
  if (!isParagraph(block) || others.length || drawing.body?.warp) return undefined;
  const [inline, ...more] = block.content.filter(({ text }) => text !== '');
  if (inline?.embed?.type !== 'math' || more.length) return undefined;
  const formula = { omml: (inline.embed as TextMath).omml, size: inline.props.size ?? block.mark?.size ?? cascadeCharacter([drawing.listStyle], block.props.level ?? 0).size ?? usual, isDisplay: true };
  return { ...formula, frame: frameFor(formula, drawing, block.props.align) };
}
const isPainted = (fill: Shape['fill']): boolean => fill !== undefined && fill.type !== 'none';

// LibreOffice stretches a formula until it fills its frame. A box is often much larger than what is in it, and then the
// frame has to be about as large as the formula, where that stands in the box. How large that is can only be known with
// the fonts at hand; an estimate will do.
function frameFor(formula: Formula, { frame = EMPTY, body = {} }: Shape, align: ParagraphProps['align']): Frame {
  const { insetLeft = 7.2, insetTop = 3.6, insetRight = 7.2, insetBottom = 3.6, anchor = 'top' } = body;
  const [room, height] = [frame.width - insetLeft - insetRight, frame.height - insetTop - insetBottom];
  const natural = roughSize(equationIn(formula), formula.size), fits = (given: number, wanted: number): boolean => given < wanted * STRETCH && wanted < given * STRETCH;
  if (!(insetLeft || insetTop) || (fits(room, natural.width) && fits(height, natural.height))) return { ...frame, x: frame.x + insetLeft, y: frame.y + insetTop, width: room, height };
  const side = align === 'center' ? 0.5 : align === 'end' || align === 'right' ? 1 : 0, down = anchor === 'center' ? 0.5 : anchor === 'bottom' ? 1 : 0;
  return { ...frame, x: frame.x + insetLeft + (room - natural.width) * side, y: frame.y + insetTop + (height - natural.height) * down, ...natural };
}
const EMPTY: Frame = { x: 0, y: 0, width: 0, height: 0 }, STRETCH = 1.3;
