// The space above and below paragraphs (w:spacing, §17.3.1.33). For each side a file has up to three things: points, lines,
// and that the space is automatic. Within an element automatic space wins over lines, and lines win over points. In the
// model there is one value, and what a paragraph says replaces all that its style says, in Word as well: in
// "BackgroundReport …docx" 86 paragraphs with points and a style with automatic space fill just the two pages that Word
// marked. But a paragraph may also say no more than that the space is not automatic (tdf137655.docx). It then has the
// points of its style, so that reading has to ask the styles.
import { entryOf } from '../../core/entries.ts';
import { child, elements, type XmlElement } from '../../core/package/xml.ts';
import type { ParagraphProps, Spacing } from '../../core/text/properties.ts';
import { fromTwips } from '../../core/units.ts';
import type { Style, WordDocument } from '../model.ts';
import { styleSheet } from '../resolve/styles.ts';
import { isOn, single } from './codec.ts';
import { integer, measure } from './values.ts';

export type Side = 'before' | 'after';
interface Space { readonly points?: number; readonly hundredths?: number; readonly isAuto?: boolean }
export type Spaces = Readonly<Record<Side, Space>>;

export const NO_SPACES: Spaces = { before: {}, after: {} };

// What is said here, along with what that puts an end to.
function spaceIn(attributes: XmlElement['attributes'], side: Side): Space {
  const points = measure(entryOf(attributes, `w:${side}`)), hundredths = integer(entryOf(attributes, `w:${side}Lines`)), auto = entryOf(attributes, `w:${side}Autospacing`);
  if (auto !== undefined && isOn(auto)) return { isAuto: true, ...(points !== undefined && { points }) };
  if (points !== undefined || hundredths !== undefined) return { isAuto: false, hundredths: hundredths ?? 0, ...(points !== undefined && { points }) };
  return auto === undefined ? {} : { isAuto: false };
}

function addSpaces(below: Spaces, props: XmlElement | undefined): Spaces {
  const element = single(props, 'w:spacing');
  return element ? { before: { ...below.before, ...spaceIn(element.attributes, 'before') }, after: { ...below.after, ...spaceIn(element.attributes, 'after') } } : below;
}

// What the styles of a file say of it.
export class StyleSpaces {
  readonly #styles = new Map<string, XmlElement>();
  readonly #known = new Map<string, Spaces>();
  readonly #defaults: Spaces;
  readonly #standard: string | undefined;  // the style of paragraphs that name none

  constructor(root: XmlElement | undefined) {
    this.#defaults = addSpaces(NO_SPACES, child(root, 'w:docDefaults', 'w:pPrDefault', 'w:pPr'));
    for (const style of elements(root, 'w:style')) {
      const { 'w:styleId': id = '', 'w:type': type = 'paragraph', 'w:default': standard } = style.attributes;
      this.#styles.set(id, style);
      if (type === 'paragraph' && standard !== undefined && isOn(standard)) this.#standard = id;
    }
  }

  // With all that the style is based on, and without a style the defaults.
  of(id: string | undefined): Spaces {
    const chain: string[] = [];
    let at = id;
    while (at !== undefined && this.#styles.has(at) && !this.#known.has(at) && !chain.includes(at)) {
      chain.push(at);
      at = child(this.#styles.get(at), 'w:basedOn')?.attributes['w:val'];
    }
    let spaces = (at === undefined ? undefined : this.#known.get(at)) ?? this.#defaults;
    for (const one of chain.reverse()) this.#known.set(one, (spaces = addSpaces(spaces, child(this.#styles.get(one), 'w:pPr'))));
    return spaces;
  }

  ofParagraph(id: string | undefined): Spaces {
    return this.of(id !== undefined && this.#styles.has(id) ? id : this.#standard);
  }
}

export function readSpaces(props: XmlElement, below: Spaces): Pick<ParagraphProps, 'spaceBefore' | 'spaceAfter'> {
  const element = single(props, 'w:spacing');
  if (!element) return {};
  const before = spacingOf(spaceIn(element.attributes, 'before'), below.before), after = spacingOf(spaceIn(element.attributes, 'after'), below.after);
  return { ...(before !== undefined && { spaceBefore: before }), ...(after !== undefined && { spaceAfter: after }) };
}

function spacingOf(own: Space, below: Space): Spacing | undefined {
  if (own.isAuto === undefined || (!own.isAuto && own.hundredths === undefined && !below.isAuto)) return undefined; // says nothing
  const { points = 0, hundredths, isAuto } = { ...below, ...own };
  return isAuto ? 'auto' : hundredths ? { lines: hundredths / 100 } : points;
}

// What the styles have on this side is switched off, or else it would win. Only there, though Word knows no difference:
// LibreOffice takes all space from a list where automatic space is switched off.
export function writeSpace(side: Side, space: Spacing | undefined, below: readonly (Spacing | undefined)[], linePitch: number): Record<string, number> {
  if (space === undefined) return {};
  if (space === 'auto') return { [`w:${side}`]: 100, [`w:${side}Autospacing`]: 1 };
  const isAuto = below.includes('auto') && { [`w:${side}Autospacing`]: 0 };
  if (typeof space === 'number') return { [`w:${side}`]: fromTwips(space), ...(below.some((one) => typeof one === 'object') && { [`w:${side}Lines`]: 0 }), ...isAuto };
  // Along with the lines go the points they come to, for applications that do not count in lines.
  return { [`w:${side}Lines`]: Math.round(space.lines * 100), [`w:${side}`]: fromTwips(space.lines * linePitch), ...isAuto };
}

// The spaces that a paragraph of a style has on one side if it says none itself: from its styles or the defaults, and from
// any style for tables, since it may stand in one.
export type SpacesBelow = (side: Side, style: string | undefined) => readonly (Spacing | undefined)[];
export function spacesBelow(document: WordDocument): SpacesBelow {
  const { chain, paragraphStyle } = styleSheet(document), { defaults, styles } = document;
  const of = ({ paragraph }: Pick<Style, 'paragraph'>, side: Side): Spacing | undefined => paragraph?.[side === 'before' ? 'spaceBefore' : 'spaceAfter'];
  const inTables = Object.values(styles).filter(({ type }) => type === 'table').flatMap((style) => [style, ...Object.values(style.conditions ?? {})]);
  return (side, style = paragraphStyle) => [...inTables, chain(style).findLast((one) => of(one, side) !== undefined) ?? defaults].map((one) => of(one, side));
}
