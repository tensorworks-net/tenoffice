// What things take along when they go from one presentation into another: pictures and other files, table styles, links
// between slides, and in XML that is kept the parts it leads to.
import { addMedia, newGuid, newNumber, type Draft } from '../../core/drawing/edit/index.ts';
import { builtInTableStyle } from '../../core/drawing/paint/table-styles.ts';
import type { DrawingTableStyle } from '../../core/drawing/model.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { parseReference } from '../../core/package/references.ts';
import { isElement, parseXml, serialize, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { Hyperlink } from '../../core/text/properties.ts';
import type { Presentation } from '../model.ts';

type Properties = Readonly<Record<string, unknown>>;

// What a property, or an item of a list, is to be. If it is the same, whatever is in it is asked about too; if there is
// none, it goes.
export type Change = (key: string, value: unknown, holder: Properties) => unknown;

export const isPlain = (value: unknown): value is Properties => typeof value === 'object' && value !== null && !Array.isArray(value) && !ArrayBuffer.isView(value);

// Goes through all there is in a piece of a document. What stays the same is the same object afterwards.
export function mapDeep<T>(value: T, change: Change): T {
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value, next = items.map((item, i) => { const own = change(String(i), item, items as unknown as Properties); return own === item ? mapDeep(item, change) : own; });
    return next.some((item, i) => item !== items[i]) ? next.filter((item) => item !== undefined) as T : value;
  }
  if (!isPlain(value)) return value;
  let next: Record<string, unknown> | undefined;
  for (const key in value) {
    const old = entryOf(value, key), own = change(key, old, value), now = own === old ? mapDeep(old, change) : own;
    if (now === old) continue;
    next ??= { ...value };
    if (now === undefined) delete next[key];
    else setEntry(next, key, now);
  }
  return (next as T | undefined) ?? value;
}

// ---- which properties name what ----

const namesMedia = (key: string, holder: Properties): boolean =>
  key === 'media' || key === 'svg' || key === 'picture' || (key === 'data' && (holder['type'] === 'object' || holder['type'] === 'ink'));
const isNames = (value: unknown): value is Readonly<Record<string, string>> => isPlain(value) && Object.values(value).every((name) => typeof name === 'string');

// Calls for each use of a medium, of a table style, of a slide in a link and for each piece of kept XML.
interface Uses {
  readonly media?: (id: string) => string | undefined;
  readonly tableStyle?: (id: string) => string | undefined;
  readonly slide?: (id: string) => string | undefined;
  readonly extra?: (xml: string) => string | undefined;
}

export const mapUses = <T>(value: T, { media = same, tableStyle = same, slide = same, extra = same }: Uses): T => mapDeep(value, (key, old, holder) => {
  if (typeof old === 'string') {
    if (key === 'extra') return extra(old);
    if (namesMedia(key, holder)) return media(old);
    return key === 'style' && 'columns' in holder && 'rows' in holder ? tableStyle(old) : old;
  }
  if (key === 'parts' && isNames(old)) return mapNames(old, media);
  if (key === 'extra' && isNames(old)) return mapNames(old, extra);
  if ((key === 'link' || key === 'hoverLink') && isPlain(old) && old['anchor'] !== undefined) {
    const { anchor, ...link } = old as Hyperlink, now = slide(anchor!);
    return now === anchor ? old : now === undefined ? undefined : { ...link, anchor: now };
  }
  return old;
});
const same = (id: string): string => id;
const mapNames = (names: Readonly<Record<string, string>>, change: (name: string) => string | undefined): Readonly<Record<string, string>> => mapDeep(names, (_, name) => change(name as string));

// The media that something needs, with those that these need themselves.
export function mediaOf(value: unknown, { media }: Presentation): Set<string> {
  const found = new Set<string>(), byName = new Map(Object.entries(media).map(([id, { name = '' }]) => [name.toLowerCase(), id]));
  const add = (id: string): string => {
    if (!found.has(id) && entryOf(media, id)) {
      found.add(id);
      for (const { target, external } of entryOf(media, id)?.relationships ?? []) if (!external) add(target);
    }
    return id;
  };
  mapUses(value, { media: add, extra: (xml) => { for (const part of partsIn(xml)) { const id = byName.get(part.toLowerCase()); if (id !== undefined) add(id); } return xml; } });
  return found;
}

// ---- kept XML ----

