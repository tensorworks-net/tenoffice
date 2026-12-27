// The parts of an OOXML file that the model has no place for: XML that is kept as text (`extra`) and what it leads to
// (tags, controls, embedded objects, printer settings), and parts that only a relationship leads to (macros, custom
// XML). Kept XML goes through `keep` when read and `restore` when written, because ids of relationships mean something
// only in the part they were read from: core/package/references.ts.
import { entryOf, setEntry } from '../entries.ts';
import type { KeptPart, Warning } from './document.ts';
import { DamagedError } from '../error.ts';
import { isJpeg } from '../image/jpeg.ts';
import type { Package } from '../package/opc.ts';
import { keepReferences, restoreReferences } from '../package/references.ts';
import { serialize, type XmlElement } from '../package/xml.ts';

export class Keeper {
  readonly parts: Record<string, KeptPart> = {};
  readonly #from: Package;
  readonly #modeled: (part: string) => boolean;
  readonly #name: (part: string) => string | undefined;
  readonly #warn: (warning: Warning) => void;

  // `modeled` says which parts the model has a place for, so that they are not kept a second time. If the writer gives
  // such a part another name than this file did, `name` says which: what refers to it is kept with that. `warn` hears of
  // parts that are damaged, which are lost.
  constructor(from: Package, modeled: (part: string) => boolean = () => false, name: (part: string) => string | undefined = () => undefined, warn: (warning: Warning) => void = () => {}) {
    this.#from = from;
    this.#modeled = modeled;
    this.#name = name;
    this.#warn = warn;
  }

  // An element of the part `source` as text to keep, together with the parts it refers to.
  keep(element: XmlElement, source: string): string {
    return serialize(this.kept(element, source));
  }

  // The same as an element, of which something may still be taken away.
  kept(element: XmlElement, source: string): XmlElement {
    return keepReferences(element, this.#from, source, (part) => this.part(part), this.#name);
  }

  // A part, and those it leads to in turn. Its bytes stay as they are, so its relationships keep their ids.
  part(name: string, from?: KeptPart['from']): void {
    if (entryOf(this.parts, name) || this.#modeled(name)) return;
    const data = this.#data(name);
    if (!data) return;
    const own = this.#from.relationships(name);
    const relationships = own.map((one) => ({ ...one, target: one.external ? one.target : this.#name(one.target) ?? one.target }));
    setEntry(this.parts, name, { type: this.#from.type(name), data, ...(relationships.length && { relationships }), ...(from && { from }) });
    for (const { target, external } of own) if (!external) this.part(target);
  }

  #data(name: string): Uint8Array | undefined {
    try {
      return this.#from.data(name);
    } catch (error) {
      if (!(error instanceof DamagedError)) throw error;
      this.#warn({ message: `A part is damaged and lost: ${error.message}`, where: name });
      return undefined;
    }
  }
}

// The preview is the only part whose type Word, Excel and PowerPoint 2021 look at: they call the file corrupted if it is any
// other than these, `image/png` and `image/jpg` too, though they do not mind if it is not what is in it.
const PREVIEWS: ReadonlySet<string> = new Set(['image/jpeg', 'image/x-emf', 'image/x-wmf']);
const asPreview = (part: KeptPart): KeptPart | undefined => (PREVIEWS.has(part.type.toLowerCase()) ? part : isJpeg(part.data) ? { ...part, type: 'image/jpeg' } : undefined);

// A private part can refer back to the main document. Give it a name distinct from every OPC path, for the
// ordinary path of the main document might belong to a different part in the file we read.
export const MAIN_TARGET = 'officeDocument';
export function documentKeeper(file: Package, source: string, modeled: (part: string) => boolean): Keeper {
  const main = source.toLowerCase(), isMain = (part: string): boolean => part.toLowerCase() === main;
  return new Keeper(file, (part) => isMain(part) || modeled(part), (part) => isMain(part) ? MAIN_TARGET : undefined);
}

// A file with its main document elsewhere can use its usual name for an unrelated part. Leave those parts in
// their own folders, under free names, and remember where references to the old names should go. OPC ignores case.
export function separateKeptParts(parts: Readonly<Record<string, KeptPart>>, reserved: (part: string, type: string) => boolean): {
  parts: Record<string, KeptPart>; place: (name: string) => string | undefined;
} {
  const names = new Map(Object.keys(parts).map((name) => [name.toLowerCase(), name]));
  let next = 0;
  const kept = Object.fromEntries(Object.entries(parts).map(([name, part]) => {
    if (!reserved(name, part.type) && !/^\/docProps\/(core|app|custom)\.xml$/i.test(name)) return [name, part];
    const cut = name.lastIndexOf('/') + 1;
    let other: string;
    do other = `${name.slice(0, cut)}kept${++next}-${name.slice(cut)}`; while (names.has(other.toLowerCase()));
    names.set(name.toLowerCase(), other);
    return [other, part];
  }));
  return { parts: kept, place: (name) => names.get(name.toLowerCase()) };
}

// Puts the kept parts back. `place` finds a target, `owner` the modeled part that refers to it.
export function writeKeptParts(
  parts: Readonly<Record<string, KeptPart>>, to: Package, place: (part: string) => string | undefined, owner = place,
): void {
  const known = Object.entries(parts).flatMap(([name, part]) => {
    const shown = part.from?.type === 'thumbnail' ? asPreview(part) : part;
    return shown ? [[name, shown] as const] : [];
  });
  for (const [name, { type, data }] of known) to.set(name, type, data);
  for (const [name, { relationships = [], from }] of known) {
    for (const { id, type, target, external, uri } of relationships) {
      const now = external ? target : place(target);
      if (now !== undefined) to.relate(name, type, now, { id, ...(external && { external }), ...(uri && { uri }) });
    }
    const source = from && (from.source && owner(from.source));
    if (from && source !== undefined) {
      const free = !to.relationship(source, from.id);
      to.relate(source, from.type, name, { ...(free && { id: from.id }), ...(from.uri && { uri: from.uri }) });
    }
  }
}

// Kept XML for the part `source`, or undefined if a part it needs is gone: Office repairs a file that refers to nothing.
export function restore(text: string, to: Package, source: string, place: (part: string) => string | undefined): string | undefined {
  let whole = true;
  const restored = restoreReferences(text, to, source, (part) => {
    const now = place(part);
    if (now === undefined) whole = false;
    return now;
  });
  return whole ? restored : undefined;
}
