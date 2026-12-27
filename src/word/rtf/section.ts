// Section formatting, and what the document says for all of its sections.
import { entryOf } from '../../core/entries.ts';
import type { BorderLine } from '../../core/text/properties.ts';
import type { NoteProps, PageVariants, SectionProps, TextDirection } from '../model.ts';
import { flag, measure, oneOf, pair, reading, twipsOf, wordsOf, writeProps, type Codec, type Mutable, type ReadWord } from './codec.ts';
import { revisionOf } from './character.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { innerSide, NO_BORDER, NOTE_FORMATS, PAGE_FORMATS, tidyLine, writeLine } from './values.ts';
import { writeDate } from '../doc/values.ts';

type PageBorders = NonNullable<SectionProps['borders']>;

export interface RawSection extends SectionProps {
  readonly column?: number;                // \colno: which one is described
  readonly widths?: readonly { readonly width?: number; readonly gap?: number }[];
  readonly count?: number;
  readonly gap?: number;
  readonly separator?: boolean;
  readonly firstPage?: number;             // \pgnstarts, which only counts with \pgnrestart
  readonly restart?: boolean;
  readonly numberX?: number;               // where the number of the page is: page-number.ts
  readonly numberY?: number;
  readonly changedBy?: number;
  readonly changedAt?: number;
  readonly was?: RawSection;
}
type Raw = Mutable<RawSection>;

// A page as RTF has it where the file says nothing.
export const RTF_PAGE = {
  width: 612, height: 792, marginTop: 72, marginBottom: 72, marginLeft: 72, marginRight: 72, headerDistance: 36, footerDistance: 36,
} as const satisfies SectionProps;
const COLUMN_GAP = 36, MOST_COLUMNS = 45, LAST_COLUMN_MEASURE = 31681; // twips, inclusive in Word 2021

// ---- parts of a property ----

const lines = (change: (lines: Mutable<NonNullable<SectionProps['lineNumbers']>>, value: number) => void): ReadWord<RawSection> => (props, value = 0) => {
  const now = { every: 0, ...props.lineNumbers };
  change(now, value);
  props.lineNumbers = now;
};
const numbers = (change: (value: number) => NonNullable<SectionProps['pageNumbers']>): ReadWord<RawSection> => (props, value = 0) => { props.pageNumbers = { ...props.pageNumbers, ...change(value) }; };
const grid = (change: (value: number) => NonNullable<SectionProps['grid']>): ReadWord<RawSection> => (props, value = 0) => { props.grid = { ...props.grid, ...change(value) }; };

const column = (key: 'width' | 'gap'): ReadWord<RawSection> => (props, value = 0) => {
  const at = (props.column ?? 1) - 1, widths = [...(props.widths ?? [])];
  if (at < 0 || at >= MOST_COLUMNS) return;
  if (value < 1 || value > LAST_COLUMN_MEASURE) {
    if (key === 'width') return;
    value = 0;
  }
  while (widths.length <= at) widths.push({});
  widths[at] = { ...widths[at], [key]: value / 20 };
  props.widths = widths;
};

const SEPARATORS = { sh: 'hyphen', sp: 'period', sc: 'colon', sm: 'emDash', sn: 'enDash' } as const;

// ---- borders of pages ----

const SIDES = { t: 'top', b: 'bottom', l: 'left', r: 'right' } as const;
const DISPLAYS = ['all', 'first', 'notFirst', 'all'] as const;
const AT_BACK = 8, FROM_PAGE = 32;
export const PAGE_BORDERS: Codec<RawSection> = {
  words: {
    ...Object.fromEntries(Object.entries(SIDES).map(([letter, key]): [string, ReadWord<RawSection>] => {
      const side = innerSide('section', key);
      return [`pgbrdr${letter}`, (props, _, context) => { side.set(props, undefined); context.side = side; }];
    })),
    pgbrdropt: (props, value = 0) => {
      const { behind: _, display: _1, offsetFrom: _2, ...others } = props.borders ?? {};
      const display = DISPLAYS[value & 3]!;
      props.borders = { ...others, ...(display !== 'all' && { display }), ...(value & FROM_PAGE && { offsetFrom: 'page' }), ...(value & AT_BACK && { behind: true }) };
    },
  },
  write({ borders }, context) {
    if (!borders) return '';
    const options = Math.max(0, DISPLAYS.indexOf(borders.display ?? 'all')) | (borders.behind ? AT_BACK : 0) | (borders.offsetFrom === 'page' ? FROM_PAGE : 0);
    return Object.entries(SIDES).map(([letter, key]) => writeLine(borders[key], `pgbrdr${letter}`, context)).join('') + `\\pgbrdropt${options}`;
  },
};

