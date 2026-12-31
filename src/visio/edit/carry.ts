// Shapes from one drawing in another, or on another page of the same: the masters, styles, pictures and layers that they
// need come along, and those that are there already are used.
import type { Media } from '../../core/document/document.ts';
import type { Path } from '../../core/document/op.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { addMedia } from '../../core/drawing/edit/media.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { Cells, Contents, Master, Row, Sheet, StyleSheet, VisioDocument, VisioShape } from '../model.ts';
import { placeOf } from '../formula/parse.ts';
import { lockedLayers } from '../resolve/pages.ts';
import { PATTERN_CELLS, patternIn, type PatternCell } from '../resolve/patterns.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { contentsAt } from './context.ts';
import { everyShape } from './refs.ts';

const APART = 4096;
export const freshId = (taken: readonly { readonly id: string }[], reserved = 0): string => String(taken.reduce((most, { id }) => Math.max(most, Number(id) || 0), reserved) + 1 + crypto.getRandomValues(new Uint32Array(1))[0]! % APART);

// A name that none of them has: the number at its end is counted on.
export function freeName(taken: readonly { readonly name: string; readonly universalName?: string }[], wanted: string): string {
  const names = new Set(taken.flatMap(({ name, universalName }) => [name, universalName ?? name])), stem = wanted.replace(/-\d+$/, '');
  if (!names.has(wanted)) return wanted;
  for (let number = 2; ; number++) if (!names.has(`${stem}-${number}`)) return `${stem}-${number}`;
}

// A shape can name another master in a cell, even if it isn't itself a copy of a master.
function forPatterns(masters: readonly Master[], sheet: Sheet, take: (master: Master, cell: PatternCell, formula: string) => void): void {
  for (const key of PATTERN_CELLS) {
    const formula = sheet.cells[key]?.formula;
    if (!formula || !/USE/i.test(formula)) continue;
    const used = patternIn(masters, key, formula);
    if (used) take(used, key, formula);
  }
}

// USE resolves names without regard to case. Reserve a name before visiting any
// dependencies, since the pattern and its style can refer to one another.
function reserve(names: Set<string>, name: string): string {
  let next = name;
  for (let i = 2; names.has(next.toLowerCase()); i++) next = name + '-' + i;
  names.add(next.toLowerCase());
  return next;
}

const namesOf = (list: readonly { readonly name: string; readonly universalName?: string }[]): Set<string> =>
  new Set(list.flatMap(({ name, universalName }) => [name.toLowerCase(), (universalName ?? name).toLowerCase()]));

export class Carrier {
  readonly #draft: Draft<VisioDocument>;
  readonly #from: VisioDocument;
  readonly #styles = new Map<string, string>();
  readonly #masters = new Map<string, string>();
  readonly #media = new Map<string, string>();
  readonly #patternNames = new Map<string, string>();
  #names?: Set<string>;
  #lastMaster = 0;
  #lastStyle = 0;
  #stylesWithPatterns?: Set<string>;

