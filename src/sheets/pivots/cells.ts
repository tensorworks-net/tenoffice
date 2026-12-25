// Puts a pivot table that has been worked out into cells: captions, labels and numbers, by the layout of its fields.
import type { PivotCacheField, PivotField, PivotFunction, PivotLine, PivotTable, PivotValue, Scalar } from '../model.ts';
import type { Line, PivotResult } from './compute.ts';
import { axesOf, captionOf, FUNCTION_NAMES, settingsOf, USUAL } from './fields.ts';
import type { GroupOptions } from './groups.ts';
import { itemKey, VALUES } from './values.ts';

// Words that Excel writes in the language of who refreshes the table.
export interface PivotWords {
  readonly rows: string;
  readonly columns: string;
  readonly data: string;
  readonly total: string;                  // the last column of a table without fields in its columns, in the classic layout
  readonly grandTotal: string;
  readonly subtotals: Readonly<Record<PivotFunction | 'usual', string>>;
  readonly blank: string;
  readonly all: string;
  readonly several: string;
}
export const WORDS: PivotWords = {
  rows: 'Row Labels', columns: 'Column Labels', data: 'Values', total: 'Total', grandTotal: 'Grand Total',
  subtotals: { usual: 'Total', ...FUNCTION_NAMES },
  blank: '(blank)', all: '(All)', several: '(Multiple Items)',
};

export interface PivotCell {
  readonly row: number;                    // from the first one of the table; negative for page fields
  readonly column: number;
  readonly value: Scalar | undefined;
  readonly number?: string;                // format code
  readonly indent?: number;
  readonly isButton?: boolean;             // the caption of a field, with a list to choose from
  readonly isCentered?: boolean;           // a label in a table that merges them
}
export interface PivotShape {
  readonly rows: number;
  readonly columns: number;
  readonly top: number;                    // rows above the numbers
  readonly left: number;                   // columns before them
  readonly pages?: { readonly rows: number; readonly columns: number };
}

const textOf = (value: Exclude<PivotValue, number | null>): string =>
  (typeof value === 'object' ? value.error : typeof value === 'boolean' ? String(value).toUpperCase() : value);

const NO_PAGES = { rows: 0, columns: 0 };

// What Excel shows of a table that nothing was put into yet.
const NOTHING_YET = { rows: 18, columns: 3, top: 1, left: 0 };

// How much room there is for captions and labels.
export function shapeOf(
  pivot: PivotTable, fields: readonly PivotCacheField[],
  lines: { readonly rows: number; readonly columns: number },
): PivotShape {
  const { rows, columns } = axesOf(pivot),
    { dataFields = [], pageFields = [], options = {} } = pivot,
    { classic = false, valuesRow = false } = options,
    isOnlyData = columns.length === 1 && columns[0] === VALUES;
  const left = rows.length
    ? labelColumns(pivot, fields).at(-1)! + 1
    : dataFields.length && ((columns.length && !isOnlyData) || classic)
      ? 1
      : 0;
  const top = isOnlyData
    ? classic || valuesRow
      ? 2
      : 1
    : !columns.length && rows.length > 0 && dataFields.length === 1
      ? classic
        ? 2
        : 1
      : columns.length + 1;
  const count = pageFields.length,
    wrap = options.pageWrap || Math.max(1, count),
    long = Math.min(count, wrap),
    across = Math.ceil(count / wrap);
  if (!rows.length && !columns.length && !dataFields.length)
    return { ...NOTHING_YET, ...(count > 0 && { pages: { rows: long, columns: across } }) };
  return {
    top, left,
    rows: top + (dataFields.length || rows.length ? lines.rows : 0),
    columns: left + (dataFields.length || columns.length ? lines.columns : 0),
    ...(count > 0 && { pages: options.pagesAcross ? { rows: across, columns: long } : { rows: long, columns: across } }),
  };
}

export const layoutOf = (
  pivot: PivotTable, fields: readonly PivotCacheField[], field: number,
): 'outline' | 'tabular' | undefined => (field === VALUES ? pivot.options?.dataLayout : settingsOf(pivot, fields, field).layout);

// The column that each field of the rows has its items in: under each other in the compact layout, else beside each other.
export function labelColumns(pivot: PivotTable, fields: readonly PivotCacheField[]): number[] {
  let column = 0;
  return axesOf(pivot).rows.map((field, i, { [i - 1]: before }) =>
    before === undefined || layoutOf(pivot, fields, before) === undefined ? column : ++column,
  );
}

