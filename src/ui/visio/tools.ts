// What one draws with: the shapes of the toolbar, each with its letter on the keyboard, and what else the pointer can do.
import { boardLook, boardRoute, UNIT } from '../../visio/board.ts';
import type { VisioDocument, VisioPage } from '../../visio/model.ts';
import type { NewLine, NewShape, ShapeLook } from '../../visio/edit/index.ts';
import type { PathData, Rect } from '../../core/paint/scene.ts';
import type { ChartTool } from '../../visio/input/index.ts';
import { fitted } from '../../core/drawing/edit/pointer/modes/fit.ts';
import * as icons from '../kit/icons/visio.ts';

export type Mode = 'select' | 'hand' | 'draw' | 'erase' | 'laser';
export const MODES: readonly { readonly mode: Mode; readonly label: string; readonly icon: string; readonly key: string }[] = [
  { mode: 'select', label: 'Pointer', icon: icons.pointer, key: 'V' }, { mode: 'hand', label: 'Hand', icon: icons.hand, key: 'H' }, { mode: 'draw', label: 'Draw', icon: icons.pencil, key: 'P' },
  { mode: 'erase', label: 'Eraser', icon: icons.eraser, key: 'E' }, { mode: 'laser', label: 'Laser pointer', icon: icons.laser, key: 'K' },
];

// How what is new looks: on a sketch as Excalidraw has it, elsewhere plainly.
export interface Fresh { readonly shape: ShapeLook; readonly line: ShapeLook; readonly text: number; readonly route: NewLine['route'] | undefined; readonly head: number; readonly isSketch?: boolean } // `head`: what an arrow has at its end, by its number in Visio's list
const INK = { type: 'solid', color: { rgb: '1E1E1E' } } as const;
export const SKETCHED: Fresh = { shape: { fill: { type: 'none' }, line: { fill: INK, width: 1.5 } }, line: { line: { fill: INK, width: 1.5 } }, text: 15, route: 'straight', head: 12, isSketch: true };
export const DRAWN: Fresh = { shape: { fill: { type: 'solid', color: { rgb: 'FFFFFF' } }, line: { fill: INK, width: 1 } }, line: { line: { fill: INK, width: 1 } }, text: 12, route: 'corners', head: 4 };

// Drawing tools take point sizes. Excalidraw stores both stroke widths and
// text sizes in units of a 96 dpi board.
export function sketchTools(drawing: VisioDocument, page: VisioPage | undefined): Fresh {
  const { color, width, size } = boardLook(drawing), route = boardRoute(page?.board?.arrowType);
  if (!color && width === undefined && size === undefined && !route) return SKETCHED;
  const points = 72 * UNIT, line = {
    ...SKETCHED.shape.line,
    ...(color && { fill: { type: 'solid' as const, color: { rgb: color.slice(1).toUpperCase() } } }),
    ...(width !== undefined && { width: width * points }),
  };
  return { ...SKETCHED, shape: { ...SKETCHED.shape, line }, line: { line }, text: size === undefined ? SKETCHED.text : size * points, route: route ?? SKETCHED.route };
}

export interface ShapeTool { readonly id: string; readonly label: string; readonly icon: string; readonly key: string; readonly tool: (fresh: Fresh) => ChartTool }
const outlined = (outline: string, size: readonly [number, number]) => ({ shape, text }: Fresh): ChartTool => ({ make: (at: Rect): NewShape => ({ ...at, outline, look: shape, letters: { size: text } }), size });
// On a sketch only arrows connect, as Excalidraw's do.
const lined = (isArrow = false) => ({ line, route, head, isSketch }: Fresh): ChartTool => {
  const style = isArrow && isSketch && line.rounding !== undefined ? (line.rounding ? 'curved' : 'straight') : route;
  return { line: { ...(style && (isArrow || !isSketch) && { route: style }), look: { ...(isArrow && { ends: { end: head } }), ...line } } };
};

export const textAt = ({ text }: Fresh, at: Rect, isClick: boolean): NewShape => ({ ...at, outline: 'text', fits: isClick ? 'text' : 'height', letters: { size: text } });
export const TOOLS: readonly ShapeTool[] = [
  { id: 'shape-rectangle', label: 'Rectangle', icon: icons.rectangle, key: 'R', tool: outlined('rect', [120, 75]) },
  { id: 'shape-ellipse', label: 'Ellipse', icon: icons.ellipse, key: 'O', tool: outlined('ellipse', [120, 75]) },
  { id: 'shape-diamond', label: 'Diamond', icon: icons.diamond, key: 'D', tool: outlined('diamond', [120, 90]) },
  { id: 'shape-line', label: 'Line', icon: icons.line, key: 'L', tool: lined() },
  { id: 'shape-arrow', label: 'Arrow', icon: icons.arrow, key: 'A', tool: lined(true) },
  { id: 'shape-text', label: 'Text', icon: icons.text, key: 'T', tool: (fresh) => ({ make: (at, isClick) => textAt(fresh, at, isClick), size: [1, 1.2 * fresh.text], writes: true }) },
];

// ---- by hand ----

export const FREEHAND = 'Freehand';        // what such shapes are called, by which they are known again
const TREMBLE = 0.7, LEAST = 1.5;          // points

export const byHand = ({ line }: Fresh): ChartTool => ({
  stays: true,
  trace(way): NewShape | undefined {
    if (!way.some(([x, y]) => Math.hypot(x - way[0]![0], y - way[0]![1]) >= LEAST)) return undefined;
    const nodes = fitted(way, TREMBLE), points = nodes.flatMap(({ at, in: into, out }) => [at, ...(into ? [into] : []), ...(out ? [out] : [])]);
    const x = Math.min(...points.map((at) => at[0])), y = Math.min(...points.map((at) => at[1])), width = Math.max(...points.map((at) => at[0])) - x, height = Math.max(...points.map((at) => at[1])) - y;
    const path = nodes.map(({ at: [px, py], in: into }, i): PathData[number] => {
      const before = nodes[i - 1], out = before?.out ?? before?.at, to = into ?? [px, py];
      return !before ? ['M', px - x, py - y] : before.out || into ? ['C', out![0] - x, out![1] - y, to[0] - x, to[1] - y, px - x, py - y] : ['L', px - x, py - y];
    });
    return { x, y, width: Math.max(width, 0.01), height: Math.max(height, 0.01), path, name: FREEHAND, look: { ...line, fill: { type: 'none' } } };
  },
});
export const erasing: ChartTool = { stays: true, erases: true };
