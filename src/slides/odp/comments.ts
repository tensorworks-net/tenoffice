// Comments: an <officeooo:annotation> at a place of the slide ↔ `SlideComment`. Who wrote one is said by name.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { OdfInput, OdfTarget } from '../../core/odf/context.ts';
import { ShapeTextReader } from '../../core/odf/text.ts';
import { writeShapeText } from '../../core/odf/text-write.ts';
import { length, toLength } from '../../core/odf/values.ts';
import { child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CommentAuthor, Presentation, SlideComment } from '../model.ts';

export class CommentReader {
  readonly authors: Record<string, CommentAuthor> = {};
  readonly #ids = new Map<string, string>();
  readonly #counts = new Map<string, number>();

  read(page: XmlElement, input: OdfInput): readonly SlideComment[] {
    const names = new Map<string, string>();
    const annotations = [...elements(page)].filter(({ name }) => name === 'office:annotation' || name === 'officeooo:annotation');
    if (!annotations.length) return [];
    const reader = new ShapeTextReader(input);
    // The name that an answer refers to can come later on the page.
    const comments = annotations.map((element) => {
      const { attributes } = element, author = this.#author(textContent(child(element, 'dc:creator')), textContent(child(element, 'meta:creator-initials') ?? child(element, 'loext:sender-initials')));
      const number = (this.#counts.get(author) ?? 0) + 1, id = `${author}.${number}`;
      this.#counts.set(author, number);
      if (attributes['office:name']) names.set(attributes['office:name'], id);
      return { element, id, author };
    });
    return comments.map(({ element, id, author }) => {
      const { attributes } = element, parent = names.get(attributes['loext:parent-name'] ?? '');
      const date = textContent(child(element, 'dc:date')), x = length(attributes['svg:x']), y = length(attributes['svg:y']);
      return {
        id, author, ...(date && { date }), ...(x !== undefined && { x }), ...(y !== undefined && { y }), text: reader.read(element), ...(parent && parent !== id && { parent }),
        ...(attributes['loext:resolved'] === 'true' && { resolved: true }),
      };
    });
  }

  #author(name: string, initials: string): string {
    let id = this.#ids.get(name);
    if (id === undefined) {
      id = String(this.#ids.size);
      this.#ids.set(name, id);
      setEntry(this.authors, id, { name, ...(initials && { initials }), color: this.#ids.size - 1 });
    }
    return id;
  }
}

const [WIDTH, HEIGHT] = ['0.826cm', '0.496cm']; // of its mark, in LibreOffice

export function writeComments(comments: readonly SlideComment[] = [], authors: Presentation['commentAuthors'], target: OdfTarget, newId: () => string): XmlElement[] {
  const names = new Map<string, string>(), places = new Map(comments.map(({ id, x = 0, y = 0 }) => [id, [x, y]] as const));
  for (const { parent } of comments) if (parent && places.has(parent) && !names.has(parent)) names.set(parent, newId());
  return comments.map(({ id, author, date, x, y, text, parent, resolved }) => {
    const { name = '', initials } = entryOf(authors, author) ?? {}, [left, top] = [x, y].map((at, i) => at ?? places.get(parent ?? '')?.[i] ?? 0);
    return xml('officeooo:annotation', {
      'office:name': names.get(id), 'loext:parent-name': parent === undefined ? undefined : names.get(parent), 'loext:resolved': resolved ? 'true' : undefined,
      'svg:x': toLength(left!), 'svg:y': toLength(top!), 'svg:width': WIDTH, 'svg:height': HEIGHT,
    }, xml('dc:creator', null, name), initials && xml('meta:creator-initials', null, initials), date && xml('dc:date', null, date.replace(/Z$/, '')), writeShapeText(text, target));
  });
}
