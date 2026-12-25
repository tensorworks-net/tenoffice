// Comments: an <office:annotation> at a place of the slide ↔ `SlideComment`. Who wrote one is said by name.
import { length } from '../../core/odf/values.ts';
import { child, elements, textContent, type XmlElement } from '../../core/package/xml.ts';
import { paragraph } from '../../core/text/text.ts';
import type { CommentAuthor, SlideComment } from '../model.ts';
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
      this.authors[id] = { name, ...(initials && { initials }), color: this.#ids.size - 1 };
    }
    return id;
  }
}
