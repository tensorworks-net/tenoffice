// Section properties ([MS-DOC] 2.6.4).
import type { BorderLine } from '../../core/text/properties.ts';
import type { NoteProps, SectionProps, TextDirection } from '../model.ts';
import type { Bytes } from './bytes.ts';
import type { ReadContext, WriteContext } from './context.ts';
import {
  applyPrls, changesOf, choice, codecs, flag, i16, LONGEST, measure, oneOf, POSITIVE, property, u16, u32, writePrl, writeProps, type Codec, type Codecs, type Mutable, type Prl,
} from './sprm.ts';
import { NUMBER_FORMATS, readBorder, readBorder80, readChange, writeBorder, writeBorder80, writeChange } from './values.ts';

// The headers and footers of a section, in the order of the file.
export const HEADER_KINDS = [['headers', 'even'], ['headers', 'default'], ['footers', 'even'], ['footers', 'default'], ['headers', 'first'], ['footers', 'first']] as const;

export const DEFAULT_SECTION: SectionProps = {
  width: 612, height: 792, marginTop: 72, marginBottom: 72, marginLeft: 90, marginRight: 90, headerDistance: 36, footerDistance: 36,
};

type Mutual = Mutable<SectionProps>;
interface RawSection extends Mutual {
  columnCount?: number;
  columnGap?: number;
  columnLine?: boolean;
  equalColumns?: boolean;
  columnWidths?: number[];
  columnGaps?: number[];
  pageRestart?: boolean;
  pageStart?: number;
  pageFormat?: string;
  chapterStyle?: number;
  chapterSeparator?: number;
  lineEvery?: number;
  lineDistance?: number;
  lineRestart?: 'page' | 'section' | 'continuous';
  lineStart?: number;                      // one less than it is
  gridType?: 'none' | 'linesAndCharacters' | 'lines' | 'snapToCharacters';
  gridPitch?: number;
  gridSpace?: number;
  borderProps?: number;
  unprotected?: boolean;
}

export const TEXT_FLOWS = choice<TextDirection>({ 0: 'horizontal', 1: 'down', 3: 'up', 4: 'horizontalRotated', 5: 'eastAsian' });
export const NOTE_RESTARTS = choice<NonNullable<NoteProps['restart']>>({ 0: 'continuous', 1: 'section', 2: 'page' });
const SEPARATORS = ['hyphen', 'period', 'colon', 'emDash', 'enDash'];

type NumberKey = 'columnCount' | 'pageStart' | 'chapterStyle' | 'chapterSeparator' | 'lineEvery' | 'lineStart' | 'borderProps' | 'paper';
const number = (key: NumberKey, size: 1 | 2 | 4, most = Infinity): Codec<RawSection> => property<RawSection, NumberKey>(key,
  (value) => (size === 1 ? value.u8() : size === 2 ? value.u16() : value.u32()), (value) => u32(Math.max(0, Math.min(most, value))).slice(0, size));
// Twips: the smallest and the largest page, and how far a margin may go in or out.
const PAGE = [144, LONGEST] as const, MARGIN = [-31665, 31665] as const;

const column = (key: 'columnWidths' | 'columnGaps'): Codec<RawSection> => ({
  read(value, props) {
    const index = value.u8();
    if (index < 45) (props[key] ??= [])[index] = value.i16() / 20;
  },
});

const note = <K extends 'footnotes' | 'endnotes', N extends keyof NoteProps>(
  key: K, name: N, read: (value: number) => NoteProps[N], write: (value: NonNullable<NoteProps[N]>) => number | undefined, size: 1 | 2 = 1,
): Codec<RawSection> => ({
  read(value, props) {
    const result = read(size === 1 ? value.u8() : value.u16());
    if (result !== undefined) props[key] = { ...props[key], [name]: result };
  },
  write(props) {
    const own = props[key]?.[name], number = own === undefined ? undefined : write(own);
    return number === undefined ? undefined : u16(number).slice(0, size);
  },
});
const same = (value: number): number => value;

type Side = 'top' | 'left' | 'bottom' | 'right';
const border = (side: Side, is80: boolean): Codec<RawSection> => ({
  read(value, props) {
    const line = (is80 ? readBorder80 : readBorder)(value);
    props.borders = { ...props.borders, [side]: line };
  },
  write(props, context) {
    const line: BorderLine | undefined = props.borders?.[side];
    return line && (is80 ? writeBorder80 : writeBorder)(line, context, true);
  },
});

