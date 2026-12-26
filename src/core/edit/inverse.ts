// What takes an operation back: done after it, all is as it was before.
import type { Editable, Op } from '../document/op.ts';
import { entryOf } from '../entries.ts';
import { equal } from '../equal.ts';
import { append } from '../lists.ts';
import { sliceText, toDelta, type Delta, type DeltaItem, type Patch } from '../text/delta.ts';
import type { RichText } from '../text/text.ts';

// Whether there is anything to it. Formatting that finds everything as it wants it counts.
export function doesSomething(found: unknown, op: Op): boolean {
  if ('set' in op) return !equal(found, op.set);
  if ('delta' in op) return op.delta.some((item) => ('insert' in item ? item.insert !== '' : 'delete' in item ? item.delete : item.retain && [item.props, item.paragraph].some((all) => Object.keys(all ?? {}).length)));
  if ('move' in op) return op.move !== op.to && op.count > 0;
  return 'edit' in op || op.remove > 0 || op.insert.length > 0;
}

// `found` is what is at the path of the operation before it.
export function inverse(found: unknown, op: Op): Op {
  const { path } = op;
  if ('set' in op) return { path, set: found };
  if ('delta' in op) return { path, delta: inverseDelta(found as RichText, op.delta) };
  if ('move' in op) return { path, move: op.to, count: op.count, to: op.move };
  if ('edit' in op) {
    const edit = (found as Editable).inverse?.(op.edit);
    return edit === undefined ? { path, set: found } : { path, edit };
  }
  if (found === undefined) return { path, set: undefined }; // the list was not there either
  return { path, at: op.at, remove: op.insert.length, insert: (found as readonly unknown[]).slice(op.at, op.at + op.remove) };
}

function inverseDelta(text: RichText, delta: Delta): Delta {
  const back: DeltaItem[] = [];
  let at = 0;                              // in the text as it was
  for (const item of delta) {
    if ('insert' in item) {
      back.push({ delete: typeof item.insert === 'string' ? item.insert.length : 1 });
      continue;
    }
    const length = 'delete' in item ? item.delete : item.retain;
    if ('delete' in item) append(back, toDelta(sliceText(text, at, at + length)));
    else if (item.props || item.paragraph) for (const piece of toDelta(sliceText(text, at, at + length))) keep(back, piece as Piece, item);
    else back.push({ retain: length });
    at += length;
  }
  return back;
}

type Piece = Extract<DeltaItem, { insert: unknown }>;
type Kept = Extract<DeltaItem, { retain: number }>;

// A piece that stays, but looks as it did before it was formatted. Several that need the same become one.
function keep(back: DeltaItem[], { insert, props, paragraph }: Piece, change: Kept): void {
  const isBlock = typeof insert !== 'string' && insert.block === true, last = back.at(-1);
  const now = {
    ...(!isBlock && change.props && { props: valuesOf(change.props, props) }),
    ...(insert === '\n' && change.paragraph && { paragraph: valuesOf(change.paragraph, paragraph) }),
  };
  const retain = typeof insert === 'string' ? insert.length : 1;
  if (last && 'retain' in last && equal({ props: last.props, paragraph: last.paragraph }, { props: now.props, paragraph: now.paragraph })) {
    back[back.length - 1] = { ...last, retain: last.retain + retain };
  } else back.push({ retain, ...now });
}

const valuesOf = <P extends object>(change: Patch<P>, before: P | undefined): Patch<P> =>
  Object.fromEntries(Object.keys(change).map((key) => [key, entryOf(before ?? {}, key) ?? null])) as Patch<P>;
