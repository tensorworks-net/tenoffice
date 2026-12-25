// How a sheet is printed: x:printOptions, x:pageMargins, x:pageSetup, x:headerFooter and the page breaks.
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { parseLength, POINTS_PER_INCH } from '../../core/units.ts';
import type { PageSetup } from '../model.ts';
import type { Known } from './extra.ts';
import {
  attributesOf, flag, flagOn, integer, isYes, number, percent, readFields, textElement, unescape, unless, words, writeFields,
  type Codec, type Fields,
} from './fields.ts';

type Margins = NonNullable<PageSetup['margins']>;
type HeaderFooter = NonNullable<PageSetup['headerFooter']>;

const inches: Codec<number> = {
  read: (text) => { const value = number.read(text); return value === undefined ? undefined : value * POINTS_PER_INCH; },
  write: (value) => String(toInches(value)),
};
// With the fewest digits that are read as the same.
export function toInches(value: number): number {
  const exact = value / POINTS_PER_INCH;
  return (
    [6, 12, 15, 16].map((digits) => Number(exact.toPrecision(digits))).find((one) => one * POINTS_PER_INCH === value) ?? exact
  );
}
const measure: Codec<number> = { read: (text) => parseLength(text), write: (value) => `${value}pt` };

const SETUP: Fields<PageSetup> = {
  paper: ['paperSize', integer],
  width: ['paperWidth', measure],
  height: ['paperHeight', measure],
  scale: ['scale', percent],
  order: ['pageOrder', unless(words(['downThenOver', 'overThenDown']), 'downThenOver')],
  landscape: [
    'orientation',
    {
      read: (text) => (text === 'landscape' ? true : text === 'portrait' ? false : undefined),
      write: (is) => (is ? 'landscape' : 'portrait'),
    },
  ],
  blackAndWhite: ['blackAndWhite', flag],
  draft: ['draft', flag],
  comments: ['cellComments', unless(words(['none', 'atEnd', 'asDisplayed']), 'none')],
  errors: ['errors', unless(words(['displayed', 'blank', 'dash', 'NA']), 'displayed')],
  dpi: ['horizontalDpi', integer],
  copies: ['copies', unless(integer, 1)],
};
// These count only if another says that they do.
const FIT: Fields<PageSetup> = { fitWidth: ['fitToWidth', unless(integer, 1)], fitHeight: ['fitToHeight', unless(integer, 1)] };
const FIRST: Fields<PageSetup> = { firstPage: ['firstPageNumber', integer] };
const OPTIONS: Fields<PageSetup> = {
  centerHorizontally: ['horizontalCentered', flag],
  centerVertically: ['verticalCentered', flag],
  headings: ['headings', flag],
  gridLines: ['gridLines', flag],
};
const MARGINS: Fields<Margins> = {
  left: ['left', inches],
  right: ['right', inches],
  top: ['top', inches],
  bottom: ['bottom', inches],
  header: ['header', inches],
  footer: ['footer', inches],
};
const HEADERS: Fields<HeaderFooter> = {
  differentOddEven: ['differentOddEven', flag],
  differentFirst: ['differentFirst', flag],
  scaleWithDocument: ['scaleWithDoc', flagOn],
  alignWithMargins: ['alignWithMargins', flagOn],
};
const TEXTS = ['oddHeader', 'oddFooter', 'evenHeader', 'evenFooter', 'firstHeader', 'firstFooter'] as const;
const NO_MARGINS: Margins = { left: 0, right: 0, top: 0, bottom: 0, header: 0, footer: 0 };

const fits = (sheet: XmlElement): boolean => isYes(attribute(child(sheet, 'x:sheetPr', 'x:pageSetUpPr'), 'fitToPage'));
const numbersFirst = (setup: XmlElement | undefined): boolean => isYes(attribute(setup, 'useFirstPageNumber'));

