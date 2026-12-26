// What a deletion takes with it elsewhere in the document. The headers of a section that ends no more are those of the text
// it was; and of a pair of markers in two texts, such as a bookmark around several cells, one half goes with the other.
import { applyAll, type Op, type Path, type TextPosition } from '../../core/document/op.ts';
import * as core from '../../core/text/edit/index.ts';
import { mapSelection, piecesIn, select, textOf, textsIn, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { embeds, isParagraph, type Embed, type RichText } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { isInLine } from './check.ts';
import { markerKey, removeMarkers } from './marks.ts';
import { headersKept } from './sections.ts';

export function whole(document: WordDocument, edit: TextEdit): TextEdit {
  if (!edit.ops.some((op) => 'move' in op || takesAway(op))) return edit;
  const complete = { ...edit, ops: [...headersKept(document, edit.ops), ...edit.ops] }, gone = new Set<string>();
  const after = applyAll(document, complete.ops, (value, op) => { if (takesAway(op)) for (const key of markersTaken(value, op)) gone.add(key); });
  if (!gone.size) return complete;
  const left = new Map<string, Set<string>>();
  for (const { text } of textsIn(after)) {
    for (const { embed } of embeds(text)) {
      const key = markerKey(embed);
      if (key !== undefined && gone.has(key)) left.set(key, (left.get(key) ?? new Set()).add(embed.type));
    }
  }
  // The end of a comment is enough to say where it is.
  const halves = new Set([...left].filter(([, types]) => types.size === 1 && !types.has('commentEnd')).map(([key]) => key));
  if (!halves.size) return complete;
  const ops = removeMarkers(after, (embed) => halves.has(markerKey(embed) ?? ''));
  return { ...complete, ops: [...complete.ops, ...ops], selection: mapSelection(complete.selection, ops, after) };
}
export const wholeOps = (document: WordDocument, ops: readonly Op[]): Op[] => [...whole(document, { ops, selection: select([], 0, 0) }).ops];

const takesAway = (op: Op): boolean => ('delta' in op ? op.delta.some((item) => 'delete' in item) : 'insert' in op ? op.remove > 0 : 'set' in op && (typeof op.path.at(-1) === 'number' || op.path.at(-1) === 'content'));

// The pairs of which something is in what an operation takes away.
function* markersTaken(value: unknown, op: Op): Generator<string> {
  if ('delta' in op) {
    let at = 0;
    for (const item of op.delta) {
      if ('delete' in item) {
        for (const { embed } of piecesIn(value as RichText, at, at + item.delete)) if (embed) yield* markersOf(embed);
        at += item.delete;
      } else if ('retain' in item) at += item.retain;
    }
  } else if ('insert' in op) yield* markersOf((value as readonly unknown[]).slice(op.at, op.at + op.remove));
  else yield* markersOf(value);
}

function* markersOf(value: unknown): Generator<string> {
  const key = typeof value === 'object' && value !== null && 'type' in value ? markerKey(value as Embed) : undefined;
  if (key !== undefined) yield key;
  for (const { text } of textsIn(value)) {
    for (const { embed } of embeds(text)) {
      const key = markerKey(embed);
      if (key !== undefined) yield key;
    }
  }
}

// Core's commands that may take the place of a selection.
export const insertEmbed = (document: WordDocument, selection: TextSelection, embed: Embed, props?: CharacterProps): TextEdit => whole(document, core.insertEmbed(document, selection, embed, props));
// Between paragraphs there is nothing in a text that is a part of a line.
export function insertFragment(document: WordDocument, selection: TextSelection, fragment: RichText): TextEdit {
  const inserted = isInLine(document, selection.focus.path) ? { blocks: fragment.blocks.filter(isParagraph) } : fragment;
  return whole(document, core.insertFragment(document, selection, inserted));
}

// Puts what is between two offsets of a text before a third, where a paragraph begins or something that stands between paragraphs.
export function moveStretch(document: WordDocument, selection: TextSelection, path: Path, from: number, to: number, at: number): TextEdit {
  const moved = core.moveStretch(textOf(document, path), from, to, at);
  if (!moved) return { ops: [], selection };
  const ops = moved.steps.map((step): Op => ({ path, ...step })), mapped = mapSelection(selection, ops, document);
  // What was in it goes along.
  const follow = (place: TextPosition, other: TextPosition): TextPosition => {
    const nested = place.path.length > path.length, offset = nested ? (place.path[path.length] as number) : place.offset;
    if (!path.every((key, i) => key === place.path[i]) || offset < from || offset >= to) return other;
    const now = moved.placeOf(offset);
    return nested ? { ...place, path: [...path, now, ...place.path.slice(path.length + 1)] } : { ...place, offset: now };
  };
  return whole(document, { ops, selection: { ...mapped, anchor: follow(selection.anchor, mapped.anchor), focus: follow(selection.focus, mapped.focus) } });
}
