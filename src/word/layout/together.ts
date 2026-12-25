// Where there are no pages: the things that float by one paragraph, in a window that may be narrower than their page. What lay
// over each other there, a caption on a picture say, stays together. What did not goes below the other if there is no room beside
// it, as in Word's web view.
import type { Rect } from '../../core/paint/scene.ts';
import type { InlineDrawing } from '../model.ts';
import { anchoredSize, placeAnchored, type Surroundings } from './anchors.ts';
import { overlaps, type Obstacles } from './obstacles.ts';

interface Placed {
  readonly drawing: InlineDrawing;
  readonly box: Rect;                      // where its anchor puts it in the window
  readonly line?: Rect;                    // the text it is anchored in, if it would cover that
}

export function placeTogether(floats: readonly Placed[], at: Surroundings, obstacles: Obstacles): readonly Rect[] {
  const { paper } = at, taken: Rect[] = [];
  if (!paper) return floats.map(({ box }) => box);
  const margin = { x: paper.marginLeft, width: paper.width - paper.marginLeft - paper.marginRight };
  const page: Surroundings = { ...at, endless: false, page: { ...at.page, x: 0, width: paper.width }, margin: { ...at.margin, ...margin },
    column: { ...at.column, ...margin } };
  const once = floats.map(({ drawing: { anchor, drawing: { frame } } }) =>
    placeAnchored(anchor!, anchoredSize(anchor!, { width: frame?.width ?? 0, height: frame?.height ?? 0 }, page), page));
  const result = floats.map(({ box }) => box);
  for (const members of groupsOf(once)) {
    const main = members.reduce((best, i) => (area(once[i]!) > area(once[best]!) ? i : best)), scale = once[main]!.width ? result[main]!.width / once[main]!.width : 1;
    for (const i of members) if (i !== main) result[i] = { ...result[i]!, x: result[main]!.x + (once[i]!.x - once[main]!.x) * scale, y: result[main]!.y + (once[i]!.y - once[main]!.y) * scale };
    const whole = around(members.map((i) => result[i]!)), fits = whole.width <= at.page.width;
    const inside = ({ x, width }: Rect): number => Math.max(at.page.x, Math.min(x, at.page.x + at.page.width - width)) - x;
    for (const i of members) result[i] = { ...result[i]!, x: result[i]!.x + inside(fits ? whole : result[i]!) };
    const front = members.filter((i) => floats[i]!.line ?? floats[i]!.drawing.anchor!.wrap !== 'none');
    if (!front.length) continue;             // it is behind the text, or an outline around it
    const box = around(members.map((i) => result[i]!)), texts = front.flatMap((i) => floats[i]!.line ?? []);
    const down = clearOf(clearOf(box, texts), taken, at.page.width < paper.width ? obstacles : undefined);
    taken.push(down);
    for (const i of members) result[i] = { ...result[i]!, y: result[i]!.y + down.y - box.y };
  }
  return result;
}

// The same place, or one further down where it is over none of these.
function clearOf(box: Rect, others: readonly Rect[], obstacles?: Obstacles): Rect {
  let clear = obstacles?.clearOfEarlier(box) ?? box;
  for (const other of others) if (overlaps(clear, other)) clear = { ...clear, y: other.y + other.height };
  return clear.y === box.y ? box : clearOf(clear, others, obstacles);
}

const area = ({ width, height }: Rect): number => width * height;

function around(boxes: readonly Rect[]): Rect {
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
}

// Which of them are over each other, or over another that is, from the topmost on.
function groupsOf(boxes: readonly Rect[]): readonly (readonly number[])[] {
  const groups: number[][] = [];
  for (const [i, box] of boxes.entries()) {
    const own = [i];
    for (let g = groups.length - 1; g >= 0; g--) if (groups[g]!.some((other) => overlaps(box, boxes[other]!))) own.unshift(...groups.splice(g, 1)[0]!);
    groups.push(own);
  }
  const top = (group: readonly number[]): number => Math.min(...group.map((i) => boxes[i]!.y));
  return groups.toSorted((a, b) => top(a) - top(b));
}
