// Where a cell comes from. What a shape does not say, its master's shape does; what that does not say comes from the
// styles for lines, fills and text, each style from the one it is based on, and at last from the first of them all.
import { entryOf } from '../../core/entries.ts';
import { placeOf, type CellPlace } from '../formula/parse.ts';
import { INHERITED, type Cell, type Cells, type Row, type Section, type Sheet, type StyleSheet } from '../model.ts';

type Kind = 'lineStyle' | 'fillStyle' | 'textStyle';

const words = (list: string): readonly string[] => list.split(' ');
const LINE = words('LineWeight LineColor LinePattern Rounding BeginArrow EndArrow BeginArrowSize EndArrowSize LineCap LineColorTrans CompoundType LineGradientDir LineGradientAngle '
  + 'LineGradientEnabled SketchLineWeight SketchLineChange SketchFillChange SketchEnabled SketchSeed SketchAmount');
const TEXT = words('LeftMargin RightMargin TopMargin BottomMargin VerticalAlign TextBkgnd TextBkgndTrans DefaultTabStop TextDirection');
// Even the line and font Quick Style selectors belong to the fill category.
const ENABLED = { lineStyle: 'EnableLineProps', fillStyle: 'EnableFillProps', textStyle: 'EnableTextProps' } as const;
// All others are of fills: colors, patterns, shadows and other effects.
const KINDS: ReadonlyMap<string, Kind> = new Map([...LINE.map((name) => [name, 'lineStyle'] as const), ...TEXT.map((name) => [name, 'textStyle'] as const)]);
const SECTIONS: Readonly<Record<string, Kind>> = { Character: 'textStyle', Paragraph: 'textStyle', Tabs: 'textStyle', FillGradient: 'fillStyle', LineGradient: 'lineStyle' };
// Rows of these say how letters look. A row that only the shape has takes the rest from the first one below it.
const LETTERS: ReadonlySet<string> = new Set(['Character', 'Paragraph']);

export const styleKind = ({ section, cell }: Pick<CellPlace, 'section' | 'cell'>): Kind | undefined => (section === undefined ? KINDS.get(cell) ?? 'fillStyle' : entryOf(SECTIONS, section));

export interface Found {
  readonly cell: Cell;                     // the nearest there is
  readonly formula?: string;               // the first that is more than 'the one below'
  readonly level: number;                  // where that formula stands: 0 in the shape itself, 1 in its master, and further on in that one's; -1 in a style
  readonly own: boolean;                   // the cell stands in the shape itself, wherever its formula does
}

// A shape and those that it is a copy of, the nearest first.
export type Levels = readonly Sheet[];

export type Styles = ReadonlyMap<string, StyleSheet>;

function sectionIn({ sections }: Sheet, name: string): Section | undefined { return entryOf(sections, name); }

// A reference may use a translated name, or all capitals even for a mixed-case
// universal name. Keep the stored key when editing through one of these aliases.
const byName = new WeakMap<Section, ReadonlyMap<string, string>>();
function aliasOf(section: Section, key: string): string | undefined {
  let names = byName.get(section);
  if (!names) {
    const all = new Map<string, string>();
    const add = (name: string | undefined, id: string): void => {
      const lower = name?.toLowerCase();
      if (lower !== undefined && !all.has(lower)) all.set(lower, id);
    };
    const keys = Object.keys(section.rows);
    for (const id of keys) {
      if (!/^\d+$/.test(id)) add(id, id);
      add(entryOf(section.rows, id)!.name, id);
    }
    for (const id of keys) add(entryOf(section.rows, id)!.localName, id);
    byName.set(section, names = all);
  }
  const named = names.get(key.toLowerCase());
  if (named) return named;
  const number = /^Row_(\d+)$/i.exec(key)?.[1], id = number === undefined ? undefined : String(Number(number) - 1);
  return id !== undefined && entryOf(section.rows, id) ? id : undefined;
}

function rowIn(section: Section, key: string): Row | undefined {
  const exact = entryOf(section.rows, key);
  if (exact) return exact;
  const id = aliasOf(section, key);
  return id === undefined ? undefined : entryOf(section.rows, id);
}

