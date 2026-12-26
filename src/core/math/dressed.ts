// The look given to an equation on a slide as a whole, put on each of its letters and signs, which is where files have it.
import { writeColor } from '../drawing/ooxml/color.ts';
import { child, elements, isElement, parseXml, serialize, xml, type XmlElement } from '../package/xml.ts';
import type { CharacterProps } from '../text/properties.ts';

// The parts of a formula that have signs of their own: bars, brackets, roots.
const STRUCTURES: ReadonlySet<string> = new Set([
  'acc', 'bar', 'box', 'borderBox', 'd', 'eqArr', 'f', 'func', 'groupChr', 'limLow', 'limUpp', 'm', 'nary', 'phant', 'rad', 'sPre', 'sSub', 'sSubSup', 'sSup',
].map((name) => `m:${name}`));
const UNDERLINES: Readonly<Record<string, string>> = { none: 'none', double: 'dbl' }, STRIKES: Readonly<Record<string, string>> = { none: 'noStrike', double: 'dblStrike' };
const ORDER = ['a:ln', 'a:solidFill', 'a:effectLst', 'a:effectDag', 'a:highlight']; // of the schema, what comes later in any
const FILL = /^a:(?:no|solid|grad|blip|patt|grp)Fill$/;

// `omml` as it is with what `props` says over what its letters say themselves. The font stays, for it is the formula's own.
export function dressed(omml: string, props: CharacterProps): string {
  const { size, bold, italic, underline, strike, color, highlight } = props;
  const attributes: Record<string, string> = {
    ...(size !== undefined && { sz: String(Math.round(size * 100)) }), ...(bold !== undefined && { b: bold ? '1' : '0' }), ...(italic !== undefined && { i: italic ? '1' : '0' }),
    ...(underline && { u: UNDERLINES[underline] ?? 'sng' }), ...(strike && { strike: STRIKES[strike] ?? 'sngStrike' }),
  };
  const added = [...(color ? [xml('a:solidFill', null, writeColor(color))] : []), ...(highlight ? [xml('a:highlight', null, writeColor(highlight))] : [])];
  if (!added.length && !Object.keys(attributes).length) return omml;

  const look = (own: XmlElement | undefined): XmlElement => {
    const kept = [...elements(own)].filter(({ name }) => !(color && FILL.test(name)) && !(highlight && name === 'a:highlight'));
    const place = ({ name }: XmlElement): number => (FILL.test(name) ? 1 : ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);
    return xml('a:rPr', { ...own?.attributes, ...attributes }, [...kept, ...added].toSorted((a, b) => place(a) - place(b)));
  };
  const inside = (element: XmlElement): XmlElement => ({ ...element, children: element.children.map((node) => (isElement(node) ? dress(node) : node)) });
  const dress = (element: XmlElement): XmlElement => {
    if (element.name === 'm:r') {
      const math = child(element, 'm:rPr'), rest = [...elements(element)].filter(({ name }) => name !== 'm:rPr' && name !== 'a:rPr');
      return { ...element, children: [...(styled(math, props) ?? []), look(child(element, 'a:rPr')), ...rest] };
    }
    if (!STRUCTURES.has(element.name)) return inside(element);
    const name = `${element.name}Pr`, own = child(element, name), [first, ...others] = own ? [own, ...[...elements(element)].filter((one) => one !== own)] : [xml(name), ...elements(element)];
    const control = child(first, 'm:ctrlPr'), before = [...elements(first)].filter((one) => one !== control);
    return { ...element, children: [{ ...first!, children: [...before, xml('m:ctrlPr', null, look(child(control, 'a:rPr')))] }, ...others.map(dress)] };
  };
  let root: XmlElement;
  try { root = parseXml(omml); } catch { return omml; } // what is damaged stays so
  return serialize(dress(root));
}

// Letters of mathematics are upright, italic or bold by their own property, those of normal text (m:nor) are not.
function styled(math: XmlElement | undefined, { bold, italic }: CharacterProps): readonly XmlElement[] | undefined {
  const own = math && [math];
  if ((bold === undefined && italic === undefined) || child(math, 'm:nor')) return own;
  const style = child(math, 'm:sty')?.attributes['m:val'] ?? 'i', isBold = bold ?? style.startsWith('b'), isItalic = italic ?? style.endsWith('i');
  const value = isBold ? (isItalic ? 'bi' : 'b') : isItalic ? 'i' : 'p', rest = [...elements(math)].filter(({ name }) => name !== 'm:sty');
  const after = rest.findIndex(({ name }) => name === 'm:brk' || name === 'm:aln'), at = after < 0 ? rest.length : after;
  return [xml('m:rPr', null, rest.slice(0, at), xml('m:sty', { 'm:val': value }), rest.slice(at))];
}
