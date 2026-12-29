// Drawings under a pointer: clicked, dragged, sized, turned, and drawn anew, for slides, sheets and texts alike.
//
//   const pointer = new DrawingPointer<Presentation>({ hit: (document, at) => …, list: () => ['slides', index, 'shapes'], … });
//   point: (document, selection, press) => pointer.point(document, selection, press)      // of `Commands`
//   const dragged = pointer.dragged(document, selection);
//   show(dragged ? applyAll(document, dragged.edit.ops) : document, paintGrips(pointer.grips(…), dragged));
//
// While the button is held the document stays as it is, and `dragged` says what it would become. What is let go of is one
// edit, so undo takes it back at once and others get it as a whole. There is no DOM in this.
import { applyAll, samePath, type Edit, type Path } from '../../../document/op.ts';
import type { Drawing } from '../../model.ts';
import type { Matrix } from '../../../paint/scene.ts';
import { isMac } from '../../../text/edit/input/keys.ts';
import { duplicate } from '../lists.ts';
import { drawingAt, isLocked, ownFrame, placedIn, type DrawingOptions, type DrawingSelection } from '../places.ts';
import type { SnapOptions } from '../snap.ts';
import { groupsAround, type Point } from '../transform.ts';
import { drag, inSteps, pinching, type Dragged, type DragOptions, type Pair, type Taken, type Tool } from './drag.ts';
import { boxOf, cursorOf, distance, gripAt, gripsOf, into, type Grip, type Grips, type Held, type Mode } from './grips.ts';
import { placesOf, type Place } from './moving.ts';

export { knobsFor, paintKnobs, type Knob } from './knobs.ts';
export { paintGrips, paintKnob, type GripLook } from './paint.ts';
export { inSteps, snappedSize, toStep, type Sized } from './drag.ts';
export { cursorOf, distance, gripAt, sidesOf, type Held } from './grips.ts';
export type { Dragged, Tool } from './drag.ts';
export type { Grip, Grips, Mode, Outline, PlacedGrip } from './grips.ts';

export type HeldKeys = Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>;
export interface DrawingPress {
  readonly at: Point;
  readonly phase: 'down' | 'drag' | 'up';
  readonly event: HeldKeys;
}

export interface PointerOptions<D> extends Pick<DragOptions<D>, 'move' | 'duplicate' | 'insert' | 'remove'> {
  // The drawing at a point with the groups that it is in, from the outermost. None: [].
  readonly hit: (document: D, at: Point) => readonly Path[];
  readonly options?: (document: D) => DrawingOptions;
  readonly list?: (document: D) => Path | undefined; // of the drawings on the slide or sheet, where new ones go
  readonly others?: (document: D) => readonly Path[]; // the drawings one sees, where they are in no list
  readonly rectangle?: boolean;            // a press beside the drawings selects with a rectangle, and is not for others to know
  readonly snap?: (document: D) => SnapOptions | undefined; // to the slide, its guides, a grid. None: to nothing, not even to other drawings
  readonly matrix?: (document: D, path: Path) => Matrix | undefined; // from the space that the frame of a drawing is in to that of `at`. None: the same
  readonly tolerance?: () => number;       // how near is on something: 5 pixels, in the unit of `at`
}

type Clicked = Extract<Tool, { readonly trace: unknown }>;
const clicked = (tool: Tool | undefined): Clicked | undefined => (tool && 'trace' in tool && tool.clicks ? tool : undefined);

const NONE: DrawingSelection = { drawings: [] }, STILL: Held = { straight: false, copies: false, free: false };
const isIn = (path: Path, group: Path): boolean => path.length > group.length && group.every((key, i) => key === path[i]);