const folded = new WeakMap<Cells, ReadonlyMap<string, string>>();
function cellKey(cells: Cells, name: string): string | undefined {
  if (entryOf(cells, name)) return name;
  let keys = folded.get(cells);
  if (!keys) {
    const lower = new Map<string, string>();
    for (const key of Object.keys(cells)) if (!lower.has(key.toLowerCase())) lower.set(key.toLowerCase(), key);
    folded.set(cells, keys = lower);
  }
  return keys.get(name.toLowerCase());
}

const styledNames = new WeakMap<Styles, ReadonlyMap<string, string>>();
function fromStyles(styles: Styles, section: string | undefined, cell: string): string | undefined {
  let names = styledNames.get(styles);
  if (!names) {
    const all = new Map<string, string>();
    const add = (name: string, cells: Cells): void => {
      for (const key of Object.keys(cells)) all.set(name + '.' + key.toLowerCase(), key);
    };
    for (const sheet of styles.values()) {
      add('', sheet.cells);
      for (const [name, one] of Object.entries(sheet.sections)) {
        if (one.cells) add(name, one.cells);
        for (const row of Object.values(one.rows)) add(name, row.cells);
      }
    }
    styledNames.set(styles, names = all);
  }
  return names.get((section ?? '') + '.' + cell.toLowerCase());
}

// On a write or when a formula used different capitalization. Frequent reads
// of Width and other exact names go straight through the sheet's value cache.
export function addressIn(levels: Levels, styles: Styles, place: CellPlace): CellPlace {
  const { section: name, row, cell } = place;
  let key: string | undefined;
  for (const sheet of levels) {
    const section = name === undefined ? undefined : sectionIn(sheet, name);
    if (section?.deleted) break;
    const id = section && row !== undefined && !entryOf(section.rows, row) ? aliasOf(section, row) : row;
    const one = section && id !== undefined ? entryOf(section.rows, id) : undefined;
    if (one) key ??= id;
    if (one?.deleted) break;
    const cells = name === undefined ? sheet.cells : row === undefined ? section?.cells : one?.cells;
    const found = cells && cellKey(cells, cell);
    if (found !== undefined) return found === cell && key === row ? place : placeOf(found, name, key ?? row);
  }
  const found = fromStyles(styles, name, cell) ?? cell;
  return found === cell && (key === undefined || key === row) ? place : placeOf(found, name, key ?? row);
}

type Looked = Cell | 'gone' | undefined;

function cellIn(sheet: Sheet, { section: name, row: key, cell }: CellPlace, orFirst: boolean): Looked {
  if (name === undefined) return entryOf(sheet.cells, cell);
  const section = sectionIn(sheet, name);
  if (!section) return undefined;
  if (section.deleted) return 'gone';
  if (key === undefined) return entryOf(section.cells, cell);
  const row = rowIn(section, key) ?? (orFirst ? entryOf(section.rows, '0') : undefined);
  return row?.deleted ? 'gone' : entryOf(row?.cells, cell);
}

// Whose styles count. One that a copy names itself was given to it, and is stronger than what its master says of these
// cells; but files also name those that the master has anyway.
function ownStyle(levels: Levels, kind: Kind): string | undefined {
  const own = levels[0]?.[kind];
  return own !== undefined && levels.length > 1 && styleOf(levels, kind, 1) !== own ? own : undefined;
}
function styleOf(levels: Levels, kind: Kind, from = 0): string | undefined {
  for (let i = from; i < levels.length; i++) {
    const style = levels[i]![kind];
    if (style !== undefined) return style;
  }
  return undefined;
}

const DEEPEST = 100;                       // styles that are based on one another

// Gradient rows, unlike most shape rows, can come from an entire style
// section. Keep precisely the order used for their individual cells.
export function gradientLevels(levels: Levels, styles: Styles, kind: 'fillStyle' | 'lineStyle'): Levels {
  const first = styleOf(levels, kind);
  if (first === undefined) return levels;
  const chain: Sheet[] = [];
  for (let id: string | undefined = first, deep = 0; id !== undefined && deep < DEEPEST; deep++) {
    const style = styles.get(id);
    if (!style) break;
    if (style.cells[ENABLED[kind]]?.value !== 0) chain.push(style);
    if (style[kind] === id) break;
    id = style[kind];
  }
  return ownStyle(levels, kind) === undefined ? [...levels, ...chain] : [levels[0]!, ...chain, ...levels.slice(1)];
}

