// Works out a pivot table from its data: which lines its rows and columns are, and the number where two of them meet.
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { PivotCache, PivotDataField, PivotField, PivotFunction, PivotLine, PivotTable, PivotValue, Scalar } from '../model.ts';
import { calculatedField, type CalculateFormula, withCalculatedItems } from './calculated.ts';
import { axesOf, captionOf, settingsOf, USUAL } from './fields.ts';
import { filterTest, firstOf } from './filters.ts';
import type { GroupOptions } from './groups.ts';
import { ItemsOfFields, orderOf } from './items.ts';
import { sharesOf } from './shares.ts';
import type { PivotData } from './source.ts';
import { Total } from './totals.ts';
import { PivotTooLarge, PivotTree, type Level } from './tree.ts';
import { compareItems, itemKey, VALUES } from './values.ts';

export interface PivotContext extends GroupOptions {
  readonly today?: number;                 // for filters such as 'last month'
  readonly calculate?: CalculateFormula;   // for calculated fields and items
}

// A row or a column of the numbers.
export interface Line {
  readonly line: PivotLine;
  readonly node: number;                   // of the tree of its axis
  readonly isEmpty?: boolean;              // a heading without numbers
}
export interface PivotResult {
  readonly rows: readonly Line[];
  readonly columns: readonly Line[];
  value(row: Line, column: Line): Scalar | undefined;
}

const MOST_CELLS = 5_000_000;              // that a table may have: a sheet has room for more, a browser's memory has not