export class DrawingPointer<D> {
  readonly #options: PointerOptions<D>;
  #taken: { readonly what: Taken; readonly from: Point; readonly to: Point; readonly held: Held; readonly isMoved: boolean; readonly wasSelected?: boolean } | undefined;
  #pinched: { readonly from: Pair; readonly to: Pair } | undefined;
  #isCalledOff = false;                    // and the button is still down
  #tool: Tool | undefined;
  #points: readonly Point[] = [];          // that were clicked with a tool that goes from click to click
  #over: Point | undefined;                // where it would go next
  #mode: Mode | undefined;
  #last: { readonly of: readonly unknown[]; readonly dragged: Dragged } | undefined;
  #grips: { readonly document: D; readonly selection: DrawingSelection; readonly tolerance: number; readonly grips: Grips } | undefined; // for a thousand that are selected
  #copied: { readonly id: string; readonly from: Point } | undefined; // the last copy, and where what it is of stood
  #begun: { readonly document: D; readonly selection: DrawingSelection; readonly made: unknown } | undefined; // what a drag begins with
  #places: { readonly document: D; readonly key: string; readonly found: readonly Place[] } | undefined; // while something is dragged

  constructor(options: PointerOptions<D>) {
    this.#options = options;
  }

  // The next drag makes something new. Undefined: no more.
  draw(tool: Tool | undefined): void {
    this.#tool = tool;
    this.#points = [];
  }
  get tool(): Tool | undefined { return this.#tool; }

  // The points of the selected shape are edited, or its crop, until something else is selected.
  edit(mode: Mode | undefined): void { this.#mode = mode; }
  get mode(): Mode | undefined { return this.#mode; }

  // To be told where the pointer is while no button is held, for tools that go from click to click. True: `dragged` is another now.
  over(at: Point | undefined): boolean {
    if (!this.#points.length || this.#taken) return false;
    this.#over = at;
    return true;
  }

  // What Enter does first: what goes from click to click ends where it is. Undefined: there is none.
  finish(document: D, selection: DrawingSelection | undefined): Edit<DrawingSelection> | undefined {
    const { trace, stays } = clicked(this.#tool) ?? {}, way = this.#points;
    if (!trace || !way.length || this.#taken) return undefined;
    this.draw(stays ? this.#tool : undefined);
    return this.#drawn(document, selection ?? NONE, { trace }, way).edit;
  }

  #drawn(document: D, selection: DrawingSelection, tool: Tool, way: readonly Point[]): Dragged {
    return drag(document, selection, { does: 'draw', tool, way }, way[0]!, way.at(-1)!, STILL, this.#how(document));
  }

  get isBusy(): boolean { return this.#taken !== undefined || this.#pinched !== undefined; } // something is being dragged

  // What Escape does first. False: there was nothing to call off.
  cancel(): boolean {
    const isBegun = this.#points.length > 0 || this.#pinched !== undefined;
    this.#points = [];
    this.#pinched = undefined;
    if (this.#taken) {
      this.#taken = undefined;
      this.#isCalledOff = true;
    } else if (isBegun) return true;
    else if (this.#tool) this.#tool = undefined;
    else if (this.#mode) this.#mode = undefined;
    else return false;
    return true;
  }

  #how(document: D): DragOptions<D> & { readonly tolerance: number } {
    const { options, list, others, snap, matrix, tolerance, move, duplicate, insert, remove } = this.#options, own = list?.(document), beside = others?.(document), near = snap?.(document);
    const how: DragOptions<D> & { readonly tolerance: number } = {
      ...options?.(document), tolerance: tolerance?.() ?? 5, ...(own && { list: own }), ...(beside && { others: beside }), ...(near && { snap: near }), ...(this.#mode && { mode: this.#mode }),
      ...(matrix && { matrix: (path: Path) => matrix(document, path) }), ...(move && { move }), ...(duplicate && { duplicate }), ...(insert && { insert }), ...(remove && { remove }),
      places: () => {
        const key = (beside ?? (own ? [own] : [])).map((path) => path.join('/')).join(' ');
        if (this.#places?.document !== document || this.#places.key !== key) this.#places = { document, key, found: placesOf(document, how) };
        return this.#places.found;
      },
    };
    return how;
  }

  // What is to be drawn around the selected drawings.
  grips(document: D, selection: DrawingSelection = NONE): Grips {
    const how = this.#how(document), { tolerance, mode, matrix } = how;
    if (mode || matrix) return gripsOf(document, selection, how); // which have more to say than is in the document
    if (this.#grips?.document !== document || this.#grips.selection !== selection || this.#grips.tolerance !== tolerance) this.#grips = { document, selection, tolerance, grips: gripsOf(document, selection, how) };
    return this.#grips.grips;
  }

  // For CSS, wherever the pointer is. Undefined: over no drawing.
  cursor(document: D, selection: DrawingSelection | undefined, at: Point): string | undefined {
    if (this.#tool) return 'crosshair';
    if (this.#taken?.what.does === 'rotate') return 'grabbing';
    const grip = this.gripAt(document, selection ?? NONE, at);
    if (grip) return cursorOf(grip, this.grips(document, selection));
    const target = this.#targetAt(document, selection ?? NONE, at), drawing = target && drawingAt(document, target);
    return drawing && (isLocked(drawing, 'move') ? 'default' : 'move');
  }

  // Undefined: what is there is a drawing, or nothing.
  gripAt(document: D, selection: DrawingSelection, at: Point): Grip | undefined {
    const how = this.#how(document), found = gripAt(this.grips(document, selection), at, how.tolerance);
    if (found || !how.mode?.gripAt) return found;
    const [first] = selection.drawings.length === 1 ? placedIn(document, selection, how) : [];
    return first && how.mode.gripAt(first, into(how, first.path)(at), how);
  }

  // Which drawing a click is for: the outermost group, until something in that is selected, or, for a click on what is
  // selected already, the next one within it.
  #targetAt(document: D, { drawings }: DrawingSelection, at: Point, isAgain = false): Path | undefined {
    const all = this.#options.hit(document, at), outer = all[0] && drawingAt(document, all[0]);
    if (!outer || isLocked(outer, 'select')) return undefined;
    const open = all.findLastIndex((path) => drawings.some((own) => isIn(own.path, path) || (isAgain && samePath(own.path, path))));
    return all[open + 1] ?? all.at(-1);
  }

  // Undefined: it is not about drawings.
  point(document: D, selection: DrawingSelection | undefined, { at, phase, event }: DrawingPress): Edit<DrawingSelection> | undefined {
    const now = selection ?? NONE, { shiftKey: straight, altKey, ctrlKey, metaKey } = event, mac = isMac(), adds = straight || (mac ? metaKey : ctrlKey);
    const held: Held = { straight, copies: mac ? altKey : ctrlKey, free: mac ? metaKey : altKey };
    if (phase === 'down') return this.#press(document, now, at, held, adds);
    if (!this.#taken) return this.#isCalledOff ? { ops: [], selection: now } : undefined;
    const pointed = this.#taken.what.does === 'draw' && clicked(this.#taken.what.tool);
    if (pointed) return this.#point(document, now, at, held, phase, pointed);
    // A hand that clicks is not quite still.
    const isMoved = this.#taken.isMoved || distance(at, this.#taken.from) >= this.#how(document).tolerance / 2;
    if (this.#taken.what.does === 'erase') return this.#erase(document, now, this.#taken.what, at, phase);
    const { what: begun } = this.#taken, taken = { ...this.#taken, to: at, held, isMoved, what: begun.does === 'draw' && 'trace' in begun.tool ? { ...begun, way: [...begun.way, at] } : begun };
    this.#taken = phase === 'drag' ? taken : undefined;
    if (phase === 'drag') return { ops: [], selection: now };
    const { what, from, wasSelected } = taken;
    if (what.does === 'draw' && !what.tool.stays) this.#tool = undefined;
    if (isMoved || what.does === 'draw') {
      const { edit } = drag(document, now, what, from, at, held, this.#dragging(document, now));
      if (what.does === 'move' && held.copies) this.#copy(document, now, edit);
      return edit;
    }
    return { ops: [], selection: what.does === 'move' && wasSelected ? this.#clickedAgain(document, now, at, adds) : now };
  }

  // What Ctrl+D does. Whoever has put the last copy somewhere gets the next one as far from that.
  duplicate(document: D, selection: DrawingSelection): Edit<DrawingSelection> {
    const how = this.#how(document), place = selection.drawings[0]?.path, first = place && drawingAt(document, place), frame = first && ownFrame(first, place, how), last = this.#copied;
    const by: Point | undefined = frame && first.id === last?.id ? [frame.x - last.from[0], frame.y - last.from[1]] : undefined;
    return this.#copy(document, selection, (by && how.duplicate?.(document, selection, by)) ?? duplicate(document, selection, { ...how, ...(by && { by }) }));
  }
  #copy(document: D, selection: DrawingSelection, edit: Edit<DrawingSelection>): Edit<DrawingSelection> {
    const [from, to] = [selection.drawings[0]?.path, edit.selection.drawings[0]?.path], old = from && drawingAt(document, from), made = to && drawingAt(applyAll(document, edit.ops), to);
    const frame = old && ownFrame(old, from, this.#how(document));
    this.#copied = frame && made ? { id: made.id, from: [frame.x, frame.y] } : undefined;
    return edit;
  }

  // The next point goes where it is let go of. Before that it follows the hand.
  #point(document: D, selection: DrawingSelection, at: Point, { straight }: Held, phase: 'drag' | 'up', tool: Clicked): Edit<DrawingSelection> {
    const points = this.#points, last = points.at(-1), near = (other: Point | undefined): boolean => other !== undefined && distance(at, other) < this.#how(document).tolerance;
    this.#over = straight && last ? inSteps(last, at) : at;
    if (phase === 'drag') return { ops: [], selection };
    this.#taken = undefined;
    const isClosed = points.length > 2 && near(points[0]);
    if (isClosed) this.#points = [...points, points[0]!];
    if (isClosed || (points.length > 1 && near(last))) return this.finish(document, selection)!;
    if (!near(last)) this.#points = [...points, this.#over];
    return { ops: [], selection };
  }

  // What lies on the way is gone at once for whoever looks, and all of it together when the button is let go of.
  #erase(document: D, selection: DrawingSelection, what: Extract<Taken, { does: 'erase' }>, at: Point, phase: 'drag' | 'up'): Edit<DrawingSelection> {
    const { from, to, held } = this.#taken!, more = this.#under(document, what.erases, to, at).filter((path) => !what.paths.some((other) => samePath(path, other)));
    const paths = more.length ? [...what.paths, ...more] : what.paths, tool = this.#tool;
    this.#taken = phase === 'drag' ? { what: { ...what, paths }, from, to: at, held, isMoved: paths.length > 0 } : undefined;
    if (phase === 'drag') return { ops: [], selection };
    if (!tool?.stays) this.#tool = undefined;
    return drag(document, selection, { ...what, paths }, from, at, held, this.#how(document)).edit;
  }
  #under(document: D, erases: (drawing: Drawing) => boolean, from: Point, to: Point): Path[] {
    const steps = Math.max(1, Math.ceil(distance(from, to) / this.#how(document).tolerance)), found = new Map<string, Path>();
    for (let i = 1; i <= steps; i++) {
      const at: Point = [from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps];
      const path = this.#options.hit(document, at).findLast((path) => { const drawing = drawingAt(document, path); return drawing !== undefined && erases(drawing) && !isLocked(drawing, 'select'); });
      if (path) found.set(path.join('/'), path);
    }
    return [...found.values()];
  }

  #press(document: D, selection: DrawingSelection, at: Point, held: Held, adds: boolean): Edit<DrawingSelection> | undefined {
    const take = (what: Taken, next = selection, wasSelected = false): Edit<DrawingSelection> => {
      this.#taken = { what, from: at, to: at, held, isMoved: false, wasSelected };
      return { ops: [], selection: next };
    };
    this.#taken = this.#places = this.#begun = undefined;
    this.#isCalledOff = false;
    if (this.#tool && 'erases' in this.#tool) {
      const { erases } = this.#tool, what = { does: 'erase', erases, paths: this.#under(document, erases, at, at) } as const;
      this.#taken = { what, from: at, to: at, held, isMoved: what.paths.length > 0 };
      return { ops: [], selection: NONE };
    }
    if (this.#tool) return take({ does: 'draw', tool: this.#tool, way: [at] });
    const grip = this.gripAt(document, selection, at);
    const mode = this.#mode, tell = (grip?: Grip): void => {
      const [first] = mode?.taken ? placedIn(document, selection, this.#how(document)) : [];
      if (first) mode!.taken!(grip, first);
    };
    if (grip) {
      tell(grip);
      return take(grip);
    }
    const target = this.#targetAt(document, selection, at), wasSelected = target && selection.drawings.some(({ path }) => samePath(path, target));
    if (wasSelected) {
      tell();
      return take({ does: 'move' }, selection, true);
    }
    this.#mode = undefined;
    if (!target) return this.#options.rectangle ? take({ does: 'select' }, adds ? selection : NONE) : undefined;
    // Only what is in the same group is selected together.
    const groupOf = (path: Path): Path => groupsAround(document, path)[0]?.path ?? [], beside = adds ? selection.drawings.filter(({ path }) => samePath(groupOf(path), groupOf(target))) : [];
    return take({ does: 'move' }, { drawings: [...beside, { path: target }] });
  }

  // What was selected already is let go of where it was. It is no longer selected if others were to be added; of several it is the
  // only one from now on, and a group is gone into.
  #clickedAgain(document: D, selection: DrawingSelection, at: Point, adds: boolean): DrawingSelection {
    const target = this.#targetAt(document, selection, at);
    if (!target) return selection;
    if (adds) return { drawings: selection.drawings.filter(({ path }) => !samePath(path, target)) };
    if (selection.drawings.length > 1) return { drawings: [{ path: target }] };
    const next = this.#targetAt(document, selection, at, true)!;
    if (!samePath(next, target)) this.#mode = undefined;
    return samePath(next, target) ? selection : { drawings: [{ path: next }] };
  }

  // Two fingers size, turn and move what is selected, if they come down on it or around it. Undefined: they do not, and it is for
  // others to know what they mean.
  pinch(document: D, selection: DrawingSelection | undefined, phase: 'down' | 'drag' | 'up', from: Pair, to: Pair): Edit<DrawingSelection> | undefined {
    const now = selection ?? NONE, how = this.#how(document);
    if (phase === 'down') {
      const boxes = placedIn(document, now, how, 'move').map((one) => boxOf(one, how)), middle: Point = [(from[0][0] + from[1][0]) / 2, (from[0][1] + from[1][1]) / 2];
      const isOn = ([x, y]: Point): boolean => boxes.some((box) => x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height);
      this.#pinched = this.#taken = undefined;
      if (![...from, middle].some(isOn)) return undefined;
    } else if (!this.#pinched) return undefined; // Escape has called it off
    this.#pinched = phase === 'up' ? undefined : { from, to };
    return phase === 'up' ? pinching(document, now, from, to, how).edit : { ops: [], selection: { ...now } };
  }

  #dragging(document: D, selection: DrawingSelection): DragOptions<D> {
    return {
      ...this.#how(document),
      begun: <T>(make: () => T): T => {
        if (this.#begun?.document !== document || this.#begun.selection !== selection) this.#begun = { document, selection, made: make() };
        return this.#begun.made as T;
      },
    };
  }

  // What it would come to if it were let go of now. Undefined: nothing is being dragged.
  dragged(document: D, selection: DrawingSelection | undefined): Dragged | undefined {
    const taken = this.#taken, points = this.#points, tool = points.length ? clicked(this.#tool) : undefined;
    const pinched = this.#pinched;
    if (!tool && !taken?.isMoved && !pinched) return undefined;
    const of = [document, selection, taken ?? pinched, points, this.#over];
    if (!this.#last || of.some((one, i) => one !== this.#last!.of[i])) {
      const dragged = pinched ? pinching(document, selection ?? NONE, pinched.from, pinched.to, this.#how(document)) : tool ? this.#drawn(document, selection ?? NONE, tool, [...points, ...(this.#over ? [this.#over] : [])])
        : drag(document, selection ?? NONE, taken!.what, taken!.from, taken!.to, taken!.held, this.#dragging(document, selection ?? NONE));
      this.#last = { of, dragged };
    }
    return this.#last.dragged;
  }
}
