// The pointer on a page: it selects shapes, drags, sizes and turns them, leads lines from one to another, draws new ones, and places
// the caret in a text. While something is dragged the drawing stays as it is, and `shown` is what it would become.
import { applyAll, chain, samePath, type Path } from '../../core/document/op.ts';
import { cursorOf, distance, gripAt, knobsFor, paintGrips, paintKnobs, type GripLook, type Grips, type Knob } from '../../core/drawing/edit/pointer/index.ts';
import type { SnapOptions } from '../../core/drawing/edit/snap.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import type { Editing } from '../../core/edit/editing.ts';
import type { Rgba } from '../../core/color.ts';
import { rectPath, solid, type PathData, type Scene } from '../../core/paint/scene.ts';
import { isCaret, rangeOf, type TextSelection } from '../../core/text/edit/index.ts';
import { isMac, selectTo, type Pointer } from '../../core/text/edit/input/index.ts';
import { isLocked, selectShapes, viewAt, type ShapeSelection } from '../edit/context.ts';
import type { NewLine } from '../edit/make.ts';
import { settled } from '../edit/settle.ts';
import { insertShapes } from '../edit/shapes.ts';
import { openText } from '../edit/text.ts';
import { caretAt, hitTest, measuring, offsetAt, selectionRects, type Hit, type VisioEnvironment } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { drag, type ChartTool, type Dragged, type DragOptions, type Held, type Taken } from './drag.ts';
import { gripsOf, growthsOf, type Growth } from './grips.ts';
import { guidesOn, holdableAt, isIn, pageOf, standingOn, wayTo } from './places.ts';
import { isShapes, isText, NOTHING, ownerOf, shapesIn, type ChartEdit, type ChartSelection } from './selection.ts';

export interface ChartShown { readonly drawing: VisioDocument; readonly selection: ChartSelection }

export interface PointerOptions {
  readonly editor: Editing<VisioDocument, ChartSelection>;
  readonly page: () => Path;               // that is worked on: ['pages', 0]
  readonly environment: () => VisioEnvironment;
  readonly zoom: () => number;             // CSS pixels for a point
  readonly presets?: () => Presets | undefined;
  readonly snap?: (drawing: VisioDocument) => SnapOptions | undefined; // besides other shapes: a grid. Undefined: to nothing at all
  readonly line?: () => Omit<NewLine, 'from' | 'to'>; // what somebody draws from a shape to another
  readonly grows?: () => boolean;          // whether there are arrows beside a shape by which one goes on from it
  readonly text?: () => Partial<Parameters<typeof insertShapes>[2][number]>; // more of a text that is begun by a double click
  readonly done?: () => void;              // something was drawn, and the tool is put away
  readonly isOff?: () => boolean;          // it does nothing to what is there, for the page is only looked at,
  readonly clicked?: (at: Point, event: MouseEvent) => void; // but is told what was clicked
}

const ERASES = 4;                           // pixels from one place to the next where the eraser looks
const REACH = 5, FINGER = 14;              // pixels: how near is on something, for a mouse and for a finger
const LARGE = 1.6;                         // times: what a finger takes shapes by
const ARROW = 11;                          // pixels around the middle of an arrow beside a shape
const BLUE: Rgba = [38, 110, 230, 1];

export class ChartPointer {
  readonly #options: PointerOptions;
  #tool: ChartTool | undefined;
  #taken: Taken | undefined;               // while the button is down
  #writes = false;                         // or it selects text
  #from: Point = [0, 0];
  #to: Point = [0, 0];
  #held: Held = {};
  #begun: unknown;                         // what was selected where it was pressed, kept through what others change
  #next: ShapeSelection | undefined;       // what a click selects that turns out to be no drag: a shape in the group, or one less
  #isFinger = false;
  #lift: Point = [0, 0];                   // from the knob at the end of a selection to the letters that it is for
  #over: Point | undefined;                // where the mouse is while no button is held
  #dragged: { readonly of: readonly unknown[]; readonly dragged: Dragged } | undefined;
  #shown: { readonly of: readonly unknown[]; readonly shown: ChartShown } | undefined;

