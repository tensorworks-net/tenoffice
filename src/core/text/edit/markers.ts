// Markers: objects that show nothing and take up no room, a start and an end around the text that something holds for. What
// their type is called says so: 'commentStart' and 'commentEnd'. Those with an id go together by it and may overlap
// others; those without are nested.
import { inlineLength, isParagraph, blockStarts, type Block, type Embed, type RichText } from '../text.ts';

export const isMarker = ({ type }: Embed): boolean => type.endsWith('Start') || type.endsWith('End');

export interface Pair {
  readonly start: number;                  // offsets of the two
  readonly end: number;
  readonly embed: Embed;                   // the start
}
export interface Markers {
  readonly pairs: readonly Pair[];         // by start
  readonly at: ReadonlyMap<number, Pair>;  // by the offsets of both ends
  readonly loose: readonly { readonly offset: number; readonly embed: Embed }[]; // halves without the other
}

interface Found { readonly offset: number; readonly embed: Embed }
const inBlocks = new WeakMap<Block, readonly Found[]>();
const NOTHING: readonly Found[] = [];

function markersOf(block: Block): readonly Found[] {
  let found = inBlocks.get(block);
  if (found) return found;
  const list: Found[] = [];
  if (!isParagraph(block)) {
    if (isMarker(block)) list.push({ offset: 0, embed: block });
  } else {
    let offset = 0;
    for (const inline of block.content) {
      if (inline.embed && isMarker(inline.embed)) list.push({ offset, embed: inline.embed });
      offset += inlineLength(inline);
    }
  }
  inBlocks.set(block, (found = list.length ? list : NOTHING));
  return found;
}

// The blocks that have any, by their index. An edit changes a few of the many thousand paragraphs that a long text has, so what was
// found in the text before it still holds for all others.
type Blocks = RichText['blocks'];
const LONG = 1000;
const marked = new WeakMap<Blocks, readonly number[]>();
let last: WeakRef<Blocks> | undefined;     // the long text that was looked at last

function markedIn(blocks: Blocks): readonly number[] {
  if (blocks.length < LONG) return scan(blocks, 0, blocks.length);
  const old = last?.deref() ?? [], before = marked.get(old) ?? [], least = Math.min(old.length, blocks.length), moved = blocks.length - old.length;
  let from = 0, same = 0;                  // blocks at the start and at the end
  while (from < least && old[from] === blocks[from]) from++;
  while (same < least - from && old[old.length - 1 - same] === blocks[blocks.length - 1 - same]) same++;
  const found = [...before.filter((i) => i < from), ...scan(blocks, from, blocks.length - same), ...before.filter((i) => i >= old.length - same).map((i) => i + moved)];
  marked.set(blocks, found);
  last = new WeakRef(blocks);
  return found;
}

function scan(blocks: Blocks, from: number, to: number): number[] {
  const found: number[] = [];
  for (let i = from; i < to; i++) if (markersOf(blocks[i]!).length) found.push(i);
  return found;
}

const known = new WeakMap<Blocks, Markers>();

export function markersIn(text: RichText): Markers {
  let result = known.get(text.blocks);
  if (!result) known.set(text.blocks, (result = findMarkers(text)));
  return result;
}

function findMarkers(text: RichText): Markers {
  const starts = blockStarts(text);
  const pairs: Pair[] = [], loose: Found[] = [];
  const open = new Map<string, Found[]>(); // by kind, and by kind and id
  for (const index of markedIn(text.blocks)) {
    for (const { offset, embed } of markersOf(text.blocks[index]!)) {
      const here: Found = { offset: starts[index]! + offset, embed };
      const { id } = embed as Embed & { readonly id?: string };
      if (embed.type.endsWith('Start')) {
        const kind = embed.type.slice(0, -5);
        for (const key of id === undefined ? [kind] : [kind, `${kind} ${id}`]) {
          const list = open.get(key);
          if (list) list.push(here);
          else open.set(key, [here]);
        }
        continue;
      }
      const kind = embed.type.slice(0, -3);
      const start = open.get(id === undefined ? kind : `${kind} ${id}`)?.pop();
      if (start) pairs.push({ start: start.offset, end: here.offset, embed: start.embed });
      else loose.push(here);
    }
  }
  const paired = new Set(pairs.map(({ start }) => start));
  for (const list of open.values()) for (const found of list) if (!paired.has(found.offset)) (paired.add(found.offset), loose.push(found));
  const at = new Map(pairs.flatMap((pair) => [[pair.start, pair], [pair.end, pair]] as const));
  return { pairs: pairs.sort((a, b) => a.start - b.start), at, loose: loose.sort((a, b) => a.offset - b.offset) };
}

// The innermost pair of a type around an offset.
export const pairAround = (text: RichText, offset: number, type: string): Pair | undefined =>
  markersIn(text).pairs.findLast(({ start, end, embed }) => embed.type === type && start < offset && offset <= end);