const SECTION: Codecs<RawSection> = codecs<RawSection>(
  [0x3000, number('chapterSeparator', 1)],
  [0x3001, number('chapterStyle', 1)],
  [0x3006, flag('unprotected')],
  [0x3009, oneOf('start', choice({ 0: 'continuous', 1: 'nextColumn', 2: 'nextPage', 3: 'evenPage', 4: 'oddPage' }))],
  [0x300a, flag('firstPageDiffers')],
  [0x500b, number('columnCount', 2, 43)],
  [0x900c, measure('columnGap', 20, POSITIVE)],
  [0x3005, flag('equalColumns')],
  [0xf203, column('columnWidths')],
  [0xf204, column('columnGaps')],
  [0x3019, flag('columnLine')],
  [0x300e, oneOf('pageFormat', NUMBER_FORMATS)],
  [0x3011, flag('pageRestart')],
  [0x501c, number('pageStart', 2)],
  [0x7044, number('pageStart', 4, 0x7ffffffe)],
  [0x3013, oneOf('lineRestart', choice({ 0: 'page', 1: 'section', 2: 'continuous' }))],
  [0x5015, number('lineEvery', 2, 100)],
  [0x9016, measure('lineDistance')],
  [0x501b, number('lineStart', 2, 32766)],
  [0xb017, measure('headerDistance', 20, POSITIVE)],
  [0xb018, measure('footerDistance', 20, POSITIVE)],
  [0x301a, oneOf('verticalAlign', choice({ 0: 'top', 1: 'center', 2: 'justify', 3: 'bottom' }))],
  [0x301d, property('landscape', (value) => value.u8() === 2, (on) => [on ? 2 : 1])],
  [0xb01f, measure('width', 20, PAGE)],
  [0xb020, measure('height', 20, PAGE)],
  [0xb021, measure('marginLeft', 20, POSITIVE)],
  [0xb022, measure('marginRight', 20, POSITIVE)],
  [0x9023, measure('marginTop', 20, MARGIN)],
  [0x9024, measure('marginBottom', 20, MARGIN)],
  [0xb025, measure('gutter', 20, POSITIVE)],
  [0x5026, number('paper', 2)],
  [0x3228, flag('rtl')],
  [0x322a, property('gutterSide', (value) => (value.u8() ? 'right' : undefined), (side) => (side === 'right' ? [1] : undefined))],
  [0x702b, border('top', true)],
  [0x702c, border('left', true)],
  [0x702d, border('bottom', true)],
  [0x702e, border('right', true)],
  [0xd234, border('top', false)],
  [0xd235, border('left', false)],
  [0xd236, border('bottom', false)],
  [0xd237, border('right', false)],
  [0x522f, number('borderProps', 2)],
  [0x5032, oneOf('gridType', choice({ 0: 'none', 1: 'linesAndCharacters', 2: 'lines', 3: 'snapToCharacters' }), 2)],
  [0x9031, measure('gridPitch', 20, [1, LONGEST])],
  [0x7030, property('gridSpace', (value) => value.i32() / 4096, (space) => u32(Math.max(-670925, Math.min(6488064, Math.round(space * 4096)))))],
  [0x5033, oneOf('direction', TEXT_FLOWS, 2)],
  [0x303b, note('footnotes', 'position', (value) => ({ 1: 'pageBottom', 2: 'beneathText' } as const)[value], (position) => (position === 'beneathText' ? 2 : 1))],
  [0x303c, note('footnotes', 'restart', NOTE_RESTARTS.read, NOTE_RESTARTS.write)],
  [0x503f, note('footnotes', 'start', same, (start) => Math.min(16383, start), 2)],
  [0x5040, note('footnotes', 'format', NUMBER_FORMATS.read, NUMBER_FORMATS.write, 2)],
  [0x303e, note('endnotes', 'restart', NOTE_RESTARTS.read, NOTE_RESTARTS.write)],
  [0x5041, note('endnotes', 'start', same, (start) => Math.min(16383, start), 2)],
  [0x5042, note('endnotes', 'format', NUMBER_FORMATS.read, NUMBER_FORMATS.write, 2)],
);

const WALL = 0x3239, CHANGE = 0xd243;

// `defaults`: where an old document says so in its settings, the size of the page is not Word's.
export function readSection(prls: readonly Prl[], context: ReadContext, defaults: SectionProps = DEFAULT_SECTION): SectionProps {
  const { before, change } = changesOf(prls, WALL, [CHANGE]), formatChange = change && readChange(change, context);
  const props = apply(prls, context, defaults);
  return formatChange ? { ...props, formatChange: { ...formatChange, before: apply(before, context, defaults) } } : props;
}

const DISPLAYS = ['all', 'first', 'notFirst'] as const;