export function readPage(sheet: XmlElement): PageSetup | undefined {
  const setup = child(sheet, 'x:pageSetup'), margins = child(sheet, 'x:pageMargins'), headers = child(sheet, 'x:headerFooter');
  const texts = Object.fromEntries(
    TEXTS.flatMap((name) => {
      const text = unescape(textContent(child(headers, `x:${name}`)));
      return text ? [[name, text]] : [];
    }),
  );
  const headerFooter: HeaderFooter = { ...texts, ...readFields(headers, HEADERS) };
  const breaks = (name: string): number[] =>
    [...elements(child(sheet, name), 'x:brk')]
      .filter(({ attributes }) => isYes(attributes['man']))
      .map(({ attributes }) => Number(attributes['id']));
  const rowBreaks = breaks('x:rowBreaks'), columnBreaks = breaks('x:colBreaks');
  const page: PageSetup = {
    ...readFields(child(sheet, 'x:printOptions'), OPTIONS),
    ...(setup && { paper: 1 }), // Letter is what the schema has for a missing size, and Excel leaves it out
    ...readFields(setup, SETUP),
    ...(fits(sheet) && { fitWidth: 1, fitHeight: 1, ...readFields(setup, FIT) }),
    ...(numbersFirst(setup) && { firstPage: 1, ...readFields(setup, FIRST) }),
    ...(margins && { margins: { ...NO_MARGINS, ...readFields(margins, MARGINS) } }),
    ...(Object.keys(headerFooter).length && { headerFooter }),
    ...(rowBreaks.length && { rowBreaks }), ...(columnBreaks.length && { columnBreaks }),
  };
  return Object.keys(page).length ? page : undefined;
}

export function knownOfPage(sheet: XmlElement): Readonly<Record<string, Known | true>> {
  const setup = child(sheet, 'x:pageSetup'),
    own = [
      ...attributesOf(SETUP),
      ...(fits(sheet) ? attributesOf(FIT) : []),
      ...(numbersFirst(setup) ? ['useFirstPageNumber', ...attributesOf(FIRST)] : []),
    ];
  return {
    'x:printOptions': { attributes: [...attributesOf(OPTIONS), 'gridLinesSet'] },
    'x:pageMargins': true,
    'x:headerFooter': {
      attributes: attributesOf(HEADERS),
      children: Object.fromEntries(TEXTS.map((name) => [`x:${name}`, true])),
    },
    'x:pageSetup': { attributes: own },
    'x:rowBreaks': true, 'x:colBreaks': true,
  };
}

export function writePage(
  page: PageSetup | undefined,
  type: 'x:worksheet' | 'x:chartsheet' | 'x:dialogsheet' | 'xm:macrosheet',
): (XmlElement | undefined)[] {
  if (!page) return [];
  const { margins, headerFooter, rowBreaks, columnBreaks, firstPage } = page;
  const some = (name: string, attributes: Record<string, string | undefined>): XmlElement | undefined =>
    Object.values(attributes).some((value) => value !== undefined) ? xml(name, attributes) : undefined;
  const breaks = (name: string, at: readonly number[] | undefined, max: number): XmlElement | undefined =>
    at?.length
      ? xml(
          name,
          { count: at.length, manualBreakCount: at.length },
          at.map((id) => xml('x:brk', { id, max, man: true })),
        )
      : undefined;
  const isChart = type === 'x:chartsheet';
  return [
    isChart ? undefined : some('x:printOptions', writeFields(page, OPTIONS)),
    margins && xml('x:pageMargins', writeFields(margins, MARGINS)),
    some('x:pageSetup', {
      ...writeFields(page, SETUP),
      ...(isChart ? {} : writeFields(page, FIT)),
      ...(firstPage !== undefined && { ...writeFields(page, FIRST), useFirstPageNumber: '1' }),
    }),
    headerFooter &&
      xml(
        'x:headerFooter',
        writeFields(headerFooter, HEADERS),
        TEXTS.map((name) => headerFooter[name] && textElement(`x:${name}`, headerFooter[name])),
      ),
    isChart ? undefined : breaks('x:rowBreaks', rowBreaks, 16383),
    isChart ? undefined : breaks('x:colBreaks', columnBreaks, 1048575),
  ];
}

export const fitsPage = ({ fitWidth, fitHeight }: PageSetup = {}): boolean => fitWidth !== undefined || fitHeight !== undefined;
