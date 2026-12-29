// Shapes from one drawing in another, or on another page of the same: the masters, styles, pictures and layers that they
// need come along, and those that are there already are used.
import type { Media } from '../../core/document/document.ts';
import type { Path } from '../../core/document/op.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { addMedia } from '../../core/drawing/edit/media.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { Contents, Master, Row, Sheet, StyleSheet, VisioDocument, VisioShape } from '../model.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { everyShape } from './refs.ts';

const APART = 4096;
export const freshId = (taken: readonly { readonly id: string }[]): string => String(taken.reduce((most, { id }) => Math.max(most, Number(id) || 0), 0) + 1 + crypto.getRandomValues(new Uint32Array(1))[0]! % APART);

// A name that none of them has: the number at its end is counted on.
export function freeName(taken: readonly { readonly name: string; readonly universalName?: string }[], wanted: string): string {
  const names = new Set(taken.flatMap(({ name, universalName }) => [name, universalName ?? name])), stem = wanted.replace(/-\d+$/, '');
  if (!names.has(wanted)) return wanted;
  for (let number = 2; ; number++) if (!names.has(`${stem}-${number}`)) return `${stem}-${number}`;
}

export class Carrier {
  readonly #draft: Draft<VisioDocument>;
  readonly #from: VisioDocument;
  readonly #styles = new Map<string, string>();
  readonly #masters = new Map<string, string>();
  readonly #media = new Map<string, string>();

  constructor(draft: Draft<VisioDocument>, from: VisioDocument) { this.#draft = draft; this.#from = from; }

  get #isSame(): boolean { return this.#from.styles === this.#draft.document.styles && this.#from.masters === this.#draft.document.masters && this.#from.media === this.#draft.document.media; }

  // By its name, for that is how people know a style, and drawings of the same kind have the same.
  style(id: string): string {
    const known = this.#styles.get(id), style = this.#from.styles.find((one) => one.id === id), there = this.#draft.document.styles;
    if (known !== undefined || !style) return known ?? '0';
    const same = there === this.#from.styles ? style : there.find((one) => (one.universalName ?? one.name) === (style.universalName ?? style.name)), next = same?.id ?? freshId(there);
    this.#styles.set(id, next);
    if (!same) { const own: StyleSheet = { ...this.sheet(style), id: next }; this.#draft.insert(['styles'], this.#draft.document.styles.length, [own]); }
    return next;
  }

  sheet<S extends Sheet>(sheet: S): S {
    const styles = Object.fromEntries((['lineStyle', 'fillStyle', 'textStyle'] as const).flatMap((kind) => (sheet[kind] === undefined ? [] : [[kind, this.style(sheet[kind])]])));
    return { ...sheet, ...styles };
  }

  master(id: string): string | undefined {
    const known = this.#masters.get(id), master = this.#from.masters.find((one) => one.id === id), there = this.#draft.document.masters;
    if (known !== undefined || !master) return known;
    const isIt = (one: Master): boolean => one === master || (one.uniqueId !== undefined ? one.uniqueId === master.uniqueId : (one.universalName ?? one.name) === (master.universalName ?? master.name) && equal(one.shapes, master.shapes));
    const same = there.find(isIt), next = same?.id ?? freshId(there);
    this.#masters.set(id, next);
    if (!same) this.#draft.insert(['masters'], this.#draft.document.masters.length, [{ ...master, id: next, sheet: this.sheet(master.sheet), shapes: master.shapes.map((shape) => this.shape(shape)) }]);
    return next;
  }

  media(id: string): string {
    const known = this.#media.get(id), media: Media | undefined = entryOf(this.#from.media, id);
    if (known !== undefined || !media) return known ?? id;
    const next = entryOf(this.#draft.document.media, id) === media ? id : addMedia(this.#draft, media);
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

// Layers go by their names: the numbers are each page's own. Puts shapes that come from other contents on the page's layers.
export function onLayers(draft: Draft<VisioDocument>, page: Path, from: Contents, shapes: readonly VisioShape[], memberOf: (shape: VisioShape) => string): VisioShape[] {
  const source = pageSheets(draft.document, from).sheet, numbers = new Map<string, string>(), list = [...page, 'sheet', 'sections', 'Layer', 'rows'];
  const nameAt = (row: Row): string => String(row.cells['NameUniv']?.value ?? row.cells['Name']?.value ?? '');
  const numberOf = (id: string): string | undefined => {
    const known = numbers.get(id), row = entryOf(from.sheet.sections['Layer']?.rows ?? {}, id) ?? (source.rows('Layer').includes(id) ? { cells: {} } : undefined);
    if (known !== undefined || !row) return known;
    const rows = draft.get<Readonly<Record<string, Row>>>(list) ?? {}, same = Object.entries(rows).find(([, other]) => nameAt(other) === nameAt(row))?.[0], next = same ?? String(Math.max(-1, ...Object.keys(rows).map(Number)) + 1);
    if (same === undefined) { if (draft.get(list) === undefined) draft.set([...page, 'sheet', 'sections', 'Layer'], { rows: {} }); draft.set([...list, next], row); }
    numbers.set(id, next);
    return next;
  };
  const move = (shape: VisioShape): VisioShape => {
    const own = memberOf(shape), next = own.split(';').filter(Boolean).flatMap((id) => numberOf(id) ?? []).join(';');
    return { ...shape, ...(own !== '' && { cells: { ...shape.cells, LayerMember: { value: next } } }), ...(shape.shapes && { shapes: shape.shapes.map(move) }) };
  };
  return shapes.map(move);
}

// Which masters are in use by shapes, and by the masters themselves.
export function mastersIn(drawing: VisioDocument, shapes: readonly VisioShape[]): Master[] {
  const ids = new Set<string>(), look = (list: readonly VisioShape[]): void => { for (const { master } of everyShape(list)) if (master !== undefined && !ids.has(master)) { ids.add(master); look(drawing.masters.find(({ id }) => id === master)?.shapes ?? []); } };
  look(shapes);
  return drawing.masters.filter(({ id }) => ids.has(id));
}