export function computePivot(pivot: PivotTable, cache: PivotCache, given: PivotData, context: PivotContext = {}): PivotResult {
  const { fields } = cache, { calculate } = context;
  const { dataFields = [], pageFields = [], options = {} } = pivot, axes = axesOf(pivot), byLists = options.listOrder !== false;
  const placed = [...axes.rows, ...axes.columns, ...pageFields].filter((field) => field !== VALUES),
    first = new ItemsOfFields(fields, given, context);
  const isOfOthers = dataFields.some(({ field }) => fields[field]?.formula !== undefined),
    measured = isOfOthers ? fields.keys() : dataFields.map(({ field }) => field);
  const data =
    calculate && cache.calculated
      ? withCalculatedItems(given, cache, placed, measured, (field) => first.of(field), calculate)
      : given;
  const { count } = data, items = data === given ? first : new ItemsOfFields(fields, data, context);

  // ---- what is counted ----

  const settings = (field: number): PivotField => settingsOf(pivot, fields, field);
  const isOut = new Uint8Array(count), onAxis = new Set(placed);
  const leaveOut = (codes: Int32Array, isShown: (item: number) => boolean): void => {
    for (let i = 0; i < count; i++) if (!isShown(codes[i]!)) isOut[i] = 1;
  };
  fields.forEach((field, i) => {
    const { selected, filters = [], ...own } = settings(i),
      hidden = onAxis.has(i) || own.sliced ? (own.hidden ?? []) : [],
      one = pageFields.includes(i) ? selected : undefined;
    const tests = filters.flatMap((filter) => filterTest(filter, context) ?? []);
    if (one === undefined && !hidden.length && !tests.length) return;
    const { items: list, codes } = items.of(i),
      out = new Set(hidden.map(itemKey)),
      wanted = one === undefined ? undefined : itemKey(one);
    const shown = list.map((item) => {
      const key = itemKey(item);
      return (
        (wanted === undefined ? !out.has(key) : key === wanted) &&
        tests.every((test) => test(item, () => captionOf(item, settings(i), field, context)))
      );
    });
    leaveOut(codes, (item) => shown[item]!);
  });

  // ---- the items of rows and columns ----

  const levelsOf = (axis: readonly number[]): Level[] => axis.flatMap((field) => (field === VALUES ? [] : [levelOf(field)]));
  const known = new Map<number, Level>();
  const levelOf = (field: number): Level => {
    let level = known.get(field);
    if (!level) {
      const { items: list, codes } = items.of(field),
        own = settings(field),
        order = orderOf(list, own, fields[field], byLists, context),
        rank = new Array<number>(list.length);
      order.forEach((item, place) => { rank[item] = place; });
      const shown = (): number[] => {
        const hidden = new Set((own.hidden ?? []).map(itemKey));
        return list.flatMap((item, i) => (hidden.has(itemKey(item)) ? [] : [i]));
      };
      level = { codes, rank, shown, ...(own.showEmpty && { showsAll: true }) };
      known.set(field, level);
    }
    return level;
  };
  const build = () => {
    const isIn = (record: number): boolean => !isOut[record];
    const rows = new PivotTree(levelsOf(axes.rows), count, isIn), columns = new PivotTree(levelsOf(axes.columns), count, isIn);
    return { rows, columns, totals: new Totals(rows, columns, data, items) };
  };

  let { rows, columns, totals } = build();
  const plain = (row: number, column: number, field: PivotDataField | undefined, summary?: PivotFunction): Scalar | undefined => {
    if (!field) return undefined;
    const { formula } = fields[field.field] ?? {};
    if (formula !== undefined)
      return calculate
        ? calculatedField(formula, fields, (name) => totals.at(row, column, name)?.of('sum'), calculate)
        : undefined;
    return totals.at(row, column, field.field)?.of(summary ?? (field.function as PivotFunction | undefined) ?? 'sum');
  };

  // Those that are among the first by their numbers, or have the right ones. What goes makes the totals of others smaller.
  for (const axis of ['rows', 'columns'] as const) {
    axes[axis].filter((field) => field !== VALUES).forEach((field, depth) => {
      for (const filter of settings(field).filters ?? []) {
        if (filter.data === undefined) continue;
        const tree = axis === 'rows' ? rows : columns, measure = dataFields[filter.data], gone = new Set<number>();
        for (const parent of tree.level(depth)) {
          const children = tree.children[parent]!,
            numbers = children.map((node) => {
              const value = axis === 'rows' ? plain(node, 0, measure) : plain(0, node, measure);
              return typeof value === 'number' ? value : undefined;
            });
          const kept = firstOf(filter, numbers);
          children.forEach((node, i) => { if (!kept[i]) gone.add(node); });
        }
        if (!gone.size) continue;
        for (let record = 0; record < count; record++) {
          for (let node = tree.leaves[record]!; node > 0; node = tree.parents[node]!) if (gone.has(node)) isOut[record] = 1;
        }
        ({ rows, columns, totals } = build());
      }
    });
  }
  // Sorted by their totals. Those that are equal stay as they were in the table: Excel leaves them in no certain order.
  for (const [axis, tree] of [[axes.rows, rows], [axes.columns, columns]] as const) {
    axis.filter((field) => field !== VALUES).forEach((field, depth) => {
      const { sort, sortBy } = settings(field), measure = sortBy === undefined ? undefined : dataFields[sortBy];
      if (!sort || !measure) return;
      const nameOf = (path: readonly PivotValue[]): string => path.map(itemKey).join('\0'), before = new Map<string, number>();
      (axis === axes.rows ? pivot.body?.rows : pivot.body?.columns)?.forEach(({ items: path = [] }, i) => {
        const name = nameOf(path.slice(0, depth + 1));
        if (path.length > depth && !before.has(name)) before.set(name, i);
      });
      const own = axis.filter((one) => one !== VALUES), placeOf = (node: number): number =>
        before.get(nameOf(tree.path(node).map((item, level) => items.of(own[level]!).items[item]!))) ?? Infinity;
      for (const parent of tree.level(depth)) {
        const children = tree.children[parent]!,
          numbers = new Map(children.map((node) => [node, tree === rows ? plain(node, 0, measure) : plain(0, node, measure)]));
        children.sort(
          (a, b) =>
            compareItems(numbers.get(a) ?? 0, numbers.get(b) ?? 0) * (sort === 'descending' ? -1 : 1) ||
            Math.sign(placeOf(a) - placeOf(b)) || 0, // none has a place in a new table
        );
      }
    });
  }

  // ---- lines ----

  const linesOf = (axis: readonly number[], tree: PivotTree, isRows: boolean): Line[] => {
    const most = isRows ? MAX_ROWS : MAX_COLUMNS;
    const names = axis.indexOf(VALUES), own = axis.filter((field) => field !== VALUES), lines: Line[] = [];
    const itemsAt = (node: number): PivotValue[] => tree.path(node).map((item, level) => items.of(own[level]!).items[item]!);
    const line = (node: number, data: number | undefined, more?: Partial<PivotLine>, isEmpty = false): void => {
      const path = itemsAt(node);
      lines.push({
        node,
        line: { ...(path.length && { items: path }), ...more, ...(data !== undefined && { data }) },
        ...(isEmpty && { isEmpty }),
      });
    };
    const emit = (node: number, at: number, data: number | undefined): void => {
      const field = axis[at]!,
        own = field === VALUES ? USUAL : settings(field),
        isLast = at === axis.length - 1,
        isInner = !axis.some((one, i) => i > at && one !== VALUES),
        collapsed = new Set((own.collapsed ?? []).map(itemKey));
      const layout = !isRows ? 'tabular' : field === VALUES ? options.dataLayout : own.layout;
      const several = names > at ? dataFields.map((_, i) => i) : undefined,
        summaries: readonly (PivotFunction | undefined)[] = isInner || field === VALUES ? [] : (own.subtotals ?? [undefined]);
      const isOnTop =
        layout !== 'tabular' && !own.totalsBelow && !several && summaries.length === 1 && summaries[0] === undefined;
      for (const [child, which] of field === VALUES
        ? dataFields.map((_, i) => [node, i] as const)
        : tree.children[node]!.map((one) => [one, data] as const)) {
        const isClosed = field !== VALUES && collapsed.has(itemKey(items.of(field).items[tree.items[child]!]!));
        if (isLast || (isClosed && !several)) line(child, which);
        else {
          if (layout !== 'tabular') line(child, which, undefined, !isOnTop);
          emit(child, at + 1, which);
          if (!isOnTop) {
            for (const summary of summaries)
              for (const i of several ?? [which]) line(child, i, { kind: 'subtotal', ...(summary && { function: summary }) });
          }
        }
        if (own.blankLine && !isInner) lines.push({ node: child, line: { kind: 'blank' }, isEmpty: true });
        if (lines.length > most) throw new PivotTooLarge();
      }
    };
    if (axis.length) emit(0, 0, undefined);
    if (!axis.length) line(0, undefined);
    else if (own.length && (isRows ? options.totalRow : options.totalColumn) !== false) {
      for (const i of names < 0 ? [undefined] : dataFields.map((_, i) => i)) line(0, i, { kind: 'grand' });
    }
    return lines;
  };
  const down = linesOf(axes.rows, rows, true), across = linesOf(axes.columns, columns, false);
  if (down.length * across.length > MOST_CELLS) throw new PivotTooLarge();
  const shares = sharesOf({ axes, trees: { rows, columns }, dataFields, items: (field) => items.of(field).items, plain });
  return {
    rows: down, columns: across,
    value(row, column) {
      if (row.isEmpty || column.isEmpty) return undefined;
      const which = row.line.data ?? column.line.data ?? 0,
        field = dataFields[which],
        summary = row.line.function ?? column.line.function;
      return field?.showAs
        ? shares(field.showAs, row.node, column.node, field, summary)
        : plain(row.node, column.node, field, summary);
    },
  };
}

