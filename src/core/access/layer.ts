// The tree of a page as elements beside its canvas: not to be seen, but there for screen readers, for the search of the browser, its
// translation and its voice. Each element is at the place of what it stands for, so what they mark and what fingers find is right.
//
// Put `element` into the element that the canvas is in, after it, and hide the canvas itself (`aria-hidden`). It lies above the
// canvas and gets what the pointer does, for only so do fingers find something with a screen reader on: listen for that on
// the element around both. As over a canvas, `preventDefault` on `mousedown` keeps the focus in the text field; an application
// that only shows documents may leave it, and then text can be selected and copied.
//
// Only what has changed is touched, for a screen reader reads elements that are new, or loses its place in those that are gone.
import { entryOf } from '../entries.ts';
import { equal } from '../equal.ts';
import type { FontNames } from '../fonts/css.ts';
import { CLASS, elementFor, isLines, LINE_END, linesIn, referring, RULES, topOfLines, type ElementLook, type InLine, type Measure } from './elements.ts';
import { pairs } from './pairs.ts';
import { nodesIn, positionOf, samePosition, trailTo, type AccessNode, type Trail } from './tree.ts';
import { ENGLISH, type AccessWords } from './words.ts';

export interface AccessLayerOptions {
  readonly words?: AccessWords;
  readonly fonts?: FontNames;              // those the canvas is painted with
  // Somebody has done something with an element by a screen reader: followed a link, ticked a box, wants the caret in a paragraph.
  // `offset` counts in the text `path` leads to, `path` alone is a thing. Without this links lead where they say.
  readonly activate?: (place: ReturnType<typeof positionOf>, trail: Trail) => void;
}

interface Mounted {
  node: AccessNode;
  look: ElementLook;
  place: InLine | undefined;
  children: Mounted[];
  readonly element: HTMLElement;
  readonly parent: Mounted | undefined;
}

let count = 0;
// Not an `OffscreenCanvas`, and told of a font only when it is another: Firefox and Safari take far longer for either.
let pen: CanvasRenderingContext2D | undefined, inHand = '';
const measure: Measure = (text, font, features) => {
  pen ??= document.createElement('canvas').getContext('2d')!;
  const wanted = `${font} ${features.join()}`;
  if (inHand !== wanted) {
    inHand = wanted;
    pen.font = font;
    pen.fontKerning = features.includes('-kern') ? 'none' : 'normal';
    pen.letterSpacing = features.includes('-liga') ? '0.0001px' : '0px'; // which turns ligatures off
    pen.textRendering = 'geometricPrecision';
  }
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent, width } = pen.measureText(text);
  return { ascent, descent, width, onPixels: /Chrom(?:e|ium)\//.test(navigator.userAgent) }; // Firefox and Safari have them anywhere
};

const known = new WeakMap<Document, CSSStyleSheet>();

export class AccessLayer {
  readonly element: HTMLElement;
  readonly #options: AccessLayerOptions;
  readonly #words: AccessWords;
  readonly #prefix = `access${++count}-`;
  readonly #mounted = new WeakMap<Node, Mounted>();
  readonly #referring = new Set<Mounted>(); // those with something elsewhere on the page about them
  #root: Mounted | undefined;
  #following: HTMLElement | undefined;
  #followed = 0;