  // Built-in styles usually coincide by name alone. If a style brings a pattern
  // across, reusing a namesake from another drawing can silently remove that pattern.
  #hasPattern(style: StyleSheet): boolean {
    if (!this.#stylesWithPatterns) {
      const used = new Set<string>(), { masters, styles } = this.#from;
      if (masters.some((master) => Number(master.attributes?.['PatternFlags']) & 7)) {
        const derived = new Map<string, string[]>();
        for (const one of styles) {
          forPatterns(masters, one, () => used.add(one.id));
          for (const parent of [one.lineStyle, one.fillStyle]) if (parent !== undefined) {
            if (!derived.has(parent)) derived.set(parent, []);
            derived.get(parent)!.push(one.id);
          }
        }
        for (const id of used) for (const child of derived.get(id) ?? []) used.add(child);
      }
      this.#stylesWithPatterns = used;
    }
    return this.#stylesWithPatterns.has(style.id);
  }

  constructor(draft: Draft<VisioDocument>, from: VisioDocument) { this.#draft = draft; this.#from = from; }

  get #isSame(): boolean { return this.#from.styles === this.#draft.document.styles && this.#from.masters === this.#draft.document.masters && this.#from.media === this.#draft.document.media; }

  // By its name, for that is how people know a style, and drawings of the same kind have the same.
  style(id: string): string {
    const known = this.#styles.get(id);
    if (known !== undefined) return known;
    const style = this.#from.styles.find((one) => one.id === id), there = this.#draft.document.styles;
    if (!style) return '0';
    const named = there === this.#from.styles ? style : there.find((one) => (one.universalName ?? one.name) === (style.universalName ?? style.name));
    const same = named !== style && named && this.#hasPattern(style) ? undefined : named, next = same?.id ?? freshId(there, this.#lastStyle);
    this.#styles.set(id, next);
    if (!same) {
      this.#lastStyle = Number(next);
      const moved = this.sheet(style);
      if (named) {
        const shared = there.find((one) => (one === named || one.name.startsWith(style.name + '-')) &&
          equal({ ...one, id, name: style.name, universalName: style.universalName }, { ...moved, universalName: style.universalName }));
        if (shared) { this.#styles.set(id, shared.id); return shared.id; }
      }
      const name = named && reserve(namesOf(this.#draft.document.styles), style.name);
      const own: StyleSheet = { ...moved, id: next, ...(name && { name, universalName: name }) };
      this.#draft.insert(['styles'], this.#draft.document.styles.length, [own]);
    }
    return next;
  }

  sheet<S extends Sheet>(sheet: S): S {
    const styles = Object.fromEntries((['lineStyle', 'fillStyle', 'textStyle'] as const).flatMap((kind) => (sheet[kind] === undefined ? [] : [[kind, this.style(sheet[kind])]])));
    let { cells } = sheet;
    forPatterns(this.#from.masters, sheet, (pattern, cell, formula) => {
      this.master(pattern.id);
      const name = this.#patternNames.get(pattern.id);
      if (name === undefined) return;
      const quoted = '"' + name.replaceAll('"', '""') + '"';
      const updated = formula.replace(/"(?:[^"]|"")*"|\{[a-f\d-]{36}\}/i, () => quoted);
      if (updated !== formula) cells = { ...cells, [cell]: { ...cells[cell], formula: updated } };
    });
    return { ...sheet, cells, ...styles };
  }

  master(id: string): string | undefined {
    const known = this.#masters.get(id);
    if (known !== undefined) return known;
    const master = this.#from.masters.find((one) => one.id === id), there = this.#draft.document.masters;
    if (!master) return undefined;
    const flags = Number(master.attributes?.['PatternFlags']) || 0, previous = master.universalName ?? master.name;
    const isIt = (one: Master): boolean => {
      if (one === master) return true;
      if ((Number(one.attributes?.['PatternFlags']) || 0) !== flags) return false;
      if (one.uniqueId !== undefined || master.uniqueId !== undefined) return one.uniqueId === master.uniqueId;
      const name = one.universalName ?? one.name;
      return (name === previous || !!flags && name.startsWith(previous + '-')) && equal(one.shapes, master.shapes);
    };
    const same = there.find(isIt), next = same?.id ?? freshId(there, this.#lastMaster);
    this.#masters.set(id, next);
    let own = master;
    if (flags) {
      const name = same ? same.universalName ?? same.name : reserve(this.#names ??= namesOf(there), previous);
      if (name !== previous || name !== master.name || same && same.name !== master.name) this.#patternNames.set(id, name);
      if (name !== previous) own = { ...master, name, universalName: name };
    }
    if (!same) {
      this.#lastMaster = Number(next);
      const made: Master = { ...own, id: next, sheet: this.sheet(master.sheet), shapes: master.shapes.map((shape) => this.shape(shape)) };
      this.#draft.insert(['masters'], this.#draft.document.masters.length, [made]);
    }
    return next;
  }

  media(id: string): string {
    const known = this.#media.get(id), media: Media | undefined = entryOf(this.#from.media, id);
    if (known !== undefined || !media) return known ?? id;
    if (entryOf(this.#draft.document.media, id) === media) return id;
    this.#media.set(id, id); // should it refer back to itself
    const { relationships, name, ...rest } = media;
    const others = relationships?.map((one) => (one.external || one.anchor ? one : { ...one, target: this.media(one.target) }));
    const next = addMedia(this.#draft, { ...rest, ...(name && !name.startsWith('/') && { name }), ...(others && { relationships: others }) });
    this.#media.set(id, next);
    return next;
  }

  // The same shape in terms of the other drawing. Its number, and those of others that it speaks of, are for the caller.
  shape(shape: VisioShape): VisioShape {
    if (this.#isSame) return shape;
    const { master, image, shapes } = shape, own = master === undefined ? undefined : this.master(master);
    const { master: _, ...rest } = this.sheet(shape);
    return {
      ...rest, ...(own !== undefined && { master: own }), ...(shapes && { shapes: shapes.map((one) => this.shape(one)) }),
      ...(image && { image: { ...image, ...(image.media !== undefined && { media: this.media(image.media) }), ...(image.object !== undefined && { object: this.media(image.object) }) } }),
    };
  }
}

// New shapes without predefined membership belong to all active layers
// on the destination page. A locked layer cannot accept another shape.
export function activeLayerCells(drawing: VisioDocument, page: Path): Cells {
  const contents = contentsAt(drawing, page);
  if (!contents?.sheet.sections['Layer']) return {};
  const sheets = pageSheets(drawing, contents), { sheet } = sheets, locked = lockedLayers(sheets);
  const active = sheet.rows('Layer').filter((id) => !locked.has(id) && sheet.is(placeOf('Active', 'Layer', id)));
  return active.length ? { LayerMember: { value: active.join(';') } } : {};
}

// Layers go by their names: the numbers are each page's own. Puts shapes that come from other contents on the page's layers.
export function onLayers(draft: Draft<VisioDocument>, page: Path, from: Contents, shapes: readonly VisioShape[], memberOf: (shape: VisioShape) => string): VisioShape[] {
  const drawing = draft.document, into = contentsAt(drawing, page), active = activeLayerCells(drawing, page);
  const locked = into?.sheet.sections['Layer'] && lockedLayers(pageSheets(drawing, into));
  const source = pageSheets(drawing, from).sheet, numbers = new Map<string, string>(), list = [...page, 'sheet', 'sections', 'Layer', 'rows'];
  const nameAt = (row: Row): string => String(row.cells['NameUniv']?.value ?? row.cells['Name']?.value ?? '');
  const numberOf = (id: string): string | undefined => {
    const known = numbers.get(id), row = entryOf(from.sheet.sections['Layer']?.rows ?? {}, id) ?? (source.rows('Layer').includes(id) ? { cells: {} } : undefined);
    if (known !== undefined || !row) return known;
    const rows = draft.get<Readonly<Record<string, Row>>>(list) ?? {}, same = Object.entries(rows).find(([, other]) => nameAt(other) === nameAt(row))?.[0], next = same ?? String(Math.max(-1, ...Object.keys(rows).map(Number)) + 1);
    if (same !== undefined && locked?.has(same)) return undefined;
    if (same === undefined) { if (draft.get(list) === undefined) draft.set([...page, 'sheet', 'sections', 'Layer'], { rows: {} }); draft.set([...list, next], row); }
    numbers.set(id, next);
    return next;
  };
  const move = (shape: VisioShape): VisioShape => {
    const own = memberOf(shape), layers = own === '' ? active : { LayerMember: { value: own.split(';').flatMap((id) => numberOf(id.trim()) ?? []).join(';') } };
    return { ...shape, ...(layers['LayerMember'] && { cells: { ...shape.cells, ...layers } }), ...(shape.shapes && { shapes: shape.shapes.map(move) }) };
  };
  return shapes.map(move);
}

// Which masters are in use by shapes, and by the masters themselves.
export function mastersIn(drawing: VisioDocument, shapes: readonly VisioShape[]): Master[] {
  const { masters, styles } = drawing;
  if (!masters.length) return [];
  const byId = new Map(masters.map((master) => [master.id, master])), used = new Set<Master>(), patterns = masters.some((master) => Number(master.attributes?.['PatternFlags']) & 7);
  const byStyle = new Map(styles.map((style) => [style.id, style])), seen = new Set<Sheet>();
  const look = (sheet: Sheet): void => {
    if (seen.has(sheet)) return;
    seen.add(sheet);
    forPatterns(masters, sheet, (master) => used.add(master));
    for (const id of [sheet.lineStyle, sheet.fillStyle]) {
      const style = id === undefined ? undefined : byStyle.get(id);
      if (style) look(style);
    }
  };
  const visit = (list: readonly VisioShape[]): void => {
    for (const shape of everyShape(list)) {
      const copied = shape.master !== undefined && byId.get(shape.master);
      if (copied) used.add(copied);
      if (patterns) look(shape);
    }
  };
  visit(shapes);
  for (const master of used) visit(master.shapes);
  return masters.filter((master) => used.has(master));
}