const REFERENCE = /(?:\br:\w+|\bo:relid)="([^"|]*\|[^"]*)"/g;
const partsIn = (xml: string): string[] => [...xml.matchAll(REFERENCE)].flatMap(([, text]) => { const found = parseReference(text!); return found && !found.external ? found.target : []; });

// The XML with the parts it leads to under their new names. An element that is only there to lead to one goes with it.
function withParts(text: string, place: (part: string) => string | undefined): string | undefined {
  if (!partsIn(text).length) return text;
  const visit = (element: XmlElement): XmlElement | undefined => {
    let attributes = element.attributes;
    for (const [name, value] of Object.entries(element.attributes)) {
      if (!name.startsWith('r:') && name !== 'o:relid') continue;
      const found = parseReference(value);
      if (!found || found.external) continue;
      const now = place(found.target);
      if (now === undefined && name === 'r:id') return undefined;
      attributes = { ...attributes, [name]: now === undefined ? '' : `${value.slice(0, value.indexOf('|') + 1)}${now}` };
    }
    return { ...element, attributes, children: element.children.flatMap((node): XmlNode[] => { const kept = isElement(node) ? visit(node) : node; return kept === undefined ? [] : [kept]; }) };
  };
  return visit(parseXml(`<kept>${text}</kept>`))!.children.map((node) => serialize(node)).join('') || undefined;
}

// ---- carrying ----

export interface CarryOptions {
  readonly slides?: ReadonlyMap<string, string>; // the ids that slides which come along have now, by those they had
  readonly known?: boolean;                // it is the same document, or a former state of it: links to its other slides go on
  readonly styles?: (style: DrawingTableStyle, id: string) => DrawingTableStyle; // how a table style looks where it comes from; one that would look different gets an id of its own
}

// Makes a piece of one presentation one of another, whose draft gets what it needs. The same thing comes only once,
// however often it is used.
export function carrier(draft: Draft<Presentation>, from: Presentation, { slides, known, styles }: CarryOptions = {}): <T>(value: T) => T {
  const media = new Map<string, string>(), tables = new Map<string, string>(), partIds = new Map(Object.entries(from.media).map(([id, { name = '' }]) => [name.toLowerCase(), id]));
  const names = new Set(Object.values(draft.document.media).map(({ name = '' }) => name.toLowerCase()));

  const bring = (id: string): string => {
    const there = media.get(id), medium = entryOf(from.media, id);
    if (there !== undefined || !medium) return there ?? id;
    if (entryOf(draft.document.media, id) === medium) return id;
    media.set(id, id);                     // should it lead to itself
    const { name, relationships, ...rest } = medium, clashes = name?.startsWith('/') && names.has(name.toLowerCase());
    const next = clashes ? `${name!.slice(0, name!.lastIndexOf('/') + 1)}${newNumber()}${/\.\w+$/.exec(name!)?.[0] ?? ''}` : name;
    const now = addMedia(draft, {
      ...rest, ...(next !== undefined && { name: next }), ...(relationships && { relationships: relationships.map((one) => (one.external ? one : { ...one, target: bring(one.target) })) }),
    });
    names.add((next ?? '').toLowerCase());
    media.set(id, now);
    return now;
  };
  const place = (part: string): string | undefined => {
    const id = partIds.get(part.toLowerCase());
    if (id !== undefined) return entryOf(draft.document.media, bring(id))?.name;
    const kept = entryOf(from.kept?.parts, part);
    return kept && equal(entryOf(draft.document.kept?.parts, part), kept) ? part : undefined;
  };
  const tableStyle = (id: string): string => {
    const old = entryOf(from.tableStyles, id) ?? builtInTableStyle(id), there = tables.get(id);
    if (there !== undefined || !old) return there ?? id;
    const own = styles ? styles(old, id) : old, known = entryOf(draft.document.tableStyles, id) ?? builtInTableStyle(id);
    const now = !known || (styles && !equal(known, own)) ? (known ? newGuid() : id) : id;
    if (!known || now !== id) draft.set(['tableStyles', now], mapUses(own, { media: bring }));
    tables.set(id, now);
    return now;
  };
  const slide = (id: string): string | undefined => slides?.get(id) ?? (known && draft.document.slides.some((other) => other.id === id) ? id : undefined);
  return (value) => mapUses(value, { media: bring, tableStyle, slide, extra: (xml) => withParts(xml, place) });
}
