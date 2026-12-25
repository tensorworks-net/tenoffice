// How a run in an equation looks: what w:rPr (Word) and a:rPr (slides) say that holds for formulas. Bold and italic do not
// hold there, for the letters of mathematics have their own (m:sty), but they do for normal text in an equation.
import type { Color, ThemeColorName } from '../color.ts';
import { readColor } from '../drawing/ooxml/color.ts';
import { entryOf } from '../entries.ts';
import { child, elements, type XmlElement } from '../package/xml.ts';
import type { CharacterProps, FontNames, UnderlineStyle } from '../text/properties.ts';
import type { MathNode } from './model.ts';

type Attributes = Readonly<Record<string, string>>;
type Reader = (attributes: Attributes, element: XmlElement) => CharacterProps;

const isOn = (value: string | undefined): boolean => !/^(0|off|false|none)$/i.test(value ?? '');
const number = (value: string | undefined): number | undefined => (value !== undefined && Number.isFinite(Number(value)) ? Number(value) : undefined);
const share = (value: string): number => (parseInt(value, 16) || 0) / 255;

// Word's names for the theme's colors, where they differ from those of DrawingML.
const THEME: Readonly<Record<string, ThemeColorName>> = { text1: 'tx1', background1: 'bg1', text2: 'tx2', background2: 'bg2', dark1: 'dk1', light1: 'lt1',
  dark2: 'dk2', light2: 'lt2', hyperlink: 'hlink', followedHyperlink: 'folHlink' };

function wordColor(value: string | undefined, theme: string | undefined, tint?: string, shade?: string): Color | undefined {
  const changes = [...(tint ? [['themeTint', share(tint)] as const] : []), ...(shade ? [['themeShade', share(shade)] as const] : [])];
  if (theme) return { theme: entryOf(THEME, theme) ?? (theme as ThemeColorName), ...(changes.length && { changes }) };
  if (value === 'auto') return { auto: true };
  return value && /^[0-9a-f]{6}$/i.test(value) ? { rgb: value.toUpperCase() } : undefined;
}

const HIGHLIGHTS: Readonly<Record<string, string>> = { black: '000000', blue: '0000FF', cyan: '00FFFF', green: '00FF00', magenta: 'FF00FF', red: 'FF0000',
  yellow: 'FFFF00', white: 'FFFFFF', darkBlue: '000080', darkCyan: '008080', darkGreen: '008000', darkMagenta: '800080', darkRed: '800000', darkYellow: '808000',
  darkGray: '808080', lightGray: 'C0C0C0' };

const WORD: Readonly<Record<string, Reader>> = {
  'w:rFonts': (at) => {
    const latin = at['w:ascii'] ?? at['w:hAnsi'], eastAsian = at['w:eastAsia'], complex = at['w:cs'];
    const font: FontNames = { ...(latin && { latin }), ...(eastAsian && { eastAsian }), ...(complex && { complex }) };
    return { font };
  },
  'w:sz': (at) => {
    const size = number(at['w:val']);
    return size ? { size: size / 2 } : {};
  },
  'w:b': (at) => ({ bold: isOn(at['w:val']) }),
  'w:i': (at) => ({ italic: isOn(at['w:val']) }),
  'w:color': (at) => {
    const color = wordColor(at['w:val'], at['w:themeColor'], at['w:themeTint'], at['w:themeShade']);
    return color ? { color } : {};
  },
  'w:highlight': (at) => {
    const rgb = entryOf(HIGHLIGHTS, at['w:val'] ?? '');
    return rgb ? { highlight: { rgb } } : {};
  },
  'w:shd': (at) => {
    const fill = wordColor(at['w:fill'], at['w:themeFill'], at['w:themeFillTint'], at['w:themeFillShade']);
    return fill && !('auto' in fill) ? { shading: { fill } } : {};
  },
  'w:strike': (at) => ({ strike: isOn(at['w:val']) ? 'single' : 'none' }),
  'w:dstrike': (at) => (isOn(at['w:val']) ? { strike: 'double' } : {}),
  'w:u': (at) => ({ underline: (at['w:val'] as UnderlineStyle | undefined) ?? 'single' }),
  'w:vanish': (at) => ({ hidden: isOn(at['w:val']) }),
  'w:rStyle': (at) => (at['w:val'] ? { style: at['w:val'] } : {}),
};

function drawingLook(element: XmlElement): CharacterProps {
  const { sz, b, i, u, strike } = element.attributes, size = number(sz);
  const color = readColor(child(element, 'a:solidFill')), latin = child(element, 'a:latin')?.attributes.typeface, highlight = readColor(child(element, 'a:highlight'));
  return {
    ...(size && { size: size / 100 }), ...(b !== undefined && { bold: isOn(b) }), ...(i !== undefined && { italic: isOn(i) }), ...(color && { color }),
    ...(latin && { font: { latin } }), ...(highlight && { highlight }), ...(u && u !== 'none' && { underline: u === 'dbl' ? 'double' : 'single' }),
    ...(strike && strike !== 'noStrike' && { strike: strike === 'dblStrike' ? 'double' : 'single' }),
  };
}

// The properties of text in an element, which Word and the others have under different names.
export const propertiesIn = (element: XmlElement | undefined): XmlElement | undefined => child(element, 'w:rPr') ?? child(element, 'a:rPr');

const known = new WeakMap<XmlElement, CharacterProps>();

// Of a w:rPr, an a:rPr, or an m:ctrlPr, which holds one of them.
export function readLook(element: XmlElement | undefined): CharacterProps | undefined {
  if (!element) return undefined;
  if (element.name === 'm:ctrlPr') {
    const inner = propertiesIn(element), tracked = readTracked(elements(element));
    if (inner || !tracked) return readLook(inner);
    const [around] = elements(element);
    return { ...readLook(propertiesIn(around)), ...readLook({ ...around!, name: 'm:ctrlPr' }), ...tracked }; // one change may be in another
  }
  let look = known.get(element);
  if (!look) {
    look = element.name === 'a:rPr' ? drawingLook(element)
      : Object.assign({}, ...Array.from(elements(element), (inner) => entryOf(WORD, inner.name)?.(inner.attributes, inner) ?? {})) as CharacterProps;
    known.set(element, look);
  }
  return look;
}

// ---- tracked changes ----

const TRACKED: Readonly<Record<string, 'inserted' | 'deleted'>> = { 'w:ins': 'inserted', 'w:del': 'deleted', 'w:moveTo': 'inserted', 'w:moveFrom': 'deleted' };

export const isTracked = ({ name }: XmlElement): boolean => Object.hasOwn(TRACKED, name);

function readTracked(around: Iterable<XmlElement>): CharacterProps | undefined {
  let look: CharacterProps | undefined;
  for (const { name, attributes } of around) {
    const kind = entryOf(TRACKED, name), author = attributes['w:author'], date = attributes['w:date'];
    if (kind) look = { ...look, [kind]: { ...(author && { author }), ...(date && { date }) } };
  }
  return look;
}

// What someone inserted or deleted, told from the elements around it.
export const trackedLook = ({ within, inside }: MathNode): CharacterProps | undefined =>
  (within || inside ? readTracked([...within ?? [], ...inside ?? []]) : undefined);