// ---- notes ----

// Where they are if nothing says so.
const USUAL = { footnotes: 'pageBottom', endnotes: 'documentEnd' } as const;

// The same words with \ftn or \aftn, for the document, and \sftn and \saftn for a section.
export function noteWords<P extends { readonly footnotes?: NoteProps; readonly endnotes?: NoteProps }>(prefix: '' | 's', positions: Readonly<Record<string, NonNullable<NoteProps['position']>>>, start: 'start'): Codec<P> {
  const all = (key: 'footnotes' | 'endnotes', letters: string): Record<string, ReadWord<P>> => {
    const say = (part: NoteProps): ReadWord<P> => (props) => { (props as Mutable<{ footnotes?: NoteProps; endnotes?: NoteProps }>)[key] = { ...props[key], ...part }; };
    return {
      ...Object.fromEntries(Object.entries(NOTE_FORMATS).map(([ending, format]) => [`${letters}n${ending}`, say({ format })])),
      [`${letters}${start}`]: (props, value = 1, context) => say({ start: value })(props, value, context),
      [`${letters}rstpg`]: say({ restart: 'page' }), [`${letters}restart`]: say({ restart: 'section' }), [`${letters}rstcont`]: say({ restart: 'continuous' }),
      // Where they are is only said of a section's footnotes.
      ...(key === 'endnotes' && prefix ? {} : Object.fromEntries(Object.entries(positions).map(([word, position]) => [(key === 'endnotes' ? 'a' : '') + word, !prefix && position === USUAL[key] ? () => {} : say({ position })]))),
    };
  };
  const write = (notes: NoteProps | undefined, letters: string, positionPrefix: string | undefined): string => {
    if (!notes) return '';
    const { position, format, start: first, restart } = notes;
    const ending = Object.keys(NOTE_FORMATS).find((name) => entryOf(NOTE_FORMATS, name) === format), place = Object.keys(positions).find((word) => entryOf(positions, word) === position);
    return `${place && positionPrefix !== undefined ? `\\${positionPrefix}${place}` : ''}${first === undefined ? '' : `\\${letters}${start}${first}`}`
      + `${restart ? `\\${letters}${{ page: 'rstpg', section: 'restart', continuous: 'rstcont' }[restart]}` : ''}${ending ? `\\${letters}n${ending}` : ''}`;
  };
  // A document says it in any case. Without a word RTF has footnotes at the end of the section, and Word makes endnotes of them.
  const placed = (key: 'footnotes' | 'endnotes', notes: NoteProps | undefined): NoteProps | undefined => (prefix ? notes : { position: USUAL[key], ...notes });
  return {
    words: { ...all('footnotes', `${prefix}ftn`), ...all('endnotes', `${prefix}aftn`) },
    write: ({ footnotes, endnotes }) => write(placed('footnotes', footnotes), `${prefix}ftn`, '') + write(placed('endnotes', endnotes), `${prefix}aftn`, prefix ? undefined : 'a'),
  };
}

// ---- all of them ----