export function layPivot(
  pivot: PivotTable, fields: readonly PivotCacheField[], result: PivotResult,
  words: PivotWords = WORDS,
  context: GroupOptions = {},
): { readonly shape: PivotShape; readonly cells: readonly PivotCell[] } {
  const { dataFields = [], pageFields = [], options = {} } = pivot,
    { rows, columns } = axesOf(pivot),
    shape = shapeOf(pivot, fields, { rows: result.rows.length, columns: result.columns.length });
  const { top, left } = shape,
    cells: PivotCell[] = [],
    hasHeaders = options.headers !== false,
    at = labelColumns(pivot, fields);
  const settings = (field: number): PivotField => (field === VALUES ? USUAL : settingsOf(pivot, fields, field));
  const put = (
    row: number, column: number, value: Scalar | undefined,
    more?: Omit<PivotCell, 'row' | 'column' | 'value'>,
  ): void => {
    cells.push({ row, column, value, ...more });
  };
  const nameOf = (field: number): string =>
    field === VALUES ? (options.dataCaption ?? words.data) : (settings(field).caption ?? fields[field]?.name ?? '');
  const dataName = (which: number | undefined): string =>
    dataFields[which ?? 0]?.name ?? fields[dataFields[which ?? 0]?.field ?? -1]?.name ?? '';
  const captions = new Map<number, ReadonlyMap<string, string>>();
  const captionIn = (field: number, item: PivotValue): string | undefined => {
    let own = captions.get(field);
    if (!own)
      captions.set(field, (own = new Map(settings(field).captions?.map(([value, caption]) => [itemKey(value), caption]))));
    return own.get(itemKey(item));
  };
  // Numbers and dates stay what they are, with a format; all else is text.
  const shown = (field: number, item: PivotValue): Scalar =>
    captionIn(field, item) ?? (item === null ? words.blank : typeof item === 'number' ? item : textOf(item));
  const wordFor = (field: number, item: PivotValue): string =>
    captionIn(field, item) ??
    (item === null
      ? words.blank
      : captionOf(
          item, USUAL,
          {
            name: '',
            ...(codeOf(field) !== undefined && { number: codeOf(field)! }),
            ...(fields[field]?.dates && { dates: true }),
          },
          context,
        ));
  const codeOf = (field: number): string | undefined =>
    field === VALUES ? undefined : (settings(field).number ?? (fields[field]?.dates ? fields[field].number : undefined));

  // ---- captions ----

  const isOnlyData = columns.length === 1 && columns[0] === VALUES,
    hasColumns = columns.length > 0 && !(isOnlyData && top === 1);
  if (dataFields.length === 1 && !rows.length && left > 0) {
    put(options.classic ? 0 : top, 0, dataName(0));
    if (options.classic) put(top, 0, words.total);
    if (options.classic && !columns.length) put(0, 1, words.total);
  } else if (dataFields.length === 1 && (hasColumns || top === 2)) put(0, 0, dataName(0), { isButton: true });
  else if (dataFields.length === 1 && !columns.length) put(0, left, dataName(0));
  if (hasColumns && hasHeaders && columns.length) {
    if (
      columns.every((field) => layoutOf(pivot, fields, field) === undefined && field !== VALUES) ||
      (layoutOf(pivot, fields, columns[0]!) === undefined && !options.classic)
    )
      put(0, left, options.columnCaption ?? words.columns, { isButton: true });
    else
      columns.forEach((field, i) => {
        if (i === 0 || i < shape.columns - left) put(0, left + i, nameOf(field), { isButton: true });
      });
  }
  if (hasHeaders) {
    rows.forEach((field, i) => {
      if (i && at[i] === at[i - 1]) return;
      put(top - 1, at[i]!, layoutOf(pivot, fields, field) === undefined ? (options.rowCaption ?? words.rows) : nameOf(field), {
        isButton: true,
      });
    });
  }
  if (!columns.length && options.classic && rows.length && dataFields.length) put(top - 1, left, words.total);

  // ---- labels ----

  // What a line says of itself, for each level of its axis.
  const labels = (
    axis: readonly number[], lines: readonly Line[],
    write: (line: number, level: number, value: Scalar, code?: string) => void,
  ): void => {
    const names = axis.indexOf(VALUES);
    let before: readonly string[] = [];
    lines.forEach(({ line }, i) => {
      const { items = [], kind, data } = line;
      if (kind === 'blank' || !axis.length) {
        if (kind) before = [];
        return;
      }
      if (kind === 'grand') {
        write(i, 0, names >= 0 ? `${words.subtotals.usual} ${dataName(data)}` : (options.totalCaption ?? words.grandTotal));
        return;
      }
      const path = [...items.map(itemKey)],
        own = [...items.keys()].map((level) => axis.filter((field) => field !== VALUES)[level]!);
      if (names >= 0 && names <= items.length && data !== undefined && kind === undefined) {
        path.splice(names, 0, `#${data}`);
        own.splice(names, 0, VALUES);
      }
      if (kind === 'subtotal') {
        const field = own.at(-1)!,
          level = axis.indexOf(field),
          text = wordFor(field, items.at(-1)!),
          isBelow = names > level;
        write(
          i, level,
          isBelow
            ? `${text} ${dataName(data)}`
            : (settings(field).subtotalCaption ?? `${text} ${words.subtotals[line.function ?? 'usual']}`),
        );
        if (names >= 0 && names < level) path.splice(names, 0, `#${data}`);
        before = path;
        return;
      }
      path.forEach((key, level) => {
        const field = own[level]!,
          isRepeated = path.slice(0, level + 1).every((one, j) => one === before[j]);
        if (isRepeated && !settings(field).repeat) return;
        if (field === VALUES) write(i, level, dataName(data));
        else write(i, level, shown(field, items[level - (names >= 0 && names < level ? 1 : 0)]!), codeOf(field));
      });
      before = path;
    });
  };
  const centered = options.merged && { isCentered: true };
  labels(rows, result.rows, (line, level, value, number) => {
    const indent = level - at.indexOf(at[level]!);
    put(top + line, at[level]!, value, {
      ...centered,
      ...(number && typeof value === 'number' && { number }),
      ...(layoutOf(pivot, fields, rows[level]!) === undefined && { indent: indent * (options.indent ?? 1) }),
    });
  });
  if (isOnlyData && top === 1) result.columns.forEach(({ line }, i) => put(0, left + i, dataName(line.data)));
  else
    labels(columns, result.columns, (line, level, value, number) =>
      put(1 + level, left + line, value, { ...centered, ...(number && typeof value === 'number' && { number }) }),
    );

  // ---- numbers ----

  if (dataFields.length) {
    result.rows.forEach((row, i) =>
      result.columns.forEach((column, j) => {
        const value = result.value(row, column),
          number = dataFields[row.line.data ?? column.line.data ?? 0]?.number,
          isNumber = !row.isEmpty && !column.isEmpty;
        const text =
          value === undefined
            ? isNumber
              ? options.empty
              : undefined
            : typeof value === 'object'
              ? (options.error ?? value)
              : value;
        put(
          top + i,
          left + j,
          typeof text === 'string' && text !== '' && Number.isFinite(Number(text)) ? Number(text) : text,
          number ? { number } : undefined,
        );
      }),
    );
  }

  // ---- filters above ----

  const { rows: pageRows } = shape.pages ?? NO_PAGES;
  pageFields.forEach((field, i) => {
    const { selected, hidden = [] } = settings(field),
      wrap = options.pageWrap || pageFields.length,
      [line, stretch] = [i % wrap, Math.floor(i / wrap)],
      [row, column] = options.pagesAcross ? [stretch, line] : [line, stretch];
    put(row - pageRows - 1, column * 3, nameOf(field), { isButton: true });
    const item = selected === undefined ? undefined : asInData(selected, fields[field]?.items);
    const value = item !== undefined ? shown(field, item) : hidden.length ? words.several : words.all,
      number = typeof value === 'number' ? codeOf(field) : undefined;
    put(row - pageRows - 1, column * 3 + 1, value, number ? { number } : undefined);
  });
  return { shape, cells };
}

