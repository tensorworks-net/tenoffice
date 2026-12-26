// Comments: an <officeooo:annotation> at a place of the slide ↔ `SlideComment`. Who wrote one is said by name.
import { entryOf, setEntry } from '../../core/entries.ts';
import { closed, writeText } from '../../core/odf/inline.ts';
import { length, toLength } from '../../core/odf/values.ts';
import { child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { isParagraph, paragraph } from '../../core/text/text.ts';
import type { CommentAuthor, Presentation, SlideComment } from '../model.ts';
import { paragraphsIn } from './texts.ts';

export class CommentReader {
  readonly authors: Record<string, CommentAuthor> = {};
  readonly #ids = new Map<string, string>();
  readonly #counts = new Map<string, number>();

  read(page: XmlElement): readonly SlideComment[] {
    const names = new Map<string, string>();
    return [...elements(page)].filter(({ name }) => name === 'office:annotation' || name === 'officeooo:annotation').map((element) => {
      const { attributes } = element, author = this.#author(textContent(child(element, 'dc:creator')), textContent(child(element, 'meta:creator-initials') ?? child(element, 'loext:sender-initials')));
      const number = (this.#counts.get(author) ?? 0) + 1, id = `${author}.${number}`, date = textContent(child(element, 'dc:date')), x = length(attributes['svg:x']), y = length(attributes['svg:y']);
      this.#counts.set(author, number);
      const parent = names.get(attributes['loext:parent-name'] ?? '');
      if (attributes['office:name']) names.set(attributes['office:name'], id);
      return {
        id, author, ...(date && { date }), ...(x !== undefined && { x }), ...(y !== undefined && { y }), text: { blocks: [...paragraphsIn(element)].map((one) => paragraph(textContent(one))) }, ...(parent && { parent }),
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

export function writeComments(comments: readonly SlideComment[] = [], authors: Presentation['commentAuthors']): XmlElement[] {
  const answered = new Set(comments.flatMap(({ parent }) => parent ?? [])), nameOf = (id: string): string => `comment_${id.replace(/[^\w.-]/g, '')}`, places = new Map(comments.map(({ id, x = 0, y = 0 }) => [id, [x, y]] as const));
  return comments.map(({ id, author, date, x, y, text, parent, resolved }) => {
    const { name = '', initials } = entryOf(authors, author) ?? {}, [left, top] = [x, y].map((at, i) => at ?? places.get(parent ?? '')?.[i] ?? 0);
    return xml('officeooo:annotation', {
      'office:name': answered.has(id) ? nameOf(id) : undefined, 'loext:parent-name': parent === undefined ? undefined : nameOf(parent), 'loext:resolved': resolved ? 'true' : undefined,
      'svg:x': toLength(left!), 'svg:y': toLength(top!), 'svg:width': WIDTH, 'svg:height': HEIGHT,
    }, xml('dc:creator', null, name), initials && xml('meta:creator-initials', null, initials), date && xml('dc:date', null, date.replace(/Z$/, '')), text.blocks.filter(isParagraph).map(({ content }) => xml('text:p', null, closed(content.flatMap(({ text: letters }) => writeText(letters ?? ''))))));
  });
}
