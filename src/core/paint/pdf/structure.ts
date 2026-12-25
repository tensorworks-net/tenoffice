// What the content of a tagged PDF is: paragraphs, headings, tables… (ISO 32000-1, 14.7). Each element knows the
// stretches of marked content that show it.
import type { Tag } from '../scene.ts';
import { name, type PdfFile, type PdfValue, type Ref } from './file.ts';

export interface Element {
  readonly role: Tag['role'] | 'Document';
  readonly alt?: string;
  readonly children: (Element | { readonly page: Ref; readonly mark: number })[];
}

export class Structure {
  readonly #root: Element = { role: 'Document', children: [] };
  readonly #known = new Map<string, Element>();
  readonly #pages: (readonly Element[])[] = []; // by the page's number in the tree: the elements by the number of their marks

  // The element of a tag: the one that began on an earlier page, if it has an id that was seen before.
  element({ role, alt, id }: Tag, parent = this.#root): Element {
    const known = id === undefined ? undefined : this.#known.get(id);
    if (known) return known;
    const element: Element = { role, alt, children: [] };
    parent.children.push(element);
    if (id !== undefined) this.#known.set(id, element);
    return element;
  }

  // The marks a page has made. Gives the number under which the page has to say they are kept.
  addPage(page: Ref, marks: readonly Element[]): number {
    for (const [mark, element] of marks.entries()) element.children.push({ page, mark });
    return this.#pages.push(marks) - 1;
  }

  // Writes the tree, if there is any.
  finish(file: PdfFile): Ref | undefined {
    if (!this.#root.children.length) return undefined;
    const tree = file.reserve();
    const refs = new Map<Element, Ref>();
    const add = (element: Element, parent: Ref): Ref => {
      const ref = file.reserve();
      refs.set(element, ref);
      const kids = element.children.map((child): PdfValue => ('role' in child ? add(child, ref) : { Type: name('MCR'), Pg: child.page, MCID: child.mark }));
      return file.add({ Type: name('StructElem'), S: name(element.role), P: parent, Alt: element.alt, K: kids }, ref);
    };
    const root = add(this.#root, tree);
    const parents = this.#pages.flatMap((marks, page): PdfValue[] => [page, marks.map((element) => refs.get(element)!)]);
    return file.add({ Type: name('StructTreeRoot'), K: root, ParentTree: { Nums: parents }, ParentTreeNextKey: this.#pages.length }, tree);
  }
}
