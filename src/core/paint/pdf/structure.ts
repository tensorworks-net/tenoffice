// What the content of a tagged PDF is: paragraphs, headings, tables… (ISO 32000-1, 14.7). Each element knows the
// stretches of marked content that show it, and what these say.
import type { AccessNode } from '../../access/tree.ts';
import type { Tag } from '../scene.ts';
import { name, type PdfFile, type PdfValue, type Ref } from './file.ts';
import { planPage } from './plan.ts';

export type Role = Tag['role'] | 'Document' | 'Link' | 'Form' | 'Annot';
export interface Element {
  role: Role;
  tag?: Partial<Tag>;
  readonly target?: string;                // of a link
  readonly children: (Element | Mark | Annotation)[];
  // Of one that is planned (plan.ts): where it belongs, its number in the order of all, and what belongs in it.
  readonly around?: Element;
  readonly order?: number;
  readonly parts?: Element[];
  isShown?: boolean;                       // it is among the children of the one around it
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
  readonly root: Element = { role: 'Document', children: [], parts: [], isShown: true };
  readonly known = new Map<string, Element>(); // the last one of each tag
  #planned = new Map<string, Element[]>();  // of the page that is drawn, those that are still to come
  #count = 0;
  // By their number in the tree: the elements of a page's marks, or that of an annotation.
  readonly #parents: (Element | readonly Element[])[] = [];

  // The next page, and what it says that is on it.
  startPage(access: AccessNode | undefined): void {
    this.#planned = access ? planPage(access, this) : new Map();
  }

  plan(role: Role, around: Element, tag?: Partial<Tag>): Element {
    const element: Element = { role, tag, children: [], around, order: ++this.#count, parts: [] };
    around.parts?.push(element);
    return element;
  }

  // The element of a tag: the one that is planned for it, that it goes on with, or a new one.
  element(tag: Tag, parent = this.root): Element {
    const { id = '', alt, continued } = tag, planned = this.#planned.get(id)?.shift(), known = planned ?? (continued ? this.known.get(id) : undefined);
    const element = known ?? { role: tag.role, tag, children: [] };
    if (known) show(known);
    else parent.children.push(element);
    if (planned && alt) planned.tag = { ...planned.tag, alt };
    if (id) this.known.set(id, element);
    return element;
  }

  // For the bullet or the number before a paragraph: a part of its own in an item of a list, and of the text anywhere else.
  label(paragraph: Element, tag: Tag): Element {
    const body = paragraph.around, item = body?.role === 'LBody' ? body.around : undefined, [first] = item?.children ?? [];
    if (!item || (first && 'role' in first && first.role === 'Lbl')) return paragraph;
    const label: Element = { role: 'Lbl', tag, children: [] };
    item.children.unshift(label);
    return label;
  }

  // A link often comes in several pieces, one after the other.
  link(target: string, parent = this.root): Element {
    const last = parent.children.at(-1);
    if (last && 'role' in last && last.target === target) return last;
    const element: Element = { role: 'Link', target, children: [] };
    parent.children.push(element);
    return element;
  }

  // A part of its own, for what can be clicked and is no link.
  part(role: Role, parent = this.root): Element {
    const element: Element = { role, children: [] };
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
  *headings({ role, children }: Element = this.root): Generator<Heading> {
    const level = /^H(\d)$/.exec(role)?.[1], marks = level ? [...marksOf(children)] : [], place = marks.find((mark) => mark.place)?.place, title = saidBy(marks);
    if (place && title) yield { level: Number(level), title, ...place };
    else for (const child of children) if ('role' in child) yield* this.headings(child);
  }

  // Writes the tree, if there is any, or if there has to be one.
  finish(file: PdfFile, always = false): Ref | undefined {
    if (!this.root.children.length && !always) return undefined;
    const tree = file.reserve();
    const refs = new Map<Element, Ref>(), notes: [string, Ref][] = [];
    const kid = (child: Element['children'][number], parent: Ref): PdfValue => ('role' in child ? add(child, parent)
      : 'mark' in child ? { Type: name('MCR'), Pg: child.page, MCID: child.mark } : { Type: name('OBJR'), Pg: child.page, Obj: child.annotation });
    const add = (element: Element, parent: Ref): Ref => {
      const ref = file.reserve();
      refs.set(element, ref);
      const id = element.role === 'Note' ? `note${String(notes.length + 1).padStart(6, '0')}` : undefined; // PDF/UA wants them to have one
      if (id) notes.push([id, ref]);
      return file.add({
        Type: name('StructElem'), S: name(element.role), P: parent, ID: id, Alt: element.role === 'Table' ? undefined : element.tag?.alt, A: attributesOf(element), K: element.children.map((child) => kid(child, ref)),
      }, ref);
    };
    const root = add(this.root, tree);
    const parents = this.#parents.flatMap((known, number): PdfValue[] => [number, 'role' in known ? refs.get(known)! : known.map((element) => refs.get(element)!)]);
    return file.add({ Type: name('StructTreeRoot'), K: root, ParentTree: { Nums: parents }, ParentTreeNextKey: this.#parents.length, IDTree: notes.length ? { Names: notes.flat() } : undefined }, tree);
  }
}

// Puts a planned element into the one around it, before those that come later. A row has all its cells, also the empty ones.
function show(element: Element): void {
  const { around, order = 0, role, parts = [] } = element;
  if (element.isShown || !around) return;
  element.isShown = true;
  show(around);
  let at = around.children.length;
  for (let i = at - 1; i >= 0; i--) {
    const child = around.children[i]!;
    if (!('role' in child) || (child.order ?? Infinity) < order) break;
    if (child.order !== undefined) at = i; // what nobody has planned stays behind what it came after
  }
  around.children.splice(at, 0, element);
  if (role === 'TR') parts.forEach(show);
}

// What a table is about, what a cell of it spans, and what a head is the head of (14.8.5.7). An alternative text would be read
// instead of the table.
function attributesOf({ role, tag: { alt, columns = 1, rows = 1, scope = 'Column' } = {} }: Element): PdfValue | undefined {
  if (role === 'Table' && alt) return { O: name('Table'), Summary: alt };
  if (role !== 'TH' && (role !== 'TD' || (columns < 2 && rows < 2))) return undefined;
  return { O: name('Table'), Scope: role === 'TH' ? name(scope) : undefined, ColSpan: columns > 1 ? columns : undefined, RowSpan: rows > 1 ? rows : undefined };
}

// What it says, in one line.
export const textOf = ({ children }: Element): string => saidBy([...marksOf(children)]);
const saidBy = (marks: readonly Mark[]): string => marks.map(({ text }) => text).join('').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();

export function* marksOf(children: Element['children']): Generator<Mark> {
  for (const child of children) {
    if ('role' in child) yield* marksOf(child.children);
    else if ('mark' in child) yield child;
  }
}
