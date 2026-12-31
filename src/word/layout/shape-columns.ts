// Columns across a text frame. Writer can put a section with columns in the frame itself, also in one of a chain.
import type { Shape } from '../../core/drawing/model.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import type { ControlStart, SectionProps } from '../model.ts';
import type { Context, Vertical } from './context.ts';
import { layStory } from './flow.ts';
import type { PageFacts, Story } from './format.ts';
import { levelled } from './note-columns.ts';
import { columnBoxes } from './sections.ts';
import type { Cursor, StoryFragment } from './types.ts';

export interface BoxText {
  readonly fragments: readonly StoryFragment[];
  readonly next?: Cursor;
  readonly height: number;
}

// A section around the whole story. The one empty paragraph after it is usual in Writer.
const sections = new WeakMap<RichText, SectionProps['columns']>();
function around(text: RichText): SectionProps['columns'] {
  const { blocks } = text;
  const first = blocks[0];
  if (first?.type !== 'controlStart' || !(first as ControlStart).columns) return undefined;
  if (sections.has(text)) return sections.get(text);
  const tail = blocks.at(-1), end = blocks.length - (isParagraph(tail) && !tail.content.length ? 2 : 1);
  let depth = 1;
  let columns: SectionProps['columns'];
  for (let i = 1; i <= end; i++) {
    const { type } = blocks[i]!;
    if (type === 'controlStart') depth++;
    if (type === 'controlEnd' && --depth === 0) {
      if (i === end) columns = (first as ControlStart).columns;
      break;
    }
  }
  sections.set(text, columns);
  return columns;
}

interface Known {
  readonly shape: Shape;
  readonly along: number;
  readonly across: number;
  readonly text: BoxText;
}
const known = new WeakMap<Story, Known>();

export function acrossColumns(context: Context, shape: Shape, story: Story, facts: PageFacts, along: number, across: number,
  vertical: Vertical, start?: Cursor, last = true): BoxText | undefined {
  const { columns = 1, columnGap = 0, columnsRtl: rtl } = shape.body ?? {}, inner = around(story.text);
  if (columns <= 1 && !inner) return undefined;
  const previous = !start && known.get(story);
  if (previous && previous.shape === shape && previous.along === along && previous.across === across) return previous.text;
  const outer = columnBoxes({ rtl, columns: { count: Math.min(columns, 45), gap: Math.max(columnGap, 0) } }, { x: 0, width: along });
  const boxes = inner ? outer.flatMap((box) => columnBoxes({ rtl, columns: inner }, box)) : outer;
  const fill = (height: number, spill = false) => {
    const fragments: StoryFragment[] = [];
    let next: Cursor | undefined = start ?? { block: 0 }, forced = false, longest = 0, total = 0;
    for (const [i, { x, width }] of boxes.entries()) {
      if (!next) break;
      // Even where the last column clips it, keep the rest of the story reachable by the caret.
      const open = spill && i === boxes.length - 1;
      const flow = layStory({ context, facts, x, y: 0, width, height: open ? Infinity : height,
        breaks: !open, spaceAbove: !i && !next.block && !next.offset, holdsFloats: true, ...(vertical && { vertical }) }, story, next);
      fragments.push(flow.fragment);
      next = flow.next;
      forced ||= flow.stop === 'column' || flow.stop === 'page';
      longest = Math.max(longest, flow.fragment.height);
      total += flow.fragment.height;
    }
    return { fragments, height: longest, total, forced, ...(next && { next }) };
  };
  const available = Math.max(1, across), first = fill(available, last);
  // A frame fills to its given height. A section balances when it ends. A growing frame uses the least
  // extra height with which all its columns fit.
  const grows = last && shape.body?.fit?.type === 'shape', least = inner || context.document.settings.textRules !== 'writer' ? 0 : available;
  const balance = !first.next && !first.forced && (inner || (grows && first.height > available));
  const text = balance ? levelled(first, Math.max(least, first.total / boxes.length / 2), first.height, fill, (one) => one.height)! : first;
  if (!start && !story.dynamic()) known.set(story, { shape, along, across, text });
  return text;
}