  constructor(options: PointerOptions) { this.#options = options; }

  get tool(): ChartTool | undefined { return this.#tool; }
  set tool(tool: ChartTool | undefined) { this.cancel(); this.#tool = tool; this.#over = undefined; }
  get isBusy(): boolean { return this.#taken !== undefined && (this.#taken.does !== 'move' || distance(this.#from, this.#to) > 0); }
  get #reach(): number { return (this.#isFinger ? FINGER : REACH) / this.#options.zoom(); }
  get #grip(): number { return REACH / this.#options.zoom(); } // handles stand as far off for a finger as for a mouse

  #hit(drawing: VisioDocument, [x, y]: Point): Hit | undefined {
    return hitTest(drawing, this.#options.page(), x, y, this.#options.environment(), { tolerance: (this.#reach * 4) / 5, skipLockedLayers: true });
  }

  // ---- what is there ----

  grips(drawing: VisioDocument, selection: ChartSelection | undefined): Grips {
    if (!selection || !isShapes(selection)) return { outlines: gripsOf(drawing, shapesIn(selection), { tolerance: this.#grip }).outlines, grips: [] };
    return gripsOf(drawing, selection, { tolerance: this.#grip });
  }
  #growths(drawing: VisioDocument, selection: ChartSelection | undefined): readonly Growth[] {
    return !this.#tool && this.#options.grows?.() && selection && isShapes(selection) ? growthsOf(drawing, selection, { tolerance: this.#grip }) : [];
  }
  #growthAt(drawing: VisioDocument, selection: ChartSelection | undefined, at: Point): Growth | undefined {
    const near = Math.max(ARROW / this.#options.zoom(), this.#reach);
    return this.#growths(drawing, selection).find((one) => distance(one.at, at) <= near);
  }

  // For CSS. Undefined: there is nothing.
  cursor(drawing: VisioDocument, selection: ChartSelection | undefined, at: Point): string | undefined {
    if (this.#options.isOff?.()) return undefined;
    if (this.#tool) return 'erases' in this.#tool ? 'cell' : 'crosshair';
    const grips = this.grips(drawing, selection), grip = gripAt(grips, at, this.#reach);
    if (grip) return cursorOf(grip, grips);
    if (this.#growthAt(drawing, selection, at)) return 'pointer';
    const hit = this.#hit(drawing, at);
    if (!hit) return undefined;
    if (selection && isText(selection) && samePath(ownerOf(selection.focus.path), hit.path)) return 'text';
    const view = viewAt(drawing, wayTo(hit.path)[0]!);
    return view && isLocked(view, 'Select') ? undefined : 'move';
  }

  // Where the mouse is while no button is held. True: something else is to be seen now.
  over(drawing: VisioDocument, selection: ChartSelection | undefined, at: Point | undefined): boolean {
    if (this.#options.isOff?.()) return false;
    const before = this.#over, isSeen = this.#tool && ('line' in this.#tool || 'drop' in this.#tool), arrow = (point: Point | undefined): unknown => point && this.#growthAt(drawing, selection, point)?.side;
    if (!isSeen && arrow(before) === arrow(at)) { this.#over = at; return false; }
    this.#over = at;
    return true;
  }

  // ---- what is done ----

  // What is selected goes along with a finger, and so does what it can be taken by. All else moves the page.
  grabs(drawing: VisioDocument, selection: ChartSelection | undefined, at: Point): boolean {
    this.#isFinger = true;
    if (this.#options.isOff?.()) return false;
    if (this.#tool || this.#knobAt(drawing, selection, at) || gripAt(this.grips(drawing, selection), at, this.#reach) || this.#growthAt(drawing, selection, at)) return true;
    const hit = selection && isShapes(selection) && selection.shapes.length ? this.#hit(drawing, at) : undefined;
    return hit !== undefined && isIn(selection as ShapeSelection, hit.path);
  }

  point(drawing: VisioDocument, selection: ChartSelection | undefined, { event, phase, clicks, touch }: Pointer<ChartSelection>, at: Point): ChartEdit | undefined {
    if (this.#options.isOff?.()) { if (phase === 'up') this.#options.clicked?.(at, event); return undefined; }
    this.#held = { straight: event.shiftKey, copies: isMac() ? event.altKey : event.ctrlKey, free: isMac() ? event.metaKey : event.altKey };
    if (phase === 'down') {
      this.#isFinger = touch !== undefined;
      this.#over = undefined;
      this.#from = this.#to = at;
      this.#taken = this.#next = undefined;
      this.#writes = false;
      this.#lift = [0, 0];
      return this.#press(drawing, selection, at, event, clicks, touch);
    }
    const place: Point = [at[0] + this.#lift[0], at[1] + this.#lift[1]];
    if (this.#writes) {
      if (phase === 'up') { this.#writes = false; return undefined; }
      return this.#select(drawing, place, clicks);
    }
    if (!this.#taken) return undefined;
    // What was only clicked has not been moved, however unsteady the hand
    if (this.#taken.does === 'move' && samePoint(this.#from, this.#to) && distance(this.#from, at) < this.#reach * 0.6) return phase === 'up' ? this.#clicked(selection) : undefined;
    this.#follow(drawing, at);
    const now = selection ?? NOTHING;
    if (phase === 'drag') return { ops: [], selection: { ...now } as ChartSelection };
    return this.#drop(drawing, now);
  }

  #press(drawing: VisioDocument, selection: ChartSelection | undefined, at: Point, event: MouseEvent, clicks: number, touch: Pointer<unknown>['touch']): ChartEdit | undefined {
    const { editor } = this.#options, adds = event.shiftKey || event.ctrlKey || event.metaKey, now = selection ?? NOTHING, own = isShapes(now) ? now : NOTHING;
    if (this.#tool) {
      this.#taken = 'erases' in this.#tool ? { does: 'erase', paths: [] } : { does: 'draw', tool: this.#tool, way: [at] };
      if (this.#taken.does === 'erase') this.#follow(drawing, at);
      return { ops: [], selection: NOTHING };
    }
    const knob = touch === 'drag' ? this.#knobAt(drawing, selection, at) : undefined;
    if (knob) {
      const [[, top], [x, foot]] = knob.line;
      this.#writes = true;
      this.#begun = editor.keep(knob.selection);
      this.#lift = [x - at[0], (top + foot) / 2 - at[1]];
      return { ops: [], selection: knob.selection };
    }
    const grip = gripAt(this.grips(drawing, selection), at, this.#reach);
    if (grip) { this.#taken = grip; return { ops: [], selection: now }; }
    const arrow = this.#growthAt(drawing, selection, at);
    if (arrow) { this.#taken = { does: 'grow', side: arrow.side }; return { ops: [], selection: now }; }

    const hit = this.#hit(drawing, at);
    if (isText(now) && hit && samePath(hit.path, ownerOf(now.focus.path))) return this.#write(drawing, now.focus.path, at, clicks, event.shiftKey ? now : undefined);
    const all = hit ? wayTo(hit.path) : [], outer = all[0] && viewAt(drawing, all[0]);
    if (!hit || !outer || isLocked(outer, 'Select')) {
      if (clicks === 2 && !adds) return this.#newText(drawing, at);
      this.#taken = { does: 'select' };
      return { ops: [], selection: adds ? own : NOTHING };
    }
    if (clicks === 2 && !adds && touch !== 'hold') {
      const opened = this.#opened(drawing, all, at);
      if (opened) return opened;
    }
    if (adds) {
      const picked = all.find((path) => own.shapes.some((one) => samePath(one.path, path)));
      this.#taken = { does: 'move' };
      if (picked) { this.#next = { shapes: own.shapes.filter((one) => !samePath(one.path, picked)) }; return { ops: [], selection: own }; }
      return { ops: [], selection: { shapes: [...own.shapes.filter(({ path }) => !all[0]!.every((key, i) => key === path[i])), { path: all[0]! }] } };
    }
    this.#taken = { does: 'move' };
    const [only] = own.shapes;
    if (isIn(own, hit.path)) {             // a second click on a group goes into it
      const next = own.shapes.length === 1 && only ? all.find((path) => path.length > only.path.length) : undefined;
      this.#next = next && viewAt(drawing, only!.path)?.number('SelectMode', 1) !== 0 ? selectShapes(next) : undefined;
      return { ops: [], selection: own };
    }
    // What stands beside what is selected in the same group is chosen like that; elsewhere the whole of a group is
    const beside = only && own.shapes.length === 1 && only.path.length > 4 ? all.find((path) => path.length === only.path.length && samePath(path.slice(0, -1), only.path.slice(0, -1))) : undefined;
    return { ops: [], selection: selectShapes(beside ?? (outer.number('SelectMode', 1) === 2 ? all[1] ?? all[0]! : all[0]!)) };
  }

  #clicked(selection: ChartSelection | undefined): ChartEdit | undefined {
    const next = this.#next ?? selection;
    this.#taken = this.#next = undefined;
    return next && { ops: [], selection: next };
  }

  #follow(drawing: VisioDocument, at: Point): void {
    const from = this.#to ?? at, taken = this.#taken;
    this.#to = at;
    if (taken?.does === 'draw' && 'trace' in taken.tool && distance(taken.way.at(-1)!, at) > 0.6 / this.#options.zoom()) this.#taken = { ...taken, way: [...taken.way, at] };
    if (taken?.does === 'erase') {           // a quick hand is told of at a few places only, and what lies between them is meant as well
      const steps = Math.min(100, Math.ceil(distance(from, at) * this.#options.zoom() / ERASES)) || 1, paths = [...taken.paths];
      for (let i = 1; i <= steps; i++) {
        const hit = this.#hit(drawing, [from[0] + ((at[0] - from[0]) * i) / steps, from[1] + ((at[1] - from[1]) * i) / steps]), path = hit && wayTo(hit.path)[0]!, view = path && viewAt(drawing, path);
        if (path && view && !isLocked(view, 'Delete') && !paths.some((one) => samePath(one, path))) paths.push(path);
      }
      this.#taken = { ...taken, paths };
    }
  }

  #drop(drawing: VisioDocument, selection: ChartSelection): ChartEdit {
    const taken = this.#taken!, dragged = this.dragged(drawing, selection)!, { edit } = dragged;
    this.#taken = undefined;
    if (taken.does !== 'draw') return edit;
    const { tool } = taken, [made] = edit.ops.length ? edit.selection.shapes : [];
    if (!tool.stays) { this.#tool = undefined; this.#options.done?.(); }
    if (tool.stays && 'trace' in tool) return { ops: edit.ops, selection: NOTHING };
    if (!made || !('writes' in tool) || !tool.writes) return edit;
    return chain<VisioDocument, ChartSelection>(drawing, edit.selection, () => edit, (drawing, selection) => openText(drawing, made.path) ?? { ops: [], selection });
  }

  // What goes along with the pointer is put down there, though nothing was pressed here: it was dragged out of a list beside the page.
  putDown(drawing: VisioDocument, selection: ChartSelection, at: Point): ChartEdit | undefined {
    if (!this.#tool || !('drop' in this.#tool)) return undefined;
    this.#over = at;
    const dragged = this.dragged(drawing, selection);
    this.#over = undefined;
    if (!this.#tool.stays) { this.#tool = undefined; this.#options.done?.(); }
    return dragged?.edit;
  }

  // ---- text ----

  // Into the text of the shape that is clicked on, or of the group that it is in.
  #opened(drawing: VisioDocument, all: readonly Path[], [x, y]: Point): ChartEdit | undefined {
    for (const path of all.toReversed()) {
      const opened = openText(drawing, path);
      if (!opened) continue;
      return chain<VisioDocument, ChartSelection>(drawing, opened.selection, () => opened, (now) => {
        const place = offsetAt(now, opened.selection.focus.path, x, y, this.#options.environment());
        return { ops: [], selection: place ? selectTo(now, { path: opened.selection.focus.path, ...place }, 1) : opened.selection };
      });
    }
    return undefined;
  }

  #newText(drawing: VisioDocument, [x, y]: Point): ChartEdit {
    const page = this.#options.page(), made = insertShapes(drawing, page, [{ outline: 'text', x, y: y - 12, width: 108, height: 24, ...this.#options.text?.() }]), [path] = made.selection.shapes;
    return chain<VisioDocument, ChartSelection>(drawing, made.selection, () => made, (now, selection) => (path && openText(now, path.path)) ?? { ops: [], selection });
  }

  #write(drawing: VisioDocument, path: Path, [x, y]: Point, clicks: number, from?: TextSelection): ChartEdit | undefined {
    const place = offsetAt(drawing, path, x, y, this.#options.environment());
    if (!place) return undefined;
    const next = selectTo(drawing, { path, ...place }, clicks, from);
    this.#writes = true;
    this.#begun = this.#options.editor.keep(from ?? next);
    return { ops: [], selection: next };
  }

  #select(drawing: VisioDocument, [x, y]: Point, clicks: number): ChartEdit | undefined {
    const from = this.#options.editor.restore(this.#begun);
    if (!from || !isText(from)) return undefined;
    const { path } = from.anchor, place = offsetAt(drawing, path, x, y, this.#options.environment());
    return place && { ops: [], selection: selectTo(drawing, { path, ...place }, clicks, from) };
  }

  #knobs(drawing: VisioDocument, selection: ChartSelection | undefined): readonly Knob[] {
    if (!this.#isFinger || !selection || !isText(selection) || isCaret(selection)) return [];
    const range = rangeOf(drawing, selection);
    return knobsFor(range, (offset, side) => caretAt(drawing, { path: range.path, offset, side }, this.#options.environment()), this.#options.zoom());
  }
  #knobAt(drawing: VisioDocument, selection: ChartSelection | undefined, at: Point): Knob | undefined {
    return this.#knobs(drawing, selection).filter((knob) => distance(knob.at, at) <= this.#reach * 1.5).sort((a, b) => distance(a.at, at) - distance(b.at, at))[0];
  }

  // ---- giving up ----

  // What Escape does first. False: nothing is being dragged or drawn.
  cancel(): boolean {
    const isBusy = this.isBusy || this.#writes;
    this.#taken = this.#next = undefined;
    this.#writes = false;
    return isBusy;
  }

  // ---- what is seen ----

  #dragOptions(drawing: VisioDocument): DragOptions {
    const { page, snap, presets, line } = this.#options, path = page(), contents = pageOf(drawing, path), isBoard = drawing.pages[path[1] as number]?.board !== undefined, to = snap ? snap(drawing) : {};
    return {
      page: path, tolerance: this.#isFinger ? this.#grip * 1.4 : this.#grip, presets: presets?.(), line: line?.() ?? {},
      snap: to && { ...(!isBoard && contents && { within: { x: 0, y: 0, width: contents.width, height: contents.height } }), guides: guidesOn(drawing, path), ...to },
    };
  }

  dragged(drawing: VisioDocument, selection: ChartSelection): Dragged | undefined {
    const taken = this.#taken, tool = this.#tool, over = this.#over, isGhost = !taken && tool && 'drop' in tool && over;
    if (!taken && !isGhost) return undefined;
    if (taken?.does === 'move' && samePoint(this.#from, this.#to)) return undefined;
    const { straight, copies, free } = this.#held, of = [drawing, selection, taken, ...this.#from, ...this.#to, straight, copies, free, tool, over];
    if (this.#dragged?.of.every((one, i) => one === of[i])) return this.#dragged.dragged;
    const what: Taken = taken ?? { does: 'draw', tool: tool!, way: [] }, [from, to]: readonly [Point, Point] = isGhost ? [over, over] : [this.#from, this.#to];
    const dragged = drag(drawing, shapesIn(selection), what, from, to, isGhost ? {} : this.#held, this.#dragOptions(drawing));
    this.#dragged = { of, dragged };
    return dragged;
  }

  // As it would be if what is dragged were let go of now. Undefined: nothing is.
  shown(drawing: VisioDocument, selection: ChartSelection): ChartShown | undefined {
    const dragged = this.dragged(drawing, selection);
    if (!dragged) return undefined;
    if (this.#shown?.of[0] === dragged) return this.#shown.shown;
    const { ops, selection: after } = settled<ShapeSelection>(drawing, dragged.edit, measuring(this.#options.environment())), isKept = isText(selection) || this.#taken === undefined;
    const shown: ChartShown = { drawing: ops.length ? applyAll(drawing, ops) : drawing, selection: isKept ? selection : after };
    this.#shown = { of: [dragged], shown };
    return shown;
  }

  // What is painted over the page.
  marks(drawing: VisioDocument, selection: ChartSelection, { color = BLUE, ...look }: GripLook = {}): Scene {
    const zoom = this.#options.zoom(), taken = this.#taken, dragged = this.dragged(drawing, selection), seen = this.shown(drawing, selection) ?? { drawing, selection }, isDrawing = taken?.does === 'draw' || taken?.does === 'erase';
    const isEmpty = isDrawing || (!taken && dragged !== undefined), grips: Grips = isEmpty ? { outlines: [], grips: [] } : this.grips(seen.drawing, seen.selection), pixel = 1 / zoom, scene: Scene[number][] = [];
    if (isText(seen.selection) && !isCaret(seen.selection)) {
      const { rects = [], matrix } = selectionRects(seen.drawing, rangeOf(seen.drawing, seen.selection), this.#options.environment()) ?? {};
      if (rects.length) scene.push({ type: 'group', ...(matrix && { transform: matrix }), items: rects.map((rect) => ({ type: 'path', path: rectPath(rect), fill: solid([color[0], color[1], color[2], 0.25]) }) as const) });
      scene.push(...paintKnobs(this.#knobs(seen.drawing, seen.selection), zoom, color));
    }
    // The shape that a line would hold on to, while one is being led or about to be
    const waits = !taken && this.#tool && 'line' in this.#tool && this.#over ? holdableAt(drawing, this.#options.page(), this.#over, this.#grip) : undefined, target = dragged?.target ?? waits;
    if (target) for (const { corners, isGroup } of gripsOf(seen.drawing, selectShapes(target.path), { tolerance: this.#grip }).outlines) if (!isGroup) scene.push({ type: 'path', path: closed(corners), stroke: { paint: solid(color), width: 2 * pixel } });
    // What shapes would be put into, and where between the others there
    if (dragged?.into) {
      const { box, bar, container } = dragged.into, stroke = { paint: solid(color), width: 2 * pixel }, page = this.#options.page(), now = standingOn(seen.drawing, page).find(({ view }) => view.id === container)?.box ?? box; // it grows with what comes in
      scene.push(bar ? { type: 'path', path: [['M', ...bar[0]], ['L', ...bar[1]]], stroke } : { type: 'path', path: rectPath(now), stroke });
    }
    scene.push(...paintGrips(grips, dragged ?? (waits && { sites: waits.sites.map(({ at }) => at) }), { zoom, color, size: this.#isFinger ? LARGE : 1, ...look }));
    if (!taken && !dragged) scene.push(...this.#arrows(drawing, selection, color, pixel));
    return scene;
  }

  #arrows(drawing: VisioDocument, selection: ChartSelection, [red, green, blue]: Rgba, pixel: number): Scene {
    const over = this.#over && this.#growthAt(drawing, selection, this.#over)?.side;
    return this.#growths(drawing, selection).map(({ side, at, from }) => {
      const long = distance(from, at) || 1, [u, v] = [(at[0] - from[0]) / long, (at[1] - from[1]) / long], point = (along: number, across: number): Point => [at[0] + (u * along - v * across) * pixel, at[1] + (v * along + u * across) * pixel];
      return { type: 'path', path: closed([point(-3.5, -5), point(4.5, 0), point(-3.5, 5)]), fill: solid([red, green, blue, over === side ? 1 : 0.45]) } as const;
    });
  }
}

const samePoint = (a: Point, b: Point): boolean => a[0] === b[0] && a[1] === b[1];
const closed = ([first, ...rest]: readonly Point[]): PathData => (first ? [['M', ...first], ...rest.map((point) => ['L', ...point] as const), ['Z']] : []);