// Settings may spell an item otherwise than the data.
const asInData = (value: PivotValue, items: readonly PivotValue[] = []): PivotValue =>
  items.find((item) => itemKey(item) === itemKey(value)) ?? value;

// The words in a table as it is now, whatever the language: it is laid out with marks for them, to see what stands there.
export function wordsOf(
  pivot: PivotTable, fields: readonly PivotCacheField[],
  textAt: (row: number, column: number) => string | undefined,
  usual: PivotWords = WORDS,
  context: GroupOptions = {},
): PivotWords {
  const { body } = pivot;
  if (!body) return usual;
  const mark = (path: string): string => `\uE000${path}\uE001`,
    marked = {
      ...Object.fromEntries(Object.keys(usual).map((name) => [name, mark(name)])),
      subtotals: Object.fromEntries(Object.keys(usual.subtotals).map((name) => [name, mark(`subtotals.${name}`)])),
    } as unknown as PivotWords;
  const lines = (list: readonly PivotLine[]): Line[] => list.map((line) => ({ line, node: 0 }));
  const { shape, cells } = layPivot(
    pivot, fields,
    { rows: lines(body.rows), columns: lines(body.columns), value: () => undefined },
    marked, context,
  );
  if (shape.top !== body.top || shape.left !== body.left) return usual;
  const found = new Map<string, string>();
  for (const { row, column, value } of cells) {
    const [, before = '', name, after = ''] =
        typeof value === 'string' ? (/^([^\uE000]*)\uE000([\w.]+)\uE001([^\uE000]*)$/s.exec(value) ?? []) : [],
      text = name && !found.has(name) ? textAt(row, column) : undefined;
    if (name && text && text.length > before.length + after.length && text.startsWith(before) && text.endsWith(after))
      found.set(name, text.slice(before.length, text.length - after.length));
  }
  const word = (name: string, other: string): string => found.get(name) ?? other;
  return {
    rows: word('rows', usual.rows),
    columns: word('columns', usual.columns),
    data: word('data', usual.data),
    total: word('total', usual.total),
    grandTotal: word('grandTotal', usual.grandTotal),
    blank: word('blank', usual.blank),
    all: word('all', usual.all),
    several: word('several', usual.several),
    subtotals: Object.fromEntries(
      Object.entries(usual.subtotals).map(([name, other]) => [name, word(`subtotals.${name}`, other)]),
    ) as PivotWords['subtotals'],
  };
}