// The totals of all fields that are asked for, where nodes of rows and columns meet.
class Totals {
  readonly #rows: PivotTree;
  readonly #columns: PivotTree;
  readonly #items: ItemsOfFields;
  readonly #count: number;
  readonly #given: number;
  readonly #known = new Map<number, ReadonlyMap<number, Total>>();

  constructor(rows: PivotTree, columns: PivotTree, { count, given = count }: PivotData, items: ItemsOfFields) {
    this.#rows = rows;
    this.#columns = columns;
    this.#items = items;
    this.#count = count;
    this.#given = given;
  }

  at(row: number, column: number, field: number): Total | undefined {
    let totals = this.#known.get(field);
    if (!totals) this.#known.set(field, (totals = this.#add(field)));
    return totals.get(row * this.#columns.items.length + column);
  }

  #add(field: number): ReadonlyMap<number, Total> {
    const totals = new Map<number, Total>(),
      { values, counts = [] } = this.#items.column(field),
      rows = this.#rows,
      columns = this.#columns,
      width = columns.items.length;
    for (let record = 0; record < this.#count; record++) {
      const leaf = rows.leaves[record]!, value = values[record] ?? null;
      if (leaf < 0) continue;
      for (let row = leaf; row >= 0; row = rows.parents[row]!) {
        for (let column = columns.leaves[record]!; column >= 0; column = columns.parents[column]!) {
          const key = row * width + column;
          let total = totals.get(key);
          if (!total) totals.set(key, (total = new Total()));
          if (record < this.#given) total.add(value);
          else total.addCalculated(value, counts[record - this.#given] ?? 0);
        }
      }
    }
    return totals;
  }
}
