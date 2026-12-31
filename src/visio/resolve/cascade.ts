// Where a cell comes from. What a shape does not say, its master's shape does; what that does not say comes from the
// styles for lines, fills and text, each style from the one it is based on, and at last from the first of them all.
import { entryOf } from '../../core/entries.ts';
import type { CellPlace } from '../formula/parse.ts';
import { INHERITED, type Cell, type Row, type Section, type Sheet, type StyleSheet } from '../model.ts';

type Kind = 'lineStyle' | 'fillStyle' | 'textStyle';

const words = (list: string): readonly string[] => list.split(' ');
const LINE = words('LineWeight LineColor LinePattern Rounding BeginArrow EndArrow BeginArrowSize EndArrowSize LineCap LineColorTrans CompoundType LineGradientDir LineGradientAngle '
  + 'LineGradientEnabled QuickStyleLineColor QuickStyleLineMatrix SketchLineWeight SketchLineChange SketchFillChange SketchEnabled SketchSeed SketchAmount');
const TEXT = words('LeftMargin RightMargin TopMargin BottomMargin VerticalAlign TextBkgnd TextBkgndTrans DefaultTabStop TextDirection QuickStyleFontColor QuickStyleFontMatrix FontSchemeIndex');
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

const byName = new WeakMap<Section, ReadonlyMap<string, Row>>();
function rowIn(section: Section, key: string): Row | undefined {
  const row = entryOf(section.rows, key);
  if (row) return row;
  // Those that have numbers may be called by name as well, and those without a name by their number
  let names = byName.get(section);
  if (!names) {
    const all = new Map<string, Row>();
    for (const other of Object.values(section.rows)) if (other.name !== undefined && !all.has(other.name)) all.set(other.name, other);
    byName.set(section, names = all);
  }
  const named = names.get(key);
  if (named) return named;
  const number = /^Row_(\d+)$/.exec(key)?.[1];
  return number === undefined ? undefined : entryOf(section.rows, String(Number(number) - 1));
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
  return own !== undefined && levels.length > 1 && styleOf(levels.slice(1), kind) !== own ? own : undefined;
}
function styleOf(levels: Levels, kind: Kind): string | undefined {
  for (const sheet of levels) if (sheet[kind] !== undefined) return sheet[kind];
  return undefined;
}

const DEEPEST = 100;                       // styles that are based on one another

export function findCell(levels: Levels, styles: Styles, place: CellPlace): Found | undefined {
  let cell: Cell | undefined, own = false;
  const kind = styleKind(place), letters = place.section !== undefined && LETTERS.has(place.section);
  // Returns what was found once it is all: a value of its own, or a formula.
  const take = (one: Looked, level: number): Found | 'gone' | undefined => {
    if (one === undefined) return undefined;
    if (one === 'gone') return cell ? { cell, level, own } : 'gone';
    if (!cell) [cell, own] = [one, level === 0];
    return one.formula === INHERITED ? undefined : { cell, level, own, ...(one.formula !== undefined && { formula: one.formula }) };
  };
  const inStyles = (first: string | undefined): Found | 'gone' | undefined => {
    if (!kind) return undefined;
    const inStyle: CellPlace = letters && place.row !== '0' ? { ...place, row: '0' } : place;
    for (let id = first, deep = 0; id !== undefined && deep < DEEPEST; deep++) {
      const style = styles.get(id), found = style && take(cellIn(style, inStyle, false), -1);
      if (found) return found;
      id = style?.[kind];
    }
    return undefined;
  };

  const chosen = kind && ownStyle(levels, kind);
  let result = levels[0] && take(cellIn(levels[0], place, false), 0);
  if (!result && chosen !== undefined) result = inStyles(chosen);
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
    const one = sectionIn(sheet, section), type = one && entryOf(one.rows, key)?.type;
    if (type !== undefined) return type;
  }
  return undefined;
}

export function sectionNames(levels: Levels): string[] {
  const names = new Map<string, boolean>();
  for (let level = levels.length - 1; level >= 0; level--) for (const [name, section] of Object.entries(levels[level]!.sections)) names.set(name, !section.deleted);
  return [...names].filter(([, there]) => there).map(([name]) => name);
}
