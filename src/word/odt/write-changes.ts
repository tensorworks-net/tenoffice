// Tracked changes on their way out: what a list before the text says about them (text:tracked-changes), and the marks in
// the text that refer to it. Text that was deleted goes from its place into the list.
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, Revision } from '../../core/text/properties.ts';
import { NO_DATE, toOdfDate } from './changes.ts';

type Kind = 'insertion' | 'format-change';
const KINDS: readonly (readonly [Kind, (props: CharacterProps) => Revision | undefined])[] = [['insertion', ({ inserted, movedTo }) => inserted ?? movedTo], ['format-change', ({ formatChange }) => formatChange]];

export const deletionOf = ({ deleted, movedFrom }: CharacterProps): Revision | undefined => deleted ?? movedFrom;
export const sameRevision = (a: Revision | undefined, b: Revision | undefined): boolean => a?.author === b?.author && a?.date === b?.date;

export class ChangeWriter {
  readonly #id: () => string;
  readonly #regions: XmlElement[] = [];
  readonly #open = new Map<Kind, { readonly revision: Revision; readonly id: string }>();
  #isGone = false;

  constructor(id: () => string) {
    this.#id = id;
  }

  // Whether what is written is within something deleted. It is all gone then: LibreOffice 26 ends itself over one deletion in another.
  get isGone(): boolean {
    return this.#isGone;
  }

  // The marks before something with these properties: for changes that end or begin there.
  enter(props: CharacterProps): XmlElement[] {
    if (this.#isGone) return [];
    const ends: XmlElement[] = [], starts: XmlElement[] = [];
    for (const [kind, of] of KINDS) {
      const wanted = of(props), open = this.#open.get(kind);
      if (open && wanted && sameRevision(open.revision, wanted)) continue;
      if (open) {
        ends.push(xml('text:change-end', { 'text:change-id': open.id }));
        this.#open.delete(kind);
      }
      if (!wanted) continue;
      const id = this.#region(kind, wanted);
      this.#open.set(kind, { revision: wanted, id });
      starts.push(xml('text:change-start', { 'text:change-id': id }));
    }
    return [...ends, ...starts];
  }

  // A place where these paragraphs were. More than one: it ran over their ends.
  deletion(revision: Revision, write: () => readonly XmlElement[]): XmlElement {
    this.#isGone = true;
    const content = this.aside(write);
    this.#isGone = false;
    return xml('text:change', { 'text:change-id': this.#region('deletion', revision, content) });
  }

  // A text within this one, whose changes are its own.
  aside<T>(write: () => T): T {
    const open = [...this.#open];
    this.#open.clear();
    const result = write();
    this.#open.clear();
    for (const [kind, change] of open) this.#open.set(kind, change);
    return result;
  }

  #region(kind: Kind | 'deletion', { author, date }: Revision, content: readonly XmlElement[] = []): string {
    const id = this.#id(), info = xml('office:change-info', null, xml('dc:creator', null, author ?? ''), xml('dc:date', null, date ? toOdfDate(date) : NO_DATE));
    this.#regions.push(xml('text:changed-region', { 'xml:id': id, 'text:id': id }, xml(`text:${kind}`, null, info, content)));
    return id;
  }

  // The list. `tracking`: whether further changes are to be recorded.
  element(tracking = false): XmlElement | undefined {
    return this.#regions.length || tracking ? xml('text:tracked-changes', tracking ? null : { 'text:track-changes': 'false' }, this.#regions) : undefined;
  }
}
