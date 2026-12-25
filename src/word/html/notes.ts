// Footnotes, endnotes and comments, for which HTML has no elements. There are three ways to write them: Word's and
// LibreOffice's, who name them, and the one of the web, a list at the end whose items are linked to. ARIA has roles for it.
import { elements, textContent, type XmlElement } from '../../core/package/xml.ts';
import type { Comment, Note } from '../model.ts';

export interface PageNote {
  readonly element: XmlElement;
  readonly kind: Note['type'];
}
export interface PageComment extends Pick<Comment, 'author' | 'initials' | 'date'> {
  readonly element: XmlElement;
}

const LIST = /\bmso-element:\s*(?:foot|end|com)(?:note|ment)-list\b/i, NOTE = /\bmso-element:\s*(foot|end)note\b(?!-)/i, COMMENT = /\bmso-element:\s*comment\b(?!-)/i, REFERENCE = /\bmso-(?:foot|end)note-id\b/i;
const OFFICE = /^sd(foot|end)note\d+$/;
const classes = ({ attributes }: XmlElement): string => attributes.class ?? '';

// What a link calls: on GitHub, names of the page come with a prefix that only one of the two sides has.
const plain = (id: string): string => { try { return decodeURIComponent(id); } catch { return id; } };
const targetOf = ({ attributes }: XmlElement): string | undefined => (attributes.href?.startsWith('#') ? plain(attributes.href.slice(1)) : undefined);

export class PageNotes {
  readonly notes = new Map<string, PageNote>();
  readonly comments = new Map<string, PageComment>();
  readonly #containers = new Set<XmlElement>(); // whose text is not where they stand
  readonly #targets = new Set<string>();        // everything that a link on the page leads to

  constructor(root: XmlElement) {
    this.#collect(root);
    // A list whose notes nobody calls is text.
    if (!this.notes.size) return;
    for (const [id] of this.notes) if (!this.#targets.has(id)) this.notes.delete(id);
  }

  #collect(element: XmlElement): void {
    for (const inner of elements(element)) {
      const { attributes: { style = '', id, role }, name } = inner, target = name === 'a' ? targetOf(inner) : undefined;
      if (target) this.#targets.add(target);
      const word = NOTE.exec(style)?.[1]?.toLowerCase(), office = name === 'div' && id ? OFFICE.exec(id)?.[1] : undefined;
      if (word && id) this.notes.set(`_${id}`, { element: inner, kind: word === 'end' ? 'endnote' : 'footnote' });
      else if (office && id) {
        this.notes.set(`${id}sym`, { element: inner, kind: office === 'end' ? 'endnote' : 'footnote' });
        this.#containers.add(inner);
      } else if (COMMENT.test(style)) this.#comment(inner);
      if (LIST.test(style)) this.#containers.add(inner);
      else if (role === 'doc-endnotes' || role === 'doc-footnotes' || 'data-footnotes' in inner.attributes || (/\bfootnotes\b/.test(classes(inner)) && /^(?:section|div|ol|aside)$/.test(name))) this.#webNotes(inner, role === 'doc-endnotes' && !/\bfootnotes\b/.test(classes(inner)) ? 'endnote' : 'footnote');
      else if (role === 'doc-footnote' && id) {
        this.notes.set(id, { element: inner, kind: 'footnote' });
        this.#containers.add(inner);
      }
      this.#collect(inner);
    }
  }

  // Each item is a note, by its id.
  #webNotes(container: XmlElement, kind: Note['type']): void {
    const visit = (element: XmlElement): void => {
      for (const inner of elements(element)) {
        const { id, role } = inner.attributes;
        if (id && (inner.name === 'li' || role === 'doc-footnote' || role === 'doc-endnote')) this.notes.set(plain(id), { element: inner, kind });
        else visit(inner);
      }
    };
    const before = this.notes.size;
    visit(container);
    if (this.notes.size > before) this.#containers.add(container);
  }

  #comment(element: XmlElement): void {
    let id: string | undefined, content: XmlElement | undefined, author: string | undefined, initials: string | undefined;
    const visit = (outer: XmlElement): void => {
      for (const inner of elements(outer)) {
        const { attributes } = inner, number = /^_com_(\d+)$/.exec(attributes.id ?? '')?.[1], said = /mso-comment-author:\s*("[^"]*"|[^;]+)/i.exec(attributes.style ?? '')?.[1];
        if (number) [id, content] = [number, inner];
        if (said) author = said.replace(/^"|"$/g, '').trim();
        const mark = /^\s*\[([^\]\d]+)\d+\]/.exec(textContent(inner))?.[1];
        if (mark && classes(inner).includes('msocomanchor')) initials = mark;
        visit(inner);
      }
    };
    visit(element);
    if (id && content) this.comments.set(id, { element: content, author: author ?? initials ?? '', ...(initials && { initials }) });
  }

  // Whether the text in it is a note's, or the list's own.
  isElsewhere(element: XmlElement): boolean { return this.#containers.has(element); }

  // The note that a link calls, if it is not the way back from there.
  called(link: XmlElement): PageNote | undefined {
    const target = targetOf(link);
    return target === undefined ? undefined : this.notes.get(target);
  }

  // The number at the start of a note: a link back to where it is called, by Word and LibreOffice.
  isMark(link: XmlElement): boolean {
    return REFERENCE.test(link.attributes.style ?? '') || /\bsd(?:foot|end)notesym\b/.test(classes(link));
  }
  // The same on the web is an arrow at the end.
  isWayBack(link: XmlElement, note: XmlElement | undefined): boolean {
    return link.attributes.role === 'doc-backlink' || 'data-footnote-backref' in link.attributes || /\bfootnote-back/.test(classes(link))
      || (note !== undefined && targetOf(link) !== undefined && /^[\s\u21a9\ufe0e\ufe0f^\u2191]*$/.test(textContent(link)));
  }

  // 'EH_1;mso-comment-date:20200101T1200'
  commentOf(said: string | undefined): string | undefined {
    const id = /_(\d+)\s*$/.exec(said ?? '')?.[1];
    return id !== undefined && this.comments.has(id) ? id : undefined;
  }
}
