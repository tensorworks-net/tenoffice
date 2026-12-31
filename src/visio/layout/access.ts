// What a page says, as a tree for those who do not see it (core/access): its shapes with their texts in the order in which they stand,
// and of lines what they lead from and to. An entry point of its own, for who does not ask for it need not load it.
import { blockNodes } from '../../core/access/block.ts';
import { inShort } from '../../core/access/describe.ts';
import { ENGLISH, type AccessNode, type AccessWords } from '../../core/access/index.ts';
import { placed } from '../../core/access/place.ts';
import type { Path } from '../../core/document/op.ts';
import { IDENTITY, multiply, type Matrix } from '../../core/paint/scene.ts';
import { placeOf } from '../formula/parse.ts';
import type { Connect, VisioDocument, VisioPage } from '../model.ts';
import { fromCellOf } from '../resolve/connects.ts';
import { hiddenByLayer, hiddenLayers, hiddenWithMembers, matrixOf, sizeOf, type PageSize } from '../resolve/pages.ts';
import { textIn } from '../resolve/shape-functions.ts';
import { pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { environmentFor, type VisioEnvironment } from './environment.ts';
import { shapeText } from './paint.ts';

export interface AccessPageOptions { readonly words?: AccessWords }

const pages = new WeakMap<PageSheets, { readonly key: readonly unknown[]; readonly node: AccessNode }>();
const shapes = new WeakMap<object, { readonly key: readonly unknown[]; readonly node: AccessNode | undefined }>();
const isSame = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((one, i) => one === b[i]);

// The same tree again as long as nothing on the page has changed. The environment is the one it is painted with.
export function accessPage(drawing: VisioDocument, page: VisioPage, environment: VisioEnvironment, { words = ENGLISH }: AccessPageOptions = {}): AccessNode {
  const sheets = pageSheets(drawing, page), index = drawing.pages.indexOf(page), key = [environment, words], known = pages.get(sheets);
  if (known && isSame(known.key, key)) return known.node;
  const node = new Reader(drawing, page, environment, words).page(index);
  pages.set(sheets, { key, node });
  return node;
}

class Reader {
  readonly #page: VisioPage;
  readonly #sheets: PageSheets;
  readonly #size: PageSize;
  readonly #environment: ReturnType<typeof environmentFor>;
  readonly #hidden: ReadonlySet<string>;
  readonly #words: AccessWords;
  readonly #ends = new Map<string, Connect[]>();

  constructor(drawing: VisioDocument, page: VisioPage, environment: VisioEnvironment, words: AccessWords) {
    this.#page = page;
    this.#sheets = pageSheets(drawing, page);
    this.#size = sizeOf(drawing, page);
    this.#environment = environmentFor(drawing, environment);
    this.#hidden = hiddenLayers(this.#sheets);
    this.#words = words;
    for (const end of page.connects ?? []) {
      const list = this.#ends.get(end.from);
      if (list) list.push(end); else this.#ends.set(end.from, [end]);
    }
  }

  page(index: number): AccessNode {
    const { width, height } = this.#size;
    return { role: 'page', name: this.#page.name ?? this.#words.page(`${index + 1}`), path: ['pages', index], box: { x: 0, y: 0, width, height }, rtl: false, children: this.#shapes(this.#sheets.shapes) };
  }

  // What only a master has is part of what is around it.
  #shapes(views: readonly SheetView[]): AccessNode[] {
    return views.flatMap((view) => this.#shape(view, view.index === undefined ? undefined : ['shapes', view.index]) ?? []);
  }

  #shape(view: SheetView, path: Path | undefined): AccessNode | undefined {
    if (view.type === 'guide' || hiddenWithMembers(view)) return undefined;
    const hidden = hiddenByLayer(view, this.#hidden), children = this.#shapes(view.shapes);
    if (hidden && !children.length) return undefined;
    const matrix = matrixOf(view, this.#size), width = view.number('Width') * this.#size.scale, height = view.number('Height') * this.#size.scale, name = hidden ? undefined : this.#nameOf(view);
    const key = [this.#size.scale, this.#environment, this.#words, hidden, name, path?.at(-1), width, height, ...matrix, ...children], known = shapes.get(view.identity);
    if (known && isSame(known.key, key)) return known.node;
    const text = hidden || view.type === 'group' && !view.number('DisplayMode', 2) ? undefined : this.#text(view), at = { ...(path && { path }), ...placed(matrix, { width: Math.abs(width), height: Math.abs(height) }) }, all = [...children, ...(text ? [text] : [])];
    const role = view.type === 'picture' ? 'picture' : 'group', node: AccessNode = all.length ? { role, ...(name && { name }), ...at, children: all } : { role: 'picture', name: name ?? this.#thing(view), ...at };
    shapes.set(view.identity, { key, node });
    return node;
  }

  #thing(view: SheetView): string {
    const { things } = this.#words, called = view.shape?.name?.replace(/[.:]\d+$/, '').trim();
    return called || (view.type === 'picture' ? things.picture : view.type === 'group' ? things.group : view.find(placeOf('BeginX')) ? things.line : things.shape);
  }

  // Of a line that holds on to something, from what to what. Elsewhere the text says it all.
  #nameOf(view: SheetView): string | undefined {
    const ends = this.#ends.get(view.id);
    if (!ends) return undefined;
    const to = (cell: string): string => {
      const other = ends.find((one) => fromCellOf(one) === cell), held = other && this.#sheets.get(other.to), said = held?.text ? inShort(textIn(held), 40) : '';
      return held ? said || this.#thing(held) : '';
    };
    const [from, until] = [to('BeginX'), to('EndX')];
    return from || until ? this.#words.connects(this.#words.things.line, from, until) : undefined;
  }

  #text(view: SheetView): AccessNode | undefined {
    const layout = view.text && shapeText(view, this.#size, this.#environment);
    if (!layout) return undefined;
    const { block, matrix, room, text } = layout, { transform = IDENTITY, width, height } = block, isTurned = transform !== IDENTITY;
    const size = isTurned ? { width: room.height, height: room.width } : { width: Math.max(room.width, width), height: Math.max(room.height, height) }, whole: Matrix = multiply(matrix, transform);
    return { role: 'group', path: ['text'], ...placed(whole, size), children: blockNodes(text, block, { words: this.#words }) };
  }
}