export function findCell(levels: Levels, styles: Styles, place: CellPlace): Found | undefined {
  const first = levels[0] && cellIn(levels[0], place, false);
  if (first === 'gone') return undefined;
  if (first && first.formula !== INHERITED) {
    return first.formula === undefined ? { cell: first, level: 0, own: true } : { cell: first, level: 0, own: true, formula: first.formula };
  }
  return inheritedCell(levels, styles, place, first);
}

function inheritedCell(levels: Levels, styles: Styles, place: CellPlace, first: Cell | undefined): Found | undefined {
  let cell = first;
  const own = first !== undefined;
  const kind = styleKind(place), letters = place.section !== undefined && LETTERS.has(place.section);
  // Returns what was found once it is all: a value of its own, or a formula.
  const take = (one: Looked, level: number): Found | 'gone' | undefined => {
    if (one === undefined) return undefined;
    if (one === 'gone') return cell ? { cell, level, own } : 'gone';
    cell ??= one;
    if (one.formula === INHERITED) return undefined;
    return one.formula === undefined ? { cell, level, own } : { cell, level, own, formula: one.formula };
  };
  const inStyles = (first: string | undefined): Found | 'gone' | undefined => {
    if (!kind) return undefined;
    const inStyle: CellPlace = letters && place.row !== '0' ? { ...place, row: '0' } : place;
    for (let id = first, deep = 0; id !== undefined && deep < DEEPEST; deep++) {
      const style = styles.get(id), found = style && style.cells[ENABLED[kind]]?.value !== 0 && take(cellIn(style, inStyle, false), -1);
      if (found) return found;
      id = style?.[kind];
    }
    return undefined;
  };

  const chosen = kind && ownStyle(levels, kind);
  let result = chosen === undefined ? undefined : inStyles(chosen);
  for (let level = 1; !result && level < levels.length; level++) result = take(cellIn(levels[level]!, place, letters), level);
  if (!result && kind) result = inStyles(styleOf(levels, kind));
  if (result === 'gone') return undefined;
  return result ?? (cell && { cell, level: 0, own });
}

// Whether there is such a row, with or without the cell.
export function hasRow(levels: Levels, section: string, key: string): boolean {
  for (const sheet of levels) {
    const one = sectionIn(sheet, section), row = one && rowIn(one, key);
    if (one?.deleted || row?.deleted) return false;
    if (row) return true;
  }
  return false;
}

// The keys of the rows that there are in a section, those of the farthest master first: it is in that order that people
// made them. Numbers go by their size.
export function rowKeys(levels: Levels, section: string): string[] {
  const keys = new Map<string, boolean>();
  for (let level = levels.length - 1; level >= 0; level--) {
    const one = sectionIn(levels[level]!, section);
    if (!one) continue;
    if (one.deleted) { keys.clear(); continue; }
    for (const [key, row] of Object.entries(one.rows)) keys.set(key, !row.deleted);
  }
  const kept = [...keys].filter(([, there]) => there).map(([key]) => key);
  return kept.every((key) => /^\d+$/.test(key)) ? kept.sort((a, b) => Number(a) - Number(b)) : kept;
}

// What kind of row it is: LineTo, ArcTo…
export function rowType(levels: Levels, section: string, key: string): string | undefined {
  for (const sheet of levels) {
    const one = sectionIn(sheet, section), type = one && rowIn(one, key)?.type;
    if (type !== undefined) return type;
  }
  return undefined;
}

export function sectionNames(levels: Levels): string[] {
  const names = new Map<string, boolean>();
  for (let level = levels.length - 1; level >= 0; level--) for (const [name, section] of Object.entries(levels[level]!.sections)) names.set(name, !section.deleted);
  return [...names].filter(([, there]) => there).map(([name]) => name);
}