const CODECS: readonly Codec<RawSection>[] = [
  oneOf<RawSection, 'start'>('start', { sbkpage: 'nextPage', sbknone: 'continuous', sbkeven: 'evenPage', sbkodd: 'oddPage', sbkcol: 'nextColumn' }),
  measure('width', 'pgwsxn'), measure('height', 'pghsxn'), measure('paper', 'psz', 1),
  measure('marginLeft', 'marglsxn'), measure('marginRight', 'margrsxn'), measure('marginTop', 'margtsxn'), measure('marginBottom', 'margbsxn'),
  { words: { guttersxn: (props, value = 0) => { props.gutter = value / 20; } }, write: ({ gutter }) => `\\guttersxn${twipsOf(gutter ?? 0)}` },
  measure('headerDistance', 'headery'), measure('footerDistance', 'footery'),
  flag('landscape', 'lndscpsxn'),
  flag('firstPageDiffers', 'titlepg'),
  pair('rtl', 'rtlsect', 'ltrsect'),
  { words: { sectunlocked: (props) => { props.formProtected = false; } }, write: ({ formProtected }) => (formProtected === false ? '\\sectunlocked' : '') },
  {
    words: {
      cols: (props, value = 1) => { props.count = value; }, colsx: (props, value = 0) => { props.gap = value / 20; }, linebetcol: (props) => { props.separator = true; },
      colno: (props, value) => { props.column = value; }, colw: column('width'), colsr: column('gap'),
    },
    write({ columns }) {
      if (!columns) return '';
      const { count, gap, separator, widths } = columns;
      return `\\cols${count}\\colsx${twipsOf(gap)}${separator ? '\\linebetcol' : ''}`
        + (widths ?? []).map(({ width, gap, missing }, i) => `\\colno${i + 1}${missing ? '' : `\\colw${twipsOf(width)}`}`
          + (i < widths!.length - 1 ? `\\colsr${twipsOf(gap)}` : '')).join('');
    },
  },
  {
    words: {
      linemod: lines((now, value) => { now.every = value; }), linex: lines((now, value) => { now.distance = value / 20; }), linestarts: lines((now, value) => { now.start = value; }),
      linerestart: lines((now) => { now.restart = 'section'; }), lineppage: lines((now) => { delete now.restart; }), linecont: lines((now) => { now.restart = 'continuous'; }),
    },
    write({ lineNumbers }) {
      if (!lineNumbers) return '';
      const { every, start, distance, restart } = lineNumbers;
      return `\\linemod${every}\\linex${twipsOf(distance ?? 0)}${start === undefined ? '' : `\\linestarts${start}`}\\${{ section: 'linerestart', page: 'lineppage', continuous: 'linecont' }[restart ?? 'page']}`;
    },
  },
  {
    words: {
      pgnstarts: (props, value) => { props.firstPage = value; }, pgnrestart: (props) => { props.restart = true; }, pgncont: (props) => { props.restart = false; },
      pgnx: (props, value = 0) => { props.numberX = value / 20; }, pgny: (props, value = 0) => { props.numberY = value / 20; },
      ...Object.fromEntries(Object.entries(PAGE_FORMATS).map(([ending, format]) => [`pgn${ending}`, numbers(() => ({ format }))])),
      pgnhn: (props, value) => { if (value) numbers((chapterStyle) => ({ chapterStyle }))(props, value, undefined as never); },
      ...Object.fromEntries(Object.entries(SEPARATORS).map(([ending, chapterSeparator]) => [`pgnhn${ending}`, numbers(() => ({ chapterSeparator }))])),
    },
    write({ pageNumbers }) {
      if (!pageNumbers) return '';
      const { start, format, chapterStyle, chapterSeparator } = pageNumbers;
      const ending = Object.keys(PAGE_FORMATS).find((name) => entryOf(PAGE_FORMATS, name) === format), between = Object.entries(SEPARATORS).find(([, name]) => name === chapterSeparator)?.[0];
      return `${start === undefined ? '' : `\\pgnstarts${start}\\pgnrestart`}${ending ? `\\pgn${ending}` : ''}${chapterStyle ? `\\pgnhn${chapterStyle}` : ''}${between ? `\\pgnhn${between}` : ''}`;
    },
  },
  // The word for the bottom is \vertalb, but the only one that Word 2021 knows is \vertal. So both are written.
  oneOf<RawSection, 'verticalAlign'>('verticalAlign', { vertalt: 'top', vertalc: 'center', vertalj: 'justify', 'vertalb\\vertal': 'bottom', vertalb: 'bottom', vertal: 'bottom' }),
  PAGE_BORDERS,
  noteWords<RawSection>('s', { sftnbj: 'pageBottom', sftntj: 'beneathText' }, 'start'),
  {
    words: {
      sectlinegrid: grid((value) => ({ linePitch: value / 20 })), sectexpand: grid((value) => ({ characterSpace: value / 4096 })),
      sectdefaultcl: grid(() => ({})), sectspecifyl: grid(() => ({ type: 'lines' })), sectspecifycl: grid(() => ({ type: 'linesAndCharacters' })), sectspecifygen: grid(() => ({ type: 'snapToCharacters' })), sectspecifygenN: grid(() => ({ type: 'snapToCharacters' })),
    },
    write({ grid: now }) {
      if (!now) return '';
      const { type, linePitch, characterSpace } = now;
      return `${characterSpace ? `\\sectexpand${Math.round(characterSpace * 4096)}` : ''}${linePitch === undefined ? '' : `\\sectlinegrid${twipsOf(linePitch)}`}`
        + `\\${type ? { lines: 'sectspecifyl', linesAndCharacters: 'sectspecifycl', snapToCharacters: 'sectspecifygenN' }[type] : 'sectdefaultcl'}`;
    },
  },
  {
    words: { stextflow: (props, value = 0) => { props.direction = FLOWS[value] ?? 'horizontal'; }, vertsect: (props) => { props.direction ??= 'down'; }, horzsect: (props) => { props.direction ??= 'horizontal'; } },
    write: ({ direction }) => (direction && direction !== 'horizontal' ? `\\stextflow${Math.max(0, FLOWS.indexOf(direction))}` : ''),
  },
  reading<RawSection>({ srauth: (props, value) => { props.changedBy = value; }, srdate: (props, value) => { props.changedAt = value; } }),
];
export const FLOWS: readonly (TextDirection | undefined)[] = ['horizontal', 'down', undefined, 'up', 'horizontalRotated', 'eastAsian'];

