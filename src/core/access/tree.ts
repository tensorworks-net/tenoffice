// What a page, a slide or a window of a sheet says, for those who do not see it: a tree of plain data, which may as well be made
// in a worker. The applications make it from their layouts (src/<application>/layout/access), and layer.ts makes elements of it.
//
// Places and paths go from node to node: a box counts from the nearest box around it, a path from the nearest text around. So a
// paragraph that has only been moved, by a line more above it, has the same children as before, and they need no second look.
import type { Path } from '../document/op.ts';
import type { Rect } from '../paint/scene.ts';

export type AccessRole =
  | 'page' | 'slide' | 'sheet' | 'group'
  | 'header' | 'footer' | 'notes' | 'note' | 'comments' | 'comment'
  | 'heading' | 'paragraph' | 'list' | 'item'
  | 'table' | 'grid' | 'row' | 'cell' | 'columnHeader' | 'rowHeader'
  | 'picture' | 'math' | 'button' | 'radio'
  // in a line of text
  | 'text' | 'link' | 'noteLink' | 'inserted' | 'deleted' | 'marked' | 'checkbox' | 'field' | 'choice';

export interface AccessNode {
  readonly role: AccessRole;
  readonly name?: string;                  // what it is called, where its children do not say so
  readonly description?: string;           // what else there is to know: a formula, who has inserted it
  readonly text?: string;                  // 'text': what it says
  readonly look?: AccessLook;              // and in what letters
  readonly children?: readonly AccessNode[];

  // where it is: from the top left of the nearest box around it, in points
  readonly box?: Rect;
  readonly baseline?: number;              // of a text, from the top of its box, which is as high as the line
  readonly turn?: Turn;                    // about its top left
  readonly unseen?: boolean;               // it is not drawn there: comments, the notes of a speaker
  readonly cuts?: boolean;                 // what goes beyond its box is not to be seen

  // what it is in the document, see `positionOf`
  readonly start?: number;                 // where it starts: from the start of what is around it in the same text
  readonly path?: Path;                    // the steps to it, from what is around it

  readonly level?: number;                 // of a heading or a list, from 1
  readonly ordered?: boolean;              // a list with numbers
  readonly language?: string;
  readonly rtl?: boolean;
  readonly row?: number;                   // of a row or cell, from 0
  readonly column?: number;
  readonly rows?: number;                  // a table: how many there are, though not all of them are here. A cell: how many it covers
  readonly columns?: number;
  readonly url?: string;                   // of a link, as the document has it,
  readonly anchor?: string;                // or a place in the document
  readonly tag?: string;                   // the `id` of the tag that the group which shows it has in the scene of the page,
  readonly continued?: boolean;            // and whether it goes on from an earlier one. A list: from that before the page or column
  readonly id?: string;                    // what others call it by,
  readonly refers?: string;                // and what this one is about: the comment on a text, the note of a number
  readonly checked?: boolean;              // of a box to tick, or a button that stays pressed
  readonly required?: boolean;
  readonly locked?: boolean;               // cannot be changed
  readonly selected?: boolean;
}

export interface AccessLook {
  readonly family: string;
  readonly size: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strike?: boolean;
  readonly raised?: 1 | -1;                // super- and subscript
  readonly features?: readonly string[];   // of OpenType, as in core/paint/scene.ts
  readonly letterSpacing?: number;
  readonly wordSpacing?: number;
}
export type Turn = readonly [a: number, b: number, c: number, d: number]; // the first four numbers of a `Matrix`

// ---- finding one's way ----

export type Trail = readonly AccessNode[]; // a node and all around it, from the outermost

// Where the last node of a trail is in the document: the text it is in and the offset there, or the path of a thing.
export function positionOf(trail: Trail): { readonly path: Path; readonly offset?: number } {
  let path: Path = [], offset: number | undefined;
  for (const node of trail) {
    if (node.start !== undefined) offset = (offset ?? 0) + node.start;
    if (!node.path) continue;
    path = [...path, ...(offset === undefined ? [] : [offset]), ...node.path];
    offset = undefined;
  }
  return offset === undefined ? { path } : { path, offset };
}

// The way to the innermost node at a position in a text or, without an offset, to the thing at a path.
export function trailTo(root: AccessNode, { path, offset }: { readonly path: Path; readonly offset?: number }): Trail | undefined {
  const wanted: Path = offset === undefined ? path : [...path, offset];
  let best: Trail | undefined, depth = -1;
  // `matched` steps of what is wanted lead to the node's text, `base` is where what is around the node starts in that.
  const visit = (node: AccessNode, trail: Trail, matched: number, base: number | undefined): void => {
    let at = matched, start = node.start === undefined ? base : (base ?? 0) + node.start;
    if (node.path) {
      const steps: Path = [...(start === undefined ? [] : [start]), ...node.path];
      if (at + steps.length > wanted.length || !steps.every((step, i) => step === wanted[at + i])) return;
      at += steps.length;
      start = undefined;
    } else if (node.start !== undefined && (typeof wanted[at] !== 'number' || (wanted[at] as number) < start!)) {
      return;
    }
    const own = [...trail, node];
    // Later nodes of the same text begin nearer to the position. The last to begin before it is the one that holds it.
    if (at >= depth && (node.path || node.start !== undefined || !trail.length)) { best = own; depth = at; }
    for (const child of node.children ?? []) if (child.path || child.start !== undefined || child.children) visit(child, own, at, start);
  };
  visit(root, [], 0, undefined);
  return best;
}

type Position = ReturnType<typeof positionOf>;
export const samePosition = (a: Position, b: Position): boolean => a.offset === b.offset && a.path.length === b.path.length && a.path.every((step, i) => step === b.path[i]);

// All that a node says, as somebody hears it who only listens to the text.
export function textIn({ text, name, role, children }: AccessNode): string {
  if (text !== undefined) return text;
  if (role === 'picture' || role === 'math') return name ?? '';
  const parts = children?.map(textIn) ?? [];
  return parts.join(INLINE.has(children?.[0]?.role ?? 'text') ? '' : '\n');
}

export const INLINE: ReadonlySet<AccessRole> = new Set(['text', 'link', 'noteLink', 'inserted', 'deleted', 'marked', 'checkbox', 'field', 'choice', 'math']);

export function* nodesIn(node: AccessNode): Generator<AccessNode> {
  yield node;
  for (const child of node.children ?? []) yield* nodesIn(child);
}
