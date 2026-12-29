// A flowchart of Mermaid's as shapes and lines that are attached to them. It lays itself out on a page of its own and goes from there to
// where it is wanted. On a board it is made of what Excalidraw has: a group is a frame of dashes there, and elsewhere a container.
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import type { Rect } from '../../core/paint/scene.ts';
import type { Color } from '../../core/color.ts';
import type { Fill } from '../../core/drawing/model.ts';
import { isBoard } from '../board.ts';
import { blankDrawing } from '../blank.ts';
import {
  deleteShapes, frameOf, insertShapes, makeContainer, pasteShapes, selectShapes, setContainer, tidyShapes, type Made, pathTo, viewAt, type NewLine, type NewShape, type ShapeLook, type ShapeSelection,
} from '../edit/index.ts';
import { HEAD_NUMBERS } from '../layout/heads.ts';
import { settled } from '../edit/settle.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import type { Flowchart, FlowGroup, FlowLink, FlowNode, NodeShape } from './read.ts';

const OUTLINES: Readonly<Record<NodeShape, string>> = {
  rectangle: 'rect', rounded: 'roundRect', stadium: 'flowChartTerminator', subroutine: 'flowChartPredefinedProcess', cylinder: 'flowChartMagneticDisk', circle: 'ellipse', ellipse: 'ellipse',
  diamond: 'diamond', hexagon: 'flowChartPreparation', leaning: 'flowChartInputOutput', trapezoid: 'trapezoid',
};
const PLAIN = new Set(['rect', 'roundRect', 'ellipse', 'diamond']);
const outlineOf = (shape: NodeShape, isPlain: boolean): string => { const outline = OUTLINES[shape]; return !isPlain || PLAIN.has(outline) ? outline : shape === 'stadium' ? 'roundRect' : 'rect'; };

// How large it is for what is written in it, by letters that are a little wider than half of how high they are.
interface Size { readonly width: number; readonly height: number }
function roomFor(text: string, letters: number): Size {
  const lines = text.split('\n');
  return { width: Math.max(...lines.map(({ length }) => length)) * letters * 0.6, height: lines.length * letters * 1.25 };
}
function sizeFor({ label, shape }: FlowNode, letters: number): Size {
  const { width, height } = roomFor(label, letters), wide = Math.max(66, width + 27), high = Math.max(39, height + 21);
  switch (shape) {
    case 'diamond': return { width: Math.max(84, width * 1.6 + 36), height: Math.max(57, height * 1.8 + 30) };
    case 'circle': { const side = Math.max(54, Math.hypot(width, height) * 1.25 + 18); return { width: side, height: side }; }
    case 'ellipse': return { width: wide * 1.3, height: high * 1.3 };
    case 'cylinder': return { width: wide, height: high + 15 };
    case 'subroutine': case 'hexagon': case 'leaning': case 'trapezoid': return { width: wide * 1.35, height: high };
    default: return { width: wide, height: high };
  }
}

const solid = (color: Color): Fill => ({ type: 'solid', color });
const lineIn = (color: string, width: number, dash?: string): NonNullable<ShapeLook['line']> => ({ fill: solid({ rgb: color }), width, ...(dash !== undefined && { dash }) });
const lookOf = ({ fill, stroke }: FlowNode): ShapeLook => ({ ...(fill !== undefined && { fill: solid({ rgb: fill }) }), ...(stroke !== undefined && { line: { fill: solid({ rgb: stroke }) } }) });
const lookOfLink = ({ dashed, thick, startArrow, endArrow }: FlowLink, usual: number, head: number): ShapeLook => ({
  line: { ...(dashed && { dash: 'dash' }), ...(thick && { width: usual * 2 }) }, ends: { begin: startArrow ? head : 0, end: endArrow ? head : 0 },
});

export interface FlowPlace {
  readonly at: readonly [x: number, y: number]; // points on the page: where its middle goes
  readonly presets?: Presets | undefined;       // for outlines beyond the plainest
}

export function insertFlowchart(drawing: VisioDocument, page: Path, chart: Flowchart, { at, presets }: FlowPlace): Made {
  const isSketch = isBoard(drawing.pages[page[1] as number]), laid = layOut(chart, isSketch ? 15 : 12, isSketch || !presets, presets);
  return isSketch ? asSketch(drawing, page, chart, laid, at) : pasteShapes(drawing, page, laid.drawing, { at });
}

interface Laid { readonly drawing: VisioDocument; readonly ids: ReadonlyMap<string, string> } // numbers of shapes, by the names in the flowchart
const PAGE: Path = ['pages', 0];

