// Writes a sheet as SYLK.
import { parseRgb, resolveColor, type Rgba } from '../../core/color.ts';
import { INDEXED_COLORS } from '../../core/color-names.ts';
import { entryOf } from '../../core/entries.ts';
import { joined } from '../../core/text/joined.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import { formatAt, NORMAL, resolveFormat } from '../format.ts';
import { type CellRange, MAX_COLUMNS } from '../grid.ts';
import { toR1C1 } from '../formula/rewrite.ts';
import type { CellFont, CellFormat, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import { ALIGN, BESIDE, BLACK, COLOR_BASE, TWIPS, USUAL_WIDTH } from './common.ts';
import { encodeText } from './text.ts';

// The place in the usual palette, which is the only one the format has.
function nearestIndex(color: Rgba): number {
  const distances = INDEXED_COLORS.slice(BLACK, BLACK + 56).map((rgb) =>
    parseRgb(rgb).reduce((sum, part, i) => sum + (part - color[i]!) ** 2, 0),
  );
  return BLACK + distances.indexOf(Math.min(...distances));
}

// Formats are few and shared.
function memoized(describe: (format: CellFormat) => string): (format: CellFormat) => string {
  const known = new Map<CellFormat, string>();
  return (format) => {
    let text = known.get(format);
    if (text === undefined) known.set(format, (text = describe(format)));
    return text;
  };
}

// The active sheet, for there is room for one.
export function writeSlk(workbook: Workbook, index = workbook.activeSheet ?? 0): string {
  const sheet = workbook.sheets[index], codes = ['General'], cells: string[] = [];
  const numberIn = (list: string[], one: string): number => {
    const at = list.indexOf(one);
    return at < 0 ? list.push(one) - 1 : at;
  };
  const usual = workbook.styles[NORMAL]?.format.font ?? {},
    context = { theme: workbook.theme.colors, ...(workbook.palette && { palette: workbook.palette }) };
  const usualPlace = usual.color ? nearestIndex(resolveColor(usual.color, context)) : BLACK;
  const describe = ({ font = usual.font, size = usual.size ?? 10, bold, italic, underline, color }: CellFont): string => {
    const letters = [bold && 'B', italic && 'I', underline && underline !== 'none' && 'U'].filter(Boolean).join(''),
      place = color ? nearestIndex(resolveColor(color, context)) : usualPlace;
    return `${encodeText(font?.latin ?? '')};M${Math.round(size * TWIPS)}${letters && `;S${letters}`}${place > BLACK || usualPlace > BLACK ? `;L${place + COLOR_BASE}` : ''}`;
  };
  const fonts = [describe(usual)];
  // Letters can add bold and italic to the usual font, but take neither away
  const named = (font: CellFont): string =>
    describe({ ...font, ...(!usual.bold && { bold: false }), ...(!usual.italic && { italic: false }) });
  const isOwn = (font: CellFont): boolean => named(font) !== named(usual);
  const look = memoized(({ number = 'General', font = {}, align, borders = {}, fill }: CellFormat): string => {
    const horizontal = Object.keys(ALIGN).find((letter) => entryOf(ALIGN, letter) === align?.horizontal) ?? 'G',
      own = isOwn(font) && describe(font),
      { top, bottom, left, right } = borders;
    const letters = [
      font.bold && 'D',
      font.italic && 'I',
      top && 'T',
      bottom && 'B',
      left && 'L',
      right && 'R',
      fill && fill.type === 'pattern' && fill.pattern === 'gray125' && 'S',
      own && `M${numberIn(fonts, own) + 1}`,
    ]
      .filter(Boolean)
      .join('');
    return `;P${numberIn(codes, number)};FG0${horizontal}${letters && `;S${letters}`}`;
  });
  const plain = look({}), rows = [...(sheet?.grid.rows() ?? [])], columns = [...(sheet?.grid.columns() ?? [])];
  // In each column the last array that began there. Excel refuses a file with ordinary values inside an array.
  const arrays: (CellRange | undefined)[] = [];
  let last = -1;
  for (const [row, column, cell] of sheet?.grid.cells() ?? []) {
    const place = (): string => {
      const text = `${row === last ? '' : `;Y${row + 1}`};X${column + 1}`;
      last = row; // only now that it is said: a row can begin with cells of which there is nothing to say
      return text;
    };
    const own = look(formatAt(workbook, sheet!, row, column)),
      around = sheet!.grid.row(row)?.format ?? sheet!.grid.column(column)?.format;
    if (own !== (around ? look(resolveFormat(workbook, around)) : plain)) cells.push(`F${own}${place()}`);
    const { value, formula, array } = cell, text = isRichText(value) ? plainText(value) : value;
    const shown =
      text === undefined
        ? ''
        : typeof text === 'string'
          ? `;K"${encodeText(text)}"`
          : `;K${typeof text === 'object' ? text.error : typeof text === 'boolean' ? String(text).toUpperCase() : text}`;
    let source = '';
    if (formula !== undefined) {
      const range = array && parseRange(array);
      if (range) {
        arrays.length = Math.max(arrays.length, range.right + 1);
        arrays.fill(range, range.left, range.right + 1);
        source = `;R${range.bottom + 1};C${range.right + 1}`;
      }
      source += `;${array === undefined ? 'E' : 'M'}${encodeText(toR1C1(formula, { row, column }))}`;
    } else {
      const range = arrays[column];
      if (range && row <= range.bottom && shown) source = `;I;R${range.top + 1};C${range.left + 1}`;
    }
    if (shown || source) cells.push(`C${place()}${shown}${source}`);
  }
  // The format has no way to say something of many rows or columns at once, but for widths
  const each = (at: number, count: number, record: (number: number) => string): string[] =>
    Array.from({ length: Math.min(count, MAX_COLUMNS) }, (_, i) => record(at + i + 1));
  const heights = rows.flatMap(([at, count, { height, hidden, format }]) =>
    height === undefined && !hidden && !format
      ? []
      : each(
          at, count,
          (row) =>
            `F${format ? look(resolveFormat(workbook, format)) : ''}${hidden ? ';M0' : height === undefined ? '' : `;M${Math.round(height * TWIPS)}`};R${row}`,
        ),
  );
  const widths = columns.flatMap(([at, count, { width, hidden, format }]) => [
    ...(width === undefined && !hidden
      ? []
      : [`F;W${at + 1} ${at + count} ${hidden ? 0 : Math.max(1, Math.round(width! - BESIDE))}`]),
    ...(format ? each(at, count, (column) => `F${look(resolveFormat(workbook, format))};C${column}`) : []),
  ]);
  const { baseColumnWidth, rowHeight } = sheet?.defaults ?? {};
  const usually =
    baseColumnWidth || rowHeight
      ? [`F;P0;DG0G${baseColumnWidth ?? USUAL_WIDTH}${rowHeight ? `;M${Math.round(rowHeight * TWIPS)}` : ''}`]
      : [];
  const used = sheet?.grid.used,
    names = workbook.names
      .filter((name) => !name.hidden && !name.name.startsWith('_xlnm.'))
      .map(({ name, formula }) => `NN;N${encodeText(name)};E${encodeText(toR1C1(formula, { row: 0, column: 0 }))}`);
  const lines = [
    'ID;PWXL;N;E',
    ...codes.map((code) => `P;P${encodeText(code)}`),
    ...fonts.map((font, i) => `P;${i ? 'E' : 'F'}${font}`),
    ...usually,
    ...(used ? [`B;Y${used.bottom + 1};X${used.right + 1};D0 0 ${used.bottom} ${used.right}`] : []),
    `O;V${workbook.calculation.date1904 ? 4 : 0}`,
    ...widths,
    ...heights,
    ...names,
    ...cells,
    'E', '',
  ];
  return joined(lines, '\r\n');
}