  constructor(options: AccessLayerOptions = {}, page: Document = document) {
    this.#options = options;
    this.#words = options.words ?? ENGLISH;
    this.element = page.createElement('div');
    this.element.className = CLASS;
    this.element.addEventListener('click', this.#clicked);
    if (!known.has(page)) {
      const sheet = new (page.defaultView ?? globalThis).CSSStyleSheet();
      sheet.replaceSync(RULES);
      known.set(page, sheet);
      page.adoptedStyleSheets = [...page.adoptedStyleSheets, sheet];
    }
  }

  // Shows a tree, or what is new in it since the last time. `scale` is how many pixels a point has.
  show(node: AccessNode | undefined, scale = 1): void {
    const { element } = this, { width = 0, height = 0 } = node?.box ?? {}, style = `width:${width}px;height:${height}px;transform:scale(${scale})`;
    if (element.style.cssText !== style) element.style.cssText = style;
    const root = this.#root;
    if (root?.node === node) return;
    const look = node && this.#lookOf(node, ALONE, root);
    if (node && look && look.tag === root?.look.tag) {
      this.#update(root, node, ALONE, look);
    } else {
      root?.element.remove();
      this.#root = node && this.#create(node, undefined, ALONE);
      if (this.#root) element.append(this.#root.element);
    }
    if (node) this.#refer(node);
  }

  // Leads from a number to its note and from a text to what is said about it, as far as that is on the same page.
  #refer(root: AccessNode): void {
    if (!this.#referring.size) return;
    const ids = new Set<string>();
    for (const { id } of nodesIn(root)) if (id) ids.add(id);
    for (const mounted of this.#referring) {
      const { node, element } = mounted, attributes = referring(node, this.#prefix, ids);
      for (const name in attributes) {
        const value = entryOf(attributes, name);
        if (value === undefined) element.removeAttribute(name);
        else if (element.getAttribute(name) !== value) element.setAttribute(name, value);
      }
      if (!node.refers || !this.element.contains(element)) this.#referring.delete(mounted);
    }
  }

  // The element at a position in the document: of the innermost node there.
  elementAt(position: ReturnType<typeof positionOf>): HTMLElement | undefined {
    const trail = this.#root && trailTo(this.#root.node, position);
    return trail && this.#mountedOf(trail)?.element;
  }

  #mountedOf(trail: Trail): Mounted | undefined {
    let mounted = this.#root;
    for (const [i, node] of trail.slice(1).entries()) mounted = mounted?.children[trail[i]!.children!.indexOf(node)];
    return mounted;
  }

  // The node that an element, or one in it, stands for, with those around it.
  trailOf(target: Node | null): Trail {
    let node = target;
    while (node && node !== this.element && !this.#mounted.has(node)) node = node.parentNode;
    const trail: AccessNode[] = [];
    for (let mounted = node ? this.#mounted.get(node) : undefined; mounted; mounted = mounted.parent) trail.unshift(mounted.node);
    return trail;
  }

  // Lets the field that has the focus speak for an element here: the active cell of a sheet, a drawing that is selected. Then a
  // screen reader says that one when it changes. With no position, or one that is not to be seen, the field speaks for itself, as it
  // does with text.
  follow(field: HTMLElement, position: ReturnType<typeof positionOf> | undefined): void {
    this.#following = field;
    const trail = position && this.#root && trailTo(this.#root.node, position), found = trail && samePosition(positionOf(trail), position) ? this.#mountedOf(trail) : undefined;
    if (!found) {
      for (const name of ['aria-activedescendant', 'aria-controls']) field.removeAttribute(name);
      return;
    }
    this.element.id ||= `${this.#prefix}all`;
    found.element.id ||= `${this.#prefix}active${++this.#followed}`; // each its own, or nobody would notice the change
    field.setAttribute('aria-controls', this.element.id);
    if (field.getAttribute('aria-activedescendant') !== found.element.id) field.setAttribute('aria-activedescendant', found.element.id);
  }

  close(): void {
    if (this.#following) this.follow(this.#following, undefined);
    this.element.remove();
    this.#root = undefined;
  }

  // Screen readers click without having pressed anything. What a pointer does comes to the application anyway.
  readonly #clicked = (event: MouseEvent): void => {
    const { activate } = this.#options;
    if (!activate) return;
    event.preventDefault();
    if (event.detail > 0) return;
    const trail = this.trailOf(event.target as Node | null);
    if (trail.length) activate(positionOf(trail), trail);
  };

  // ---- elements ----

  // `old`: what may have been the same, for letters take time to measure.
  #lookOf(node: AccessNode, { inGrid, places }: Around, old?: Mounted): ElementLook {
    const { fonts } = this.#options, place = places?.get(node);
    if (old && equal(old.place, place) && isAlike(old.node, node)) return old.look;
    return elementFor(node, { words: this.#words, prefix: this.#prefix, inGrid, measure, ...(fonts && { fonts }), ...(place && { place }) });
  }

  #create(node: AccessNode, parent: Mounted | undefined, around: Around): Mounted {
    const look = this.#lookOf(node, around), element = this.element.ownerDocument.createElement(look.tag), place = around.places?.get(node);
    const mounted: Mounted = { node, look, place, children: [], element, parent };
    for (const name in look.attributes) element.setAttribute(name, entryOf(look.attributes, name)!);
    if (look.style) element.style.cssText = look.style;
    if (place?.ends) element.className = LINE_END;
    if (node.text !== undefined) element.textContent = node.text;
    this.#mounted.set(element, mounted);
    if (node.refers) this.#referring.add(mounted);
    this.#fill(mounted, undefined, around);
    return mounted;
  }

  #update(mounted: Mounted, node: AccessNode, around: Around, look: ElementLook): void {
    const { element, node: before, look: old, place: was } = mounted, place = around.places?.get(node);
    if (before === node && !around.places) return;
    if (old !== look) {
      for (const name in old.attributes) if (!(Object.hasOwn(look.attributes, name))) element.removeAttribute(name);
      for (const name in look.attributes) if (entryOf(old.attributes, name) !== entryOf(look.attributes, name)) element.setAttribute(name, entryOf(look.attributes, name)!);
      if (old.style !== look.style) element.style.cssText = look.style;
    }
    if (was?.ends !== place?.ends) element.classList.toggle(LINE_END, place?.ends === true);
    if (node.text !== undefined && before.text !== node.text) {
      if (element.firstChild) element.firstChild.nodeValue = node.text; // the same node, for who is in the middle of reading it
      else element.textContent = node.text;
    }
    Object.assign(mounted, { node, look, place });
    if (node.refers) this.#referring.add(mounted);
    this.#fill(mounted, before, around);
  }

  // Its children, each in its place.
  #fill(mounted: Mounted, before: AccessNode | undefined, { inGrid, places }: Around): void {
    const { node, element, children: old } = mounted, { children = NONE, rtl, box, role } = node;
    // In a link the places are those in the paragraph, and may be others though all that is in the link is the same.
    if (before?.children === children && !places && (!rtl || before.box?.width === box?.width)) return;
    if (!children.length && !old.length) return;
    const own = places ?? (isLines(children) ? linesIn(children, box?.width ?? 0, rtl) : undefined), around: Around = { inGrid: inGrid || role === 'grid', ...(own && { places: own }) };
    const found = pairs(old.map((child) => child.node), children), kept = new Set<Mounted>();
    mounted.children = children.map((child, i) => {
      const was = found[i] === undefined ? undefined : old[found[i]!];
      // The rows and cells of a sheet are told anew every time, and nearly all say what they said.
      if (was && around.inGrid && !own && equal(was.node, child)) {
        kept.add(was);
        was.node = child;
        return was;
      }
      const look = was && this.#lookOf(child, around, was);
      if (!was || !look || was.look.tag !== look.tag) return this.#create(child, mounted, around);
      kept.add(was);
      this.#update(was, child, around, look);
      return was;
    });
    for (const child of old) if (!kept.has(child)) child.element.remove();
    for (const [i, child] of mounted.children.entries()) if (element.childNodes[i] !== child.element) element.insertBefore(child.element, element.childNodes[i] ?? null);
  }
}

// What an element has from those around it.
interface Around {
  readonly inGrid: boolean;
  readonly places?: ReadonlyMap<AccessNode, InLine>; // in the lines of the paragraph
}
const ALONE: Around = { inGrid: false };
const NONE: readonly AccessNode[] = [];

// Whether two nodes are the same but for what is in them. A sheet that is scrolled or in which a cell has changed is told anew.
const isAlike = (a: AccessNode, b: AccessNode): boolean =>
  a === b || (equal({ ...a, children: undefined }, { ...b, children: undefined }) && topOfLines(a.children) === topOfLines(b.children));