export const SECTION_WORDS: ReadonlyMap<string, ReadWord<RawSection>> = wordsOf(CODECS);

export function sectionOf(raw: RawSection, headers: PageVariants, footers: PageVariants, context: ReadContext): SectionProps {
  const { column: _, numberX: _1, numberY: _2, widths, count = 1, gap = COLUMN_GAP, separator, firstPage, restart, changedBy, changedAt, was, pageNumbers, lineNumbers, borders, grid: lattice, landscape, gutter, direction, ...rest } = raw;
  const number = restart ? { ...pageNumbers, start: firstPage ?? 1 } : pageNumbers;
  // Word 2021 fills in the first width with the usual 6½ inches. It writes -1 for later missing ones.
  const size = Math.min(MOST_COLUMNS, count);
  const differ = widths && size > 1 && Array.from({ length: size }, (_, i) => {
    const { width = 468, gap = 0 } = widths[i] ?? {};
    return { width, gap, ...(i > 0 && widths[i]?.width === undefined && { missing: true }) };
  });
  return {
    ...rest,
    ...((count > 1 || separator) && {
      columns: { count: size, gap, ...(separator && { separator }), ...(differ && { widths: differ }) },
    }),
    ...(gutter && { gutter }),
    ...(direction && direction !== 'horizontal' && { direction }),
    ...(landscape && { landscape }),
    ...(number && Object.keys(number).length && { pageNumbers: number }),
    ...(lineNumbers && lineNumbers.every > 0 && { lineNumbers }),
    ...(borders && tidyBorders(borders)),
    ...(lattice && Object.keys(lattice).length && { grid: lattice }),
    ...(Object.keys(headers).length && { headers }),
    ...(Object.keys(footers).length && { footers }),
    ...(changedBy !== undefined && { formatChange: { ...revisionOf(changedBy, changedAt, context), before: was ? sectionOf(was, {}, {}, context) : RTF_PAGE } }),
  };
}

function tidyBorders(borders: PageBorders): { readonly borders?: PageBorders } {
  const { top, bottom, left, right, ...rest } = borders;
  const sides = Object.entries({ top, bottom, left, right }).flatMap(([side, line]) => (line && line.style !== 'none' ? [[side, tidyLine(line)] as const] : []));
  return sides.length ? { borders: { ...rest, ...(Object.fromEntries(sides) as Record<string, BorderLine>) } } : {};
}

export function writeSection(props: SectionProps, context: WriteContext): string {
  const { formatChange, landscape, ...rest } = props;
  const { columns: _, ...plain } = rest;
  return `\\sectd${writeProps<RawSection>({ ...(props.columns ? rest : plain), ...(landscape && { landscape }) }, CODECS, context)}`
    + `${formatChange ? `\\srauth${context.author(formatChange.author)}\\srdate${writeDate(formatChange.date) | 0}{\\*\\oldsprops${writeSection(formatChange.before, context)}}` : ''}`;
}

export { NO_BORDER };