function layOut({ nodes, links, groups, direction }: Flowchart, letters: number, isPlain: boolean, presets: Presets | undefined): Laid {
  let drawing = blankDrawing();
  const ids = new Map<string, string>(), pathOf = (id: string): Path | undefined => { const own = ids.get(id); return own === undefined ? undefined : pathTo(drawing, PAGE, own); };
  const change = (edit: Edit<ShapeSelection>): void => { drawing = applyAll(drawing, settled(drawing, edit).ops); }; // the heading of a container has a place only then
  const put = (make: (now: VisioDocument) => Made): readonly string[] => { const made = make(drawing); change(made); return made.ids; };
  put((now) => insertShapes(now, PAGE, nodes.map((node): NewShape => ({ outline: outlineOf(node.shape, isPlain), x: 0, y: 0, ...sizeFor(node, letters), text: node.label, look: lookOf(node) })), presets ? { presets } : {})).forEach((id, i) => ids.set(nodes[i]!.id, id));
  for (const { id, title, members } of [...groups].reverse()) { // those inside of others first
    const paths = members.flatMap((member) => { const path = pathOf(member); return path ? [path] : []; });
    const [made] = paths.length ? put((now) => makeContainer(now, selectShapes(...paths), { title, size: 'fit' })) : [];
    if (made !== undefined) ids.set(id, made);
  }
  const lines = links.flatMap((link): (NewLine & { readonly hidden: boolean })[] => {
    const from = ids.get(link.from), to = ids.get(link.to);
    return from === undefined || to === undefined ? [] : [{ from: { shape: from }, to: { shape: to }, route: 'corners', text: link.label, look: lookOfLink(link, 0.75, 4), hidden: link.hidden }];
  });
  const made = put((now) => insertShapes(now, PAGE, lines)), inner = Object.fromEntries(groups.flatMap(({ id, direction }) => (direction && ids.has(id) ? [[ids.get(id)!, direction]] : [])));
  change(tidyShapes(drawing, { shapes: [] }, PAGE, { direction, inner }));
  const hidden = made.filter((_, i) => lines[i]!.hidden).map((id) => pathTo(drawing, PAGE, id)!);
  if (hidden.length) change(deleteShapes(drawing, selectShapes(...hidden)));
  // Containers that grow, as those that are made by hand
  const all = groups.flatMap(({ id }) => { const path = pathOf(id); return path ? [path] : []; });
  if (all.length) change(setContainer(drawing, selectShapes(...all), { size: 'grow' }));
  return { drawing, ids };
}

const GRAY = '868E96', DARK = '495057', OPEN = HEAD_NUMBERS.arrow;
type Side = 0 | 1 | 2 | 3; // from the top on, clockwise: the connection points that plain outlines have
const BACK = { down: 'up', up: 'down', right: 'left', left: 'right' } as const;
const OUT: Readonly<Record<Flowchart['direction'], readonly [Side, Side]>> = { down: [2, 0], up: [0, 2], right: [1, 3], left: [3, 1] };

function asSketch(drawing: VisioDocument, page: Path, { nodes, links, groups, direction }: Flowchart, { drawing: laid, ids }: Laid, at: readonly [number, number]): Made {
  const size = sizeOf(laid, laid.pages[0]!), boxes = new Map<string, Rect>([...ids].map(([name, id]) => [name, frameOf(viewAt(laid, pathTo(laid, PAGE, id)!)!, size)])), all = [...boxes.values()];
  const left = Math.min(...all.map(({ x }) => x)), top = Math.min(...all.map(({ y }) => y)), dx = at[0] - (left + Math.max(...all.map(({ x, width }) => x + width))) / 2, dy = at[1] - (top + Math.max(...all.map(({ y, height }) => y + height))) / 2;
  const boxOf = (name: string): Rect | undefined => { const box = boxes.get(name); return box && { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height }; };
  const shapes: NewShape[] = [], number = new Map<string, number>(), add = (shape: NewShape): number => shapes.push(shape) - 1;
  for (const { id, title } of groups satisfies readonly FlowGroup[]) {
    const box = boxOf(id);
    if (!box) continue;
    number.set(id, add({ ...box, outline: 'roundRect', look: { line: lineIn(GRAY, 0.75, 'dash') } }));
    if (title) add({ x: box.x + 9, y: box.y + 3, ...roomFor(title, 12), outline: 'text', text: title, letters: { size: 12, color: { rgb: DARK } } });
  }
  for (const node of nodes) number.set(node.id, add({ ...boxOf(node.id)!, outline: outlineOf(node.shape, true), text: node.label, look: lookOf(node) }));
  const made = insertShapes(drawing, page, shapes), first = applyAll(drawing, made.ops);
  // Lines are straight here, and go from the middle of a side to that of another
  const lines = links.flatMap((link): NewLine[] => {
    const from = number.get(link.from), to = number.get(link.to);
    if (from === undefined || to === undefined || link.hidden) return [];
    const [begin, end] = sidesFor(boxOf(link.from)!, boxOf(link.to)!, direction);
    return [{ from: { shape: made.ids[from]!, site: String(begin) }, to: { shape: made.ids[to]!, site: String(end) }, route: 'straight', text: link.label, look: lookOfLink(link, 1.5, OPEN) }];
  });
  const joined = insertShapes(first, page, lines);
  return { ops: [...made.ops, ...joined.ops], ids: [...made.ids, ...joined.ids], selection: selectShapes(...made.selection.shapes.map(({ path }) => path), ...joined.selection.shapes.map(({ path }) => path)) };
}

// The way that all goes, if the other one is further on. Back it goes along the side, or it would lie on a line that leads there;
// otherwise by the sides that are next to each other.
function sidesFor(from: Rect, to: Rect, direction: Flowchart['direction']): readonly [Side, Side] {
  const below = to.y - (from.y + from.height), above = from.y - (to.y + to.height), beyond = to.x - (from.x + from.width), before = from.x - (to.x + to.width), room = { down: below, up: above, right: beyond, left: before };
  if (room[direction] > 0) return OUT[direction];
  if (room[BACK[direction]] > 0) return direction === 'down' || direction === 'up' ? [1, 1] : [2, 2];
  const [way] = (Object.entries(room) as [Flowchart['direction'], number][]).sort((a, b) => b[1] - a[1])[0]!;
  return OUT[way];
}
