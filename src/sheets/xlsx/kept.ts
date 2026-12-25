// What a workbook's file has and the model does not: XML that is kept as text (`extra`, slicers, form controls, pivot
// tables) and the parts it leads to (control properties, embedded objects, printer settings, slicer caches). All kept
// XML goes through `keep` when read and `restore` when written, because ids of relationships mean something only in the
// part they were read from: core/package/references.ts.
import type { KeptPart } from '../../core/document/document.ts';
import type { Package } from '../../core/package/opc.ts';
import { keepReferences, restoreReferences } from '../../core/package/references.ts';
import { serialize, type XmlElement } from '../../core/package/xml.ts';

export class Keeper {
  readonly parts: Record<string, KeptPart> = {};
  readonly #from: Package;
  readonly #modeled: (part: string) => boolean;

  // `modeled` says which parts the model has a place for, so that they are not kept a second time.
  constructor(from: Package, modeled: (part: string) => boolean = () => false) {
    this.#from = from;
    this.#modeled = modeled;
  }

  // An element of the part `source` as text to keep, together with the parts it refers to.
  keep(element: XmlElement, source: string): string {
    return serialize(keepReferences(element, this.#from, source, (part) => this.part(part)));
  }

  // A part, and those it leads to in turn. Its bytes stay as they are, so its relationships keep their ids.
  part(name: string, from?: KeptPart['from']): void {
    if (this.parts[name] || this.#modeled(name)) return;
    const data = this.#from.data(name);
    if (!data) return;
    const relationships = this.#from.relationships(name);
    this.parts[name] = { type: this.#from.type(name), data, ...(relationships.length && { relationships }), ...(from && { from }) };
    for (const { target, external } of relationships) if (!external) this.part(target);
  }
}

// Puts the kept parts back. `place` says where a part of the file that was read is now, or undefined if it is gone.
export function writeKeptParts(parts: Readonly<Record<string, KeptPart>>, to: Package, place: (part: string) => string | undefined): void {
  for (const [name, { type, data }] of Object.entries(parts)) to.set(name, type, data);
  for (const [name, { relationships = [], from }] of Object.entries(parts)) {
    for (const { id, type, target, external, uri } of relationships) {
      const now = external ? target : place(target);
      if (now !== undefined) to.relate(name, type, now, { id, ...(external && { external }), ...(uri && { uri }) });
    }
    const source = from && (from.source && place(from.source));
    if (from && source !== undefined) to.relate(source, from.type, name, { ...(from.uri && { uri: from.uri }) });
  }
}

// Kept XML for the part `source`, or undefined if a part it needs is gone: Excel repairs a file that refers to nothing.
export function restore(text: string, to: Package, source: string, place: (part: string) => string | undefined): string | undefined {
  let whole = true;
  const restored = restoreReferences(text, to, source, (part) => {
    const now = place(part);
    if (now === undefined) whole = false;
    return now;
  });
  return whole ? restored : undefined;
}
