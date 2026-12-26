// What longer commands are written with: collects their operations, each made on the document as the ones before leave it.
// It leaves out those that would change nothing, for whatever is said again overrules what others say at the same time.
import { entryOf, setEntry } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { apply, get, mapPath, samePath, type Op, type Path } from '../../document/op.ts';
import { difference, edited, type Splice } from '../../text/edit/index.ts';
import { blockLength, inlineLength, isParagraph, isRichText, type RichText } from '../../text/text.ts';

export class Draft<D> {
  readonly ops: Op[] = [];
  #document: D;
  // What was made anew on the way to where the last operation was, and has not been given to anybody since: further operations go right
  // into it, or a thousand drawings that are moved would each make the list of them anew.
  #own: { readonly path: Path; readonly parts: object[] } = { path: [], parts: [] };

  constructor(document: D) {
    this.#document = document;
  }

  get document(): D {
    this.#own.parts.length = 0;
    return this.#document;
  }

  get<T>(path: Path): T | undefined {
    if (path.length < this.#own.parts.length && samePath(path, this.#own.path.slice(0, path.length))) this.#own.parts.length = path.length;
    return get(this.#document, path) as T | undefined;
  }

  add(...ops: readonly (Op | readonly Op[])[]): void {
    for (const op of ops.flat()) {
      this.#apply(op);
      this.ops.push(op);
    }
  }

  #apply(op: Op): void {
    const { path } = op, made = this.#own.parts, parts: object[] = [];
    let part: unknown = this.#document;
    for (const [depth, key] of path.entries()) {
      if (typeof part !== 'object' || part === null || isRichText(part) || (Array.isArray(part) && !(typeof key === 'number' && key in part))) {
        this.#own = { path: [], parts: [] };
        this.#document = apply(this.#document, op);  // into a text, or nowhere, which it says
        return;
      }
      parts.push(made[depth] === part ? part : Array.isArray(part) ? [...part] : { ...part });
      part = get(part, [key]);
    }
    const next = apply(part, { ...op, path: [] });
    if (next === part) return;
    for (const [depth, own] of parts.entries()) {
      const key = path[depth]!, value = parts[depth + 1] ?? next;
      if (Array.isArray(own)) own[key as number] = value;
      else if (value === undefined) delete (own as Record<string, unknown>)[key];
      else setEntry(own as Record<string, unknown>, String(key), value);
    }
    this.#document = (parts[0] ?? next) as D;
    this.#own = { path, parts };
  }

  // Sets a property, or takes it away. If there is nothing yet for it to be a property of, that comes with it.
  set(path: Path, value: unknown): void {
    if (equal(get(this.#document, path), value)) return;
    let depth = path.length;
    while (depth > 1 && get(this.#document, path.slice(0, depth - 1)) === undefined) depth--;
    this.add({ path: path.slice(0, depth), set: path.slice(depth).reduceRight((inner: unknown, key) => ({ [key]: inner }), value) });
  }

  // Several properties of one thing. Those that are undefined are taken away, those that are not named stay.
  patch(path: Path, values: object): void {
    for (const [key, value] of Object.entries(values)) this.set([...path, key], value);
  }

  insert(path: Path, at: number, items: readonly unknown[]): void {
    if (items.length) this.add({ path, at, remove: 0, insert: items });
  }

  remove(path: Path, at: number, count = 1): void {
    if (count) this.add({ path, at, remove: count, insert: [] });
  }

  // `to` is counted without what is moved.
  move(path: Path, from: number, count: number, to: number): void {
    if (from !== to && count) this.add({ path, move: from, count, to });
  }

  // Makes what is at a path into something else by setting only the properties, however deep, that are not the same. The
  // letters of a text have to be, for then it is only their formatting that is changed.
  turn(path: Path, next: unknown): void {
    const old = this.get<unknown>(path);
    if (equal(old, next)) return;
    if (isRichText(old) && isRichText(next)) return this.add(reformat(path, old, next));
    if (Array.isArray(old) && Array.isArray(next)) return this.become(path, next);
    if (!isPlain(old) || !isPlain(next) || isAnother(old, next)) return this.set(path, next);
    for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) this.turn([...path, key], entryOf(next, key));
  }

  // Makes a list into another one, leaving alone what they have in common at both ends. If the same is in it in another
  // order, by one stretch having gone elsewhere, it is moved. Where things of the same ids stand in it, they are changed.
  become(path: Path, next: readonly unknown[]): void {
    const old = this.get<readonly unknown[]>(path) ?? [];
    let head = 0, tail = 0;
    while (head < old.length && head < next.length && equal(old[head], next[head])) head++;
    while (tail < old.length - head && tail < next.length - head && equal(old.at(-1 - tail), next.at(-1 - tail))) tail++;
    const before = old.slice(head, old.length - tail), after = next.slice(head, next.length - tail);
    if (!before.length && !after.length) return;
    const by = before.length === after.length ? before.findIndex((_, i) => i > 0 && before.every((item, j) => equal(item, after[(j + i) % after.length]))) : -1;
    // Turned round by some: the shorter of the two stretches moves over the other.
    if (by > 0 && by <= before.length / 2) this.move(path, head + before.length - by, by, head);
    else if (by > 0) this.move(path, head, before.length - by, head + by);
    else if (before.length === after.length && before.every((item, i) => isSame(item, after[i]))) after.forEach((item, i) => this.turn([...path, head + i], item));
    else this.add({ path, at: head, remove: before.length, insert: after });
  }

  // Where what was at a path when the command began is now; undefined if it is gone.
  now(path: Path): Path | undefined {
    let place: Path | undefined = path;
    for (const op of this.ops) place &&= mapPath(place, op);
    return place;
  }
}

const isPlain = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value) && !ArrayBuffer.isView(value) && !isRichText(value);

// What says by its `type` what it is, or by which one of some properties it has: outlines, colors, distances of lines, sizes
// of bullets. Property by property two people could leave it with several of them, or none.
const EITHER = [['preset', 'custom'], ['rgb', 'theme', 'system', 'preset', 'indexed', 'auto'], ['multiple', 'atLeast', 'exactly'], ['relative', 'points']], WITH_THEM = ['adjust', 'changes'];
const isAnother = (old: object, next: object): boolean => entryOf(old as Record<string, unknown>, 'type') !== entryOf(next as Record<string, unknown>, 'type')
  || EITHER.some((names) => [old, next].every((one) => Object.keys(one).every((key) => names.includes(key) || WITH_THEM.includes(key))) && names.some((name) => Object.hasOwn(old, name) !== Object.hasOwn(next, name)));

const isSame = (a: unknown, b: unknown): boolean => isPlain(a) && isPlain(b) && a['id'] === b['id'];

// The operation that gives a text the formatting of another with the same letters in the same runs.
function reformat(path: Path, old: RichText, next: RichText): readonly Op[] {
  const splices: Splice[] = [];
  let at = 0;
  for (const [i, block] of old.blocks.entries()) {
    const other = next.blocks[i];
    if (isParagraph(block) && isParagraph(other)) {
      const paragraph = difference(block.props, other.props), end = at + blockLength(block);
      let offset = at;
      const say = (length: number, props: ReturnType<typeof difference>): void => {
        if (length && (props || paragraph)) splices.push({ at: offset, retain: length, ...(props && { props }), ...(paragraph && { paragraph }) });
        offset += length;
      };
      for (const [j, inline] of block.content.entries()) say(inlineLength(inline), difference(inline.props, other.content[j]?.props ?? inline.props));
      say(end - offset, difference(block.mark ?? {}, other.mark ?? {}));
    }
    at += blockLength(block);
  }
  return edited(path, splices);
}
