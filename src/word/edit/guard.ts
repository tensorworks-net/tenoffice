// What may not be changed: what is in a content control that is locked, the control itself, and in a protected document all but
// the places that are there to be filled in. Where tracked changes are what a document is protected for, all may be done, and it is
// for the application to record it.
import { apply, inLetters, type Edit, type Op, type Path } from '../../core/document/op.ts';
import { markersIn, piecesIn, rangeOf, textsIn, type Pair, type TextSelection } from '../../core/text/edit/index.ts';
import type { DeltaItem } from '../../core/text/delta.ts';
import { embedAt, isRichText, textLength, type RichText } from '../../core/text/text.ts';
import type { ControlStart, FieldStart, WordDocument } from '../model.ts';
import { sectionsOf } from './sections.ts';

type Protection = NonNullable<WordDocument['settings']['protection']>['type'];

// A part of a text, or a place in it where something is put in. `comments`: nothing but the marks of comments.
interface Change { readonly from: number; readonly to: number; readonly deletes?: boolean; readonly comments?: boolean }

export function protectionOf({ settings: { protection } }: WordDocument): Protection | undefined {
  return protection?.enforced && protection.type !== 'trackedChanges' ? protection.type : undefined;
}

// Whether the text at a selection may be changed.
export function canEdit(document: WordDocument, selection: TextSelection): boolean {
  const { path, from, to } = rangeOf(document, selection);
  return isFree(document, path, [{ from, to, deletes: from < to }], protectionOf(document));
}

// Whether all of it may be done. What is not in a text always may, such as a style, or ending the protection.
export function mayDo(document: WordDocument, edits: readonly Op[]): boolean {
  const protection = protectionOf(document);
  if (!protection && edits.length > 1 && !hasLocks(document)) return true;
  const ops = inLetters(document, edits);
  for (const [i, op] of ops.entries()) {
    const changes = 'delta' in op ? (text: RichText) => changesIn(text, op.delta) : (text: RichText) => [{ from: 0, to: textLength(text), deletes: true }];
    if (!isFree(document, op.path, changes, protection, 'set' in op)) return false;
    if (i + 1 < ops.length) document = apply(document, op);
  }
  return true;
}

// An edit, or nothing if it may not be done.
export const guarded = <S>(document: WordDocument, selection: S, edit: Edit<S>): Edit<S> => (mayDo(document, edit.ops) ? edit : { ops: [], selection });

function hasLocks(document: WordDocument): boolean {
  for (const { text } of textsIn(document)) if (markersIn(text).pairs.some(isLocked)) return true;
  return false;
}
const isLocked = ({ embed }: Pair): boolean => embed.type === 'controlStart' && ((embed as ControlStart).lock !== undefined || (embed as ControlStart).kind === 'group');

// From the outermost text that is on the way to a path down to the innermost: none may be locked there, and one of them has to be
// open if the document is protected.
function isFree(document: WordDocument, path: Path, changes: readonly Change[] | ((text: RichText) => readonly Change[]), protection: Protection | undefined, sets = false): boolean {
  let value: unknown = document, isOpen = !protection, any = false;
  for (let i = 0; i <= path.length && value !== undefined; i++) {
    const key = path[i];
    if (isRichText(value)) {
      const text = value, here = i === path.length ? (typeof changes === 'function' ? changes(text) : changes) : typeof key === 'number' ? [{ from: key, to: key + 1, deletes: sets && i === path.length - 1 }] : [];
      if (here.some((change) => markersIn(text).pairs.some((pair) => isLockedFor(text, pair, change)))) return false;
      isOpen ||= here.every((change) => isOpenFor(document, path.slice(0, i), text, change, protection!));
      any = true;
    }
    if (key !== undefined) value = isRichText(value) ? (typeof key === 'number' && key < textLength(value) ? embedAt(value, key) : undefined) : (value as Readonly<Record<string, unknown>>)[key];
  }
  return isOpen || !any;
}

function isLockedFor(text: RichText, pair: Pair, { from, to, deletes = false }: Change): boolean {
  if (!isLocked(pair)) return false;
  const { start, end, embed } = pair, { lock = 'content', kind } = embed as ControlStart;
  if (lock !== 'content' && deletes && ((from <= start && to > start) || (from <= end && to > end))) return true;
  if (lock === 'control' || (deletes && from <= start && to > end) || !(from === to ? start < from && from <= end : from < end && to > start + 1)) return false;
  // What is grouped stays as it is but for the controls in it.
  return kind !== 'group' || !markersIn(text).pairs.some((inner) => inner.embed.type === 'controlStart' && inner.start > start && inner.end < end && isWithin(inner, { from, to }));
}

const isWithin = ({ start, end }: Pair, { from, to }: Change): boolean => start < from && end >= to;

function isOpenFor(document: WordDocument, path: Path, text: RichText, change: Change, protection: Protection): boolean {
  const { from, to, deletes, comments } = change, { pairs } = markersIn(text);
  if (protection !== 'forms') {
    return (protection === 'comments' && (comments ?? path[0] === 'comments')) || pairs.some((pair) => pair.embed.type === 'permissionStart' && isWithin(pair, change));
  }
  if (path.length === 1 && path[0] === 'body' && sectionsOf(document).some((section) => section.props.formProtected === false && section.from <= from && to <= section.to)) return true;
  // What the place says of itself, such as that it is ticked, stands at its start.
  return pairs.some((pair) => isPlace(pair) && (isWithin(pair, change) || (pair.start === from && to === from + 1 && !deletes)));
}
const isPlace = ({ embed }: Pair): boolean => embed.type === 'controlStart' || (embed.type === 'fieldStart' && (embed as FieldStart).form !== undefined && (embed as FieldStart).form!.enabled !== false);

function changesIn(text: RichText, delta: readonly DeltaItem[]): Change[] {
  const changes: Change[] = [];
  let at = 0;
  for (const item of delta) {
    if ('insert' in item) {
      changes.push({ from: at, to: at, comments: typeof item.insert === 'object' && item.insert.type.startsWith('comment') });
      continue;
    }
    const from = at, isDeleted = 'delete' in item;
    at += isDeleted ? item.delete : item.retain;
    if (isDeleted) changes.push({ from, to: at, deletes: true, comments: [...piecesIn(text, from, at)].every(({ embed }) => embed?.type.startsWith('comment') === true) });
    else if (item.props || item.paragraph) changes.push({ from, to: at });
  }
  return changes;
}