function apply(prls: readonly Prl[], context: ReadContext, defaults: SectionProps): SectionProps {
  const raw: RawSection = { ...defaults };
  applyPrls(prls, SECTION, raw, context);
  const {
    columnCount = 0, columnGap = 36, columnLine, equalColumns = true, columnWidths, columnGaps, pageRestart, pageStart = 0, pageFormat, chapterStyle,
    chapterSeparator = 0, lineEvery, lineDistance, lineRestart, lineStart, gridType = 'none', gridPitch, gridSpace, borderProps = 0, unprotected,
    borders, landscape, gutter, paper, ...props
  } = raw;
  const count = Math.min(45, columnCount + 1);
  const pageNumbers = {
    ...(pageRestart && { start: pageStart }), ...(pageFormat && pageFormat !== 'decimal' && { format: pageFormat }),
    ...(chapterStyle && { chapterStyle, chapterSeparator: SEPARATORS[chapterSeparator] ?? 'hyphen' }),
  };
  const hasBorder = borders && Object.values(borders).some((line) => typeof line === 'object' && line.style !== 'none');
  return {
    ...props,
    ...(landscape && { landscape }), ...(gutter && { gutter }), ...(paper && { paper }),
    ...((count > 1 || columnLine) && {
      columns: {
        count, gap: columnGap, ...(columnLine && { separator: true }),
        ...(!equalColumns && columnWidths && { widths: Array.from({ length: count }, (_, i) => ({ width: columnWidths[i] ?? 0, gap: columnGaps?.[i] ?? 0 })) }),
      },
    }),
    ...(Object.keys(pageNumbers).length > 0 && { pageNumbers }),
    ...(lineEvery && {
      lineNumbers: { every: lineEvery, restart: lineRestart ?? 'page', ...(lineStart && { start: lineStart }), ...(lineDistance && lineDistance > 0 && { distance: lineDistance }) }, // Word writes 0x8001 where it is to choose
    }),
    ...((gridType !== 'none' || gridPitch || gridSpace) && {
      grid: { ...(gridType !== 'none' && { type: gridType }), ...(gridPitch && { linePitch: gridPitch }), ...(gridSpace && { characterSpace: gridSpace }) },
    }),
    ...(hasBorder && {
      borders: {
        ...borders, offsetFrom: (borderProps >> 5) & 1 ? 'page' : 'text',
        ...((borderProps & 7) > 0 && { display: DISPLAYS[borderProps & 7] ?? 'all' }), ...(((borderProps >> 3) & 3) === 1 && { behind: true }),
      },
    }),
    ...(unprotected && { formProtected: false }),
  };
}

export function writeSection(to: Bytes, props: SectionProps, context: WriteContext): void {
  const { formatChange, ...now } = props;
  writeProps(to, rawSection(now), SECTION, context);
  if (now.columns?.widths) writeColumns(to, now.columns);
  if (!formatChange) return;
  // What it was could stand before a wall, but LibreOffice takes the first of two for what is, and Word says only this much.
  context.lost('What sections were like before a tracked change');
  writePrl(to, CHANGE, writeChange(formatChange, context));
}

// Every unequal column needs a width of at least 718 twips (§2.9.242). RTF files use narrower columns as spacers.
// Preserve the following column's position where possible, using its preceding gap before moving it to the right.
function writeColumns(to: Bytes, { count, gap, widths }: NonNullable<SectionProps['columns']>): void {
  const minimum = 718, twips = (value: number): number => Math.max(0, Math.min(LONGEST, Math.round(value * 20)));
  const size = Math.max(1, Math.min(44, count));
  const columns = Array.from({ length: size }, (_, i) => ({
    width: twips(widths?.[i]?.width ?? 0), gap: i + 1 < size ? twips(widths?.[i]?.gap ?? gap) : 0,
  }));
  const total = columns.reduce((n, column) => n + column.width + column.gap, 0);
  let requested = 0, left = 0;
  columns.forEach(({ width, gap }, i) => {
    const latest = total - (columns.length - i - 1) * minimum;
    requested += width;
    const right = Math.max(left + minimum, Math.min(requested, latest));
    requested += gap;
    const next = Math.max(right, Math.min(requested, latest));
    writePrl(to, 0xf203, [i, ...i16(right - left)]);
    if (i + 1 < columns.length) writePrl(to, 0xf204, [i, ...i16(next - right)]);
    left = next;
  });
}

function rawSection(props: SectionProps): RawSection {
  const { columns, pageNumbers, lineNumbers, grid, borders, formProtected } = props;
  const start = pageNumbers?.start;
  return {
    ...props,
    ...(columns && { columnCount: columns.count - 1, columnGap: columns.gap, columnLine: columns.separator === true, equalColumns: !columns.widths }),
    ...(pageNumbers && { ...(start !== undefined && { pageRestart: true, pageStart: start }), pageFormat: pageNumbers.format ?? 'decimal' }),
    ...(pageNumbers?.chapterStyle && { chapterStyle: pageNumbers.chapterStyle, chapterSeparator: Math.max(0, SEPARATORS.indexOf(pageNumbers.chapterSeparator ?? 'hyphen')) }),
    ...(lineNumbers && { lineEvery: lineNumbers.every, lineRestart: lineNumbers.restart ?? 'page', lineStart: lineNumbers.start ?? 0, lineDistance: lineNumbers.distance ?? 0 }),
    // Word has no grid that does not say how high its lines are. That comes from damaged files, and is none in ours either.
    ...(grid && { gridType: (grid.linePitch && grid.type) || 'none', ...(grid.linePitch !== undefined && { gridPitch: grid.linePitch }), ...(grid.characterSpace && { gridSpace: grid.characterSpace }) }),
    ...(borders && { borderProps: DISPLAYS.indexOf(borders.display ?? 'all') | (borders.behind ? 8 : 0) | (borders.offsetFrom === 'page' ? 32 : 0) }),
    ...(formProtected === false && { unprotected: true }),
  };
}
