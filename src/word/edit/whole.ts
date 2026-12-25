// What a deletion takes with it elsewhere in the document. The headers of a section that ends no more are those of the text
// it was; and of a pair of markers in two texts, such as a bookmark around several cells, one half goes with the other.
import { apply, get, type Op } from '../../core/document/op.ts';
import * as core from '../../core/text/edit/index.ts';
import { mapSelection, piecesIn, select, textsIn, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { embeds, type Embed, type RichText } from '../../core/text/text.ts';
import type { WordDocument } from '../model.ts';
import { markerKey, removeMarkers } from './marks.ts';
import { headersKept } from './sections.ts';

export function whole(document: WordDocument, edit: TextEdit): TextEdit {
  if (!edit.ops.some(takesAway)) return edit;
  const complete = { ...edit, ops: [...headersKept(document, edit.ops), ...edit.ops] }, gone = new Set<string>();
  let after = document;
  for (const op of complete.ops) {
    if (takesAway(op)) for (const key of markersTaken(after, op)) gone.add(key);
    after = apply(after, op);
  }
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
function* markersTaken(document: WordDocument, op: Op): Generator<string> {
  const value = get(document, op.path);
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
export const insertFragment = (document: WordDocument, selection: TextSelection, fragment: RichText): TextEdit => whole(document, core.insertFragment(document, selection, fragment));
