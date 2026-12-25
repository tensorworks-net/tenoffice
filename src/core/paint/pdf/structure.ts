// What the content of a tagged PDF is: paragraphs, headings, tables… (ISO 32000-1, 14.7). Each element knows the
// stretches of marked content that show it, and what these say.
import type { Tag } from '../scene.ts';
import { name, type PdfFile, type PdfValue, type Ref } from './file.ts';

export interface Element {
  readonly role: Tag['role'] | 'Document' | 'Link';
  readonly tag?: Tag;
  readonly target?: string;                // of a link
  readonly children: (Element | Mark | Annotation)[];
}
// A stretch of the content of a page, by its number there.
export interface Mark {
  readonly page: Ref;
  readonly mark: number;
  readonly place?: Place;                  // of the first text in it
  text: string;
}
interface Annotation {
  readonly page: Ref;
  readonly annotation: Ref;
}
export interface Place {
  readonly page: number;                   // from 0
  readonly y: number;                      // from the page's top
}

export interface Heading extends Place {
  readonly level: number;
  readonly title: string;
}

export class Structure {
  readonly #root: Element = { role: 'Document', children: [] };
  readonly #known = new Map<string, Element>();
  // By their number in the tree: the elements of a page's marks, or that of an annotation.
  readonly #parents: (Element | readonly Element[])[] = [];

  // The element of a tag: the one that began on an earlier page, if it has an id that was seen before.
  element(tag: Tag, parent = this.#root): Element {
    const known = tag.id === undefined ? undefined : this.#known.get(tag.id);
    if (known) return known;
    const element: Element = { role: tag.role, tag, children: [] };
    parent.children.push(element);
    if (tag.id !== undefined) this.#known.set(tag.id, element);
    return element;
  }

  // A link often comes in several pieces, one after the other.
  link(target: string, parent = this.#root): Element {
    const last = parent.children.at(-1);
    if (last && 'role' in last && last.target === target) return last;
    const element: Element = { role: 'Link', target, children: [] };
    parent.children.push(element);
    return element;
  }

  // Both give the number by which the page or the annotation has to say that it is known here.
  addPage(marks: readonly Element[]): number {
    return this.#parents.push(marks) - 1;
  }
  addAnnotation(annotation: Annotation, element: Element): number {
    element.children.push(annotation);
    return this.#parents.push(element) - 1;
  }

  // In the order of the text, for the outline.
  *headings({ role, children }: Element = this.#root): Generator<Heading> {
    const level = /^H(\d)$/.exec(role)?.[1], marks = level ? [...marksOf(children)] : [], place = marks.find((mark) => mark.place)?.place;
    const title = marks.map(({ text }) => text).join('').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
    if (place && title) yield { level: Number(level), title, ...place };
    else for (const child of children) if ('role' in child) yield* this.headings(child);
  }

  // Writes the tree, if there is any, or if there has to be one.
  finish(file: PdfFile, always = false): Ref | undefined {
    if (!this.#root.children.length && !always) return undefined;
    const tree = file.reserve();
    const refs = new Map<Element, Ref>();
    const kid = (child: Element['children'][number], parent: Ref): PdfValue => ('role' in child ? add(child, parent)
      : 'mark' in child ? { Type: name('MCR'), Pg: child.page, MCID: child.mark } : { Type: name('OBJR'), Pg: child.page, Obj: child.annotation });
    const add = (element: Element, parent: Ref): Ref => {
      const ref = file.reserve();
      refs.set(element, ref);
      return file.add({
        Type: name('StructElem'), S: name(element.role), P: parent, Alt: element.tag?.alt, A: attributesOf(element.tag), K: element.children.map((child) => kid(child, ref)),
      }, ref);
    };
    const root = add(this.#root, tree);
    const parents = this.#parents.flatMap((known, number): PdfValue[] => [number, 'role' in known ? refs.get(known)! : known.map((element) => refs.get(element)!)]);
    return file.add({ Type: name('StructTreeRoot'), K: root, ParentTree: { Nums: parents }, ParentTreeNextKey: this.#parents.length }, tree);
  }
}

// What a cell of a table spans, and what a head is the head of (14.8.5.7).
function attributesOf({ role, columns = 1, rows = 1, scope = 'Column' }: Partial<Tag> = {}): PdfValue | undefined {
  if (role !== 'TH' && (role !== 'TD' || (columns < 2 && rows < 2))) return undefined;
  return { O: name('Table'), Scope: role === 'TH' ? name(scope) : undefined, ColSpan: columns > 1 ? columns : undefined, RowSpan: rows > 1 ? rows : undefined };
}

function* marksOf(children: Element['children']): Generator<Mark> {
  for (const child of children) {
    if ('role' in child) yield* marksOf(child.children);
    else if ('mark' in child) yield child;
  }
}
