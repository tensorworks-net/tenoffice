// Working on the page that `view.ts` shows, and what the controls of the toolbars work on. A sketch, as Excalidraw has them, is a board
// that is drawn on freely, with little beside it; everything else has all that Visio has.
import type { Edit, Path } from '../../core/document/op.ts';
import type { DrawnNames } from '../../core/fonts/pack.ts';
import type { ColorContext } from '../../core/color.ts';
import type { Media } from '../../core/document/document.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import type { Editor } from '../../core/edit/editor.ts';
import type { Person } from '../../core/edit/presence.ts';
import type { Rect, Scene } from '../../core/paint/scene.ts';
import type { Patch } from '../../core/text/delta.ts';
import { type Formatting, isOn } from '../../core/text/edit/format.ts';
import { resizeText, type TextEdit, type TextRange, type TextSelection } from '../../core/text/edit/index.ts';
import type { Pinching } from '../../core/text/edit/input/editor-input.ts';
import { isMac } from '../../core/text/edit/input/keys.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import type { TextContext } from '../../core/text/edit/context.ts';
import { boundsOf } from '../../core/drawing/edit/transform.ts';
import {
  editDrawing, endsOf, formatParagraphs, formatText, formattingOf, frameOf, isLine, layersIn, lockShapes, locksOf, lookOf, pathTo, pickedIn, setLook, setRoute, setTextLook, TEXT, toggleText, viewAt,
  type LookNow, type NewLine, type NewShape, type Picked, type Route, type ShapeLink, type ShapeLook, type ShapeSelection,
} from '../../visio/edit/index.ts';
import { allTexts, chartInput, isText, NOTHING, onShapes, onText, shapesIn, sizeOfPage, selectableOn, type ChartCommand, type ChartInput, type ChartSelection, type ChartTool } from '../../visio/input/index.ts';
import { withDrawn } from '../../visio/input/drawn.ts';
import { hitTest, type Caret } from '../../visio/layout/index.ts';
import type { VisioDocument, VisioPage } from '../../visio/model.ts';
import { defaultLink, externalTarget, localTarget } from '../../visio/resolve/links.ts';
import { pageSheets } from '../../visio/resolve/sheets.ts';
import { type Palette, paletteOf, SHADES } from '../kit/colors.ts';
import type { Option } from '../kit/control.ts';
import { setStyle } from '../kit/dom.ts';
import type { Asked } from '../kit/find-panel.ts';
import type { Kit } from '../kit/flyout.ts';
import { editorWith, type OfficeOptions, Shell } from '../kit/shell.ts';
import { OthersLayer } from '../kit/others.ts';
import { PlaceTeller } from '../kit/place.ts';
import type { Others } from '../kit/together.ts';
import { Zoom, type Zoomed } from '../kit/zoom.ts';
import type { TextUi, Toggled } from '../text/controls.ts';
import { FONT_NAMES, fontOptions } from '../text/fonts.ts';
import { openUrl } from '../text/links.ts';
import { Around } from './around.ts';
import { foundOn } from './found.ts';
import { GuideLayer } from './guides.ts';
import { Hint } from './hint.ts';
import { Laser } from './laser.ts';
import { seenIn, type Someone } from './others.ts';
import { goToPlace, placeIn, type ChartPlace } from './place.ts';
import { seeOthers, type ChartSign } from './together.ts';
import { menuAt } from './menu.ts';
import type { Painter } from './painter.ts';
import type { PageTabs } from './tabs.ts';
import { byHand, DRAWN, erasing, type Fresh, type Mode, MODES, sketchTools, textAt, TOOLS } from './tools.ts';
import type { ChartView, Over } from './view.ts';

export type VisioOptions = OfficeOptions<ChartUi> & {
  readonly page?: number;                  // that is seen first, from 1 on
  readonly grid?: boolean;                 // whether its lines are seen, and shapes put on them
  readonly onGrid?: (grid: boolean) => void; // somebody has changed that: to be kept
};
type Point = readonly [x: number, y: number];
export type ShapeCommand = (document: VisioDocument, selection: ShapeSelection) => Edit<ShapeSelection> | undefined;
export type ChartTextCommand = (document: VisioDocument, selection: TextSelection, context: TextContext<VisioDocument>) => TextEdit | undefined;

const SKETCH_GRID = 15, GRID = 9;          // points
const PIXEL = 0.75;

// Asked by many controls for the same document and selection, and worked out once.
interface Known { readonly of: readonly unknown[]; picked?: readonly Picked[]; look?: LookNow | null; texts?: ReturnType<typeof allTexts> | null; formatting?: Formatting }

export const editorFor = (document: VisioDocument, options: VisioOptions) => editorWith(editDrawing<ChartSelection>, document, options);

export class ChartUi implements TextUi, Zoomed, Over {
  readonly shell: Shell<ChartUi>;
  readonly view: ChartView;
  readonly editor: Editor<VisioDocument, ChartSelection>;
  readonly input: ChartInput;
  readonly zoom: Zoom;
  readonly around: Around;
  readonly laser: Laser;
  readonly options: VisioOptions;
  readonly author: string;
  index = 0;                               // of the page that is seen
  mode: Mode = 'select';
  using: { readonly label: string; readonly id: string; readonly make: (fresh: Fresh) => ChartTool; readonly isMaster?: true } | undefined; // what the next drag draws
  found: readonly TextRange[] = [];        // what somebody is looking for
  painter: Painter | undefined;            // the look of one thing, for others
  presets: Presets | undefined;            // the outlines of all that Office has, once they are loaded
  tabs: PageTabs | undefined;
  snaps = true;
  readonly rulers: GuideLayer;
  readonly painting = new Set<() => void>(); // what is done after the page is painted, by whatever shows something over it
  readonly #ending = new AbortController();
  readonly #hint: Hint;
  #changedLook: Partial<Fresh> = {};       // by whoever is about to draw something
  #id: string | undefined;                 // of the page, for others may put one in before it
  #mouse: MouseEvent | undefined;          // where it was last seen over the page
  #byKeys = false;
  #measured: VisioDocument | undefined;    // how large it could be seen is known of this one

  constructor(document: VisioDocument, options: VisioOptions, make: (ui: ChartUi) => { readonly shell: Shell<ChartUi>; readonly view: ChartView }, editor = editorFor(document, options)) {
    this.options = options;
    this.author = options.author ?? 'Author';
    this.editor = editor;
    this.editor.selection = NOTHING;
    this.zoom = new Zoom(options.zoom, (zoom, at) => { this.view.zoom(zoom, at); this.shell.done(); }, options.onZoom, 'page');
    ({ shell: this.shell, view: this.view } = make(this));
    const { view, shell } = this, { signal } = this.#ending, { bench } = view;
    this.index = view.index;
    this.#id = document.pages[this.index]?.id;
    view.grid = options.grid ? this.#step : undefined;
    this.laser = new Laser((point) => view.placeOf(point));
    bench.append(this.laser.canvas, this.#others.element);
    this.input = chartInput({
      editor, label: 'Page', environment: () => view.environment, page: () => ['pages', this.index], zoom: () => view.scale, pointAt: view.pointAt, isReadOnly: () => this.isReadOnly,
      through: (document, selection, edit) => (this.isReadOnly ? { ops: [], selection } : edit),
      grown: (dx, dy) => {                 // what is seen of it stays where it is
        const { scale } = view;
        this.zoom.hold();
        view.pan(-dx * scale, -dy * scale);
      },
      changed: () => { this.changed(); }, menu: (at) => { this.openMenu(at); },
      pinched: (pinching) => { this.#pinch(pinching); }, scroll: (dx, dy) => { view.pan(-dx, -dy); },
      presets: () => this.presets, snap: () => (this.snaps ? { ...(view.grid !== undefined && { grid: view.grid }), ...(!this.isSketch && !this.rulers.canSnap && { guides: [] }) } : undefined),
      line: () => this.line, grows: () => !this.isSketch && !this.isReadOnly, text: () => this.text,
      done: () => { this.using = undefined; this.#changedLook = {}; this.#hint.show(); },
      isOff: () => this.isReadOnly || this.mode === 'hand' || this.mode === 'laser', clicked: (_, event) => { this.#follow(event); },
      at: () => (this.#mouse && this.#isSeen(view.pointAt(this.#mouse)) ? view.pointAt(this.#mouse) : [...view.middle]), isSeen: (point) => this.#isSeen(point), step: () => view.grid ?? PIXEL, away: () => this.#away(),
    });
    this.#hint = new Hint(this);
    this.around = new Around(view, {
      isHand: () => this.mode === 'hand' || this.isReadOnly, isWriting: () => this.isWriting, clicked: (event) => { this.#follow(event); }, changed: () => { this.#showCursor(); },
    });
    editor.on(() => {
      this.found = [];
      if (view.isBoard) this.zoom.hold();  // it does not get smaller because somebody has drawn further to the right
      options.onChange?.();
    });
    this.rulers = new GuideLayer(this);
    this.around.listen(shell.main, signal);
    this.#laserOver(bench, signal);
    this.zoom.listen(bench, signal);
    signal.addEventListener('abort', this.input.listen(bench));
    this.#listen(bench, signal);
    view.over = this;
    this.changed();
  }

  #listen(bench: HTMLElement, signal: AbortSignal): void {
    bench.addEventListener('contextmenu', (event) => { event.preventDefault(); if (event.button === 2 || event.ctrlKey) this.#aim(event); this.openMenu(event); }, { signal });
    bench.addEventListener('mousemove', (event) => { this.#mouse = event; if (!event.buttons) this.#showCursor(); this.onPoint?.(this.view.pointAt(event)); }, { signal, passive: true });
    bench.addEventListener('mouseleave', () => { this.#mouse = undefined; this.onPoint?.(undefined); if (this.input.pointer.over(this.document, this.selection, undefined)) this.view.later(); }, { signal, passive: true });
    bench.addEventListener('pointerup', () => { if (this.painter) requestAnimationFrame(() => { this.painter?.paint(this); }); }, { signal });
    for (const [type, byKeys] of [['keydown', true], ['mousedown', false], ['touchstart', false]] as const) bench.addEventListener(type, () => { this.#byKeys = byKeys; }, { signal, capture: true, passive: true });
    // With Ctrl a link is followed, and nothing is chosen by that click.
    bench.addEventListener('mousedown', (event) => {
      if (event.button || !(isMac() ? event.metaKey : event.ctrlKey) || this.picked.length || !this.#linkAt(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.#follow(event);
    }, { capture: true, signal });
    // Letters choose what to draw with as long as nobody writes, in a sketch also if something is selected.
    bench.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat || this.isWriting || event.isComposing) return;
      if (event.key === '?') { event.preventDefault(); this.shell.act('shortcuts'); return; }
      if (event.shiftKey || !/^[a-z]$/i.test(event.key) || this.isReadOnly || (this.picked.length && !this.isSketch)) return; // on a chart one writes in what is selected
      if (this.#choose(event.key.toUpperCase())) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, { capture: true, signal });
  }
  #choose(key: string): boolean {
    const tool = TOOLS.find((one) => one.key === key), mode = MODES.find((one) => one.key === key)?.mode;
    if (tool) this.use(tool.id, tool.label, tool.tool);
    else if (mode) this.setMode(mode);
    return tool !== undefined || mode !== undefined;
  }

  // ---- what there is ----

  get kit(): Kit { return this.shell.kit; }
  get document(): VisioDocument { return this.editor.document; }
  get selection(): ChartSelection { return this.editor.selection ?? NOTHING; }
  get isReadOnly(): boolean { return this.shell.isReadOnly; }
  set isReadOnly(isReadOnly: boolean) {
    if (isReadOnly === this.isReadOnly) return;
    this.painter = undefined;
    this.#away();
    this.input.select(NOTHING);
    this.shell.isReadOnly = isReadOnly;
    this.changed();
  }
  get page(): number { return this.index + 1; }
  set page(page: number) { this.go(page - 1); }
  get sheet(): VisioPage | undefined { return this.document.pages[this.index]; }
  get path(): readonly ['pages', number] { return ['pages', this.index]; }
  get isSketch(): boolean { return this.view.isBoard; }
  get isEmpty(): boolean { return !this.shown.pages[this.index]?.shapes.length; }
  get #step(): number { return this.isSketch ? SKETCH_GRID : GRID; }

  #known: Known | undefined;
  get #now(): Known {
    const of = [this.document, this.selection, this.index];
    return this.#known?.of.every((one, i) => one === of[i]) ? this.#known : (this.#known = { of });
  }
  // The shapes that are selected, or the one that somebody writes in.
  get picked(): readonly Picked[] { return this.#now.picked ??= pickedIn(this.document, shapesIn(this.selection)); }
  get lines(): readonly Picked[] { return this.picked.filter(({ view }) => isLine(view)); }
  // How the first of them looks, or what is about to be drawn.
  get look(): LookNow | undefined {
    const now = this.#now;
    if (now.look === undefined) { const [first] = this.picked; now.look = first ? lookOf(first.view.shapes[0] && !first.view.rows('Geometry').length && first.view.type === 'group' ? first.view.shapes[0] : first.view) : null; }
    return now.look ?? undefined;
  }
  get #texts(): ReturnType<typeof allTexts> {
    const now = this.#now;
    if (now.texts === undefined) now.texts = isText(this.selection) ? null : allTexts(this.document, this.selection) ?? null;
    return now.texts ?? undefined;
  }
  get at(): TextSelection | undefined { return isText(this.selection) ? this.selection : this.#texts?.selection; }
  get context(): TextContext<VisioDocument> { return isText(this.selection) ? TEXT : this.#texts?.context ?? TEXT; }
  get takesText(): boolean { return this.at !== undefined; }
  get isWriting(): boolean { return isText(this.selection); }
  get formatting(): Formatting { return this.#now.formatting ??= formattingOf(this.document, this.at!); }
  get layers(): ReturnType<typeof layersIn> { return layersIn(this.document, this.path); }

  get colors(): ColorContext { return {}; }
  #palette: Palette | undefined;
  get palette(): Palette { return this.#palette ??= paletteOf(this.colors, SHADES.slides); }
  fontName(font: string): string { return font.startsWith('+') ? '' : font; }
  readonly fontOptions = (drawn?: DrawnNames): readonly Option[] => {
    const used = this.takesText ? [this.formatting.character.props.font?.latin ?? ''].filter(Boolean) : [];
    return fontOptions({ names: this.options.fontNames ?? FONT_NAMES, used, drawn, fonts: this.view.environment.fonts });
  };

  // ---- what is done ----

  do(command: ChartCommand, join?: string): boolean { return this.input.run(command, join); }
  shapes(command: ShapeCommand, join?: string): boolean { return this.input.run(onShapes(command), join); }
  words(command: ChartTextCommand, join?: string): boolean {
    if (this.isWriting) return this.input.run(onText((document, selection) => command(document, selection, TEXT)), join);
    const texts = this.#texts;
    return texts !== undefined && this.input.run((document, selection) => { const edit = command(document, texts.selection, texts.context); return edit && { ops: edit.ops, selection }; }, join);
  }
  // For the document or the page as a whole.
  change(command: (document: VisioDocument, selection: ShapeSelection) => { readonly ops: Edit<unknown>['ops'] } | undefined, join?: string): boolean {
    return this.input.run((document, selection) => { const edit = command(document, shapesIn(selection)); return edit && { ops: edit.ops, selection }; }, join);
  }
  select(selection: ChartSelection): void { this.input.select(selection); this.focus(); }
  selectAll(): void { this.select({ shapes: selectableOn(this.document, this.path).map((path) => ({ path })) }); }
  // What is locked stays where it is, as large as it is, until it is let go of again.
  toggleLock(): void {
    const isOn = this.picked.every(({ view }) => locksOf(view).includes('move'));
    this.shapes((document, selection) => lockShapes(document, selection, ['move', 'size', 'rotate', 'delete', 'ends'], !isOn));
  }

  isOn(what: Toggled): boolean { return isOn(this.formatting, what); }
  toggle(what: Toggled): void { this.words((document, at, context) => (context === TEXT ? toggleText(document, at, what) : formatText(document, at, { ...TOGGLED[what]?.(this.isOn(what)) }))); }
  // Shapes without a text get it for what is written in them later.
  format(change: Patch<CharacterProps>): void {
    if (this.isWriting) this.words((document, at) => formatText(document, at, change));
    else this.shapes((document, selection) => setTextLook(document, selection, { character: change }));
  }
  formatParagraphs(change: Patch<ParagraphProps>): void {
    if (this.isWriting) this.words((document, at) => formatParagraphs(document, at, change));
    else this.shapes((document, selection) => setTextLook(document, selection, { paragraph: change }));
  }
  resize(direction: -1 | 1): void { this.words((document, at, context) => resizeText(document, at, context, direction)); }

  // For what is selected, or if somebody is about to draw for that.
  get canStyle(): boolean { return this.picked.length > 0 || this.using !== undefined || this.mode === 'draw'; }
  style(look: ShapeLook): void {
    if (this.picked.length) { this.shapes((document, selection) => setLook(document, selection, look)); return; }
    const { shape, line } = this.fresh;
    this.#changedLook = { ...this.#changedLook, shape: merged(shape, look), line: merged(line, look) };
    this.#arm();
  }
  // How lines are led: those that are selected, or all that are drawn from now on.
  route(route: Route): void {
    if (this.lines.length) this.shapes((document, selection) => setRoute(document, selection, route));
    else { this.#route = route; this.#arm(); }
  }
  #route: Route | undefined;
  pathOf(id: string): Path | undefined { return pathTo(this.document, [...this.path], id); }
  get fresh(): Fresh { return { ...(this.isSketch ? sketchTools(this.document, this.sheet) : DRAWN), ...(this.#route && !this.isSketch && { route: this.#route }), ...this.#changedLook }; }
  get line(): Omit<NewLine, 'from' | 'to'> { const { line, route, head } = this.fresh; return { ...(route && { route }), look: { ...line, ends: { end: head } } }; }
  get text(): Partial<NewShape> { const { fits, letters } = textAt(this.fresh, { x: 0, y: 0, width: 0, height: 0 }, true); return { ...(fits && { fits }), ...(letters && { letters }) }; }

  // ---- what is drawn with ----

  // The same again puts it away.
  use(id: string, label: string, make: (fresh: Fresh) => ChartTool): void {
    const isSame = this.using?.id === id;
    this.#putAway();
    if (!isSame) this.using = { id, label, make };
    this.#arm();
  }
  // A ready shape: the next press puts it down, or it is dragged there.
  take(label: string, id: string, drop: Extract<ChartTool, { drop: unknown }>['drop']): void {
    const isSame = this.using?.id === id;
    this.#putAway();
    if (!isSame) this.using = { id, label, make: () => ({ drop }), isMaster: true };
    this.#arm();
  }
  carry(event: MouseEvent | undefined): void { if (this.input.pointer.over(this.document, this.selection, event && this.#isOver(event) ? this.view.pointAt(event) : undefined)) this.view.later(); }
  putDown(event?: MouseEvent): void {
    if (event && !this.#isOver(event)) { this.stopUsing(); return; }
    const at = event ? this.view.pointAt(event) : this.view.middle;
    this.input.run((document, selection) => this.input.pointer.putDown(document, selection, at));
    this.focus();
  }
  #isOver({ clientX: x, clientY: y }: MouseEvent): boolean { return this.view.bench.contains(this.view.bench.ownerDocument.elementFromPoint(x, y)); }
  setMode(mode: Mode): void {
    const isSame = this.mode === mode;
    this.#putAway();
    if (!isSame) this.mode = mode;
    this.#arm();
  }
  #putAway(): void { this.using = undefined; this.mode = 'select'; this.painter = undefined; this.#changedLook = {}; }
  #arm(): void {
    const { using, mode, input, fresh } = this;
    input.pointer.tool = using ? using.make(fresh) : mode === 'draw' ? byHand(fresh) : mode === 'erase' ? erasing : undefined;
    if ((using || mode !== 'select') && (this.isWriting || this.picked.length)) input.select(NOTHING);
    this.changed();
    this.focus();
  }
  // What Escape does first. False: there was nothing.
  #away(): boolean {
    if (!this.using && this.mode === 'select' && !this.painter) return false;
    this.#putAway();
    this.#arm();
    return true;
  }
  stopUsing(): void { this.#away(); }

  // Something new, in the middle of what is seen.
  async putPictures(pictures: readonly Media[]): Promise<void> {
    const { ofPictures } = await import('../../visio/input/clipboard.ts'), { width, height } = this.view.seen;
    this.input.run(ofPictures(pictures, { page: () => this.path, at: () => [...this.view.middle], isSeen: () => true, room: () => ({ width: width * 0.6, height: height * 0.6 }) }));
    this.focus();
  }

  // To another page.
  // For what has just come or moved to be seen, all of it: from further away if that is what it takes.
  bring(part: Rect): void {
    const most = this.view.zoomFor(part);
    if (most < this.zoom.now) { this.zoom.set(most); this.view.show(part); } else this.view.reveal(part);
  }

  go(to: number): void {
    const { pages } = this.document, index = Math.max(0, Math.min(pages.length - 1, to));
    if (index === this.index) return;
    this.index = index;
    this.#id = pages[index]?.id;
    this.input.select(NOTHING);
    const { wish = 'page' } = this.zoom;
    this.zoom.set(typeof wish === 'number' ? 'page' : wish);
    this.changed();
  }

  get grid(): boolean { return this.view.grid !== undefined; }
  set grid(isSeen: boolean) { this.view.grid = isSeen ? this.#step : undefined; this.options.onGrid?.(isSeen); this.shell.done(); }

  focus(): void { this.input.focus(); }
  // Opens the window in which one looks for something, with something to look for in it if that is known.
  async find(asked: Asked = {}): Promise<void> { (await import('./find.ts')).openFind(this, asked); }

  // ---- what is shown ----

  changed(): void {
    this.#followSelection();
    this.view.update(this.document, this.index);
    if (this.#measured !== this.document) { this.#measured = this.document; this.zoom.fits = this.view.fits; }
    this.tabs?.show();
    this.#hint.show();
    this.#showCursor();
    this.shell.done();
  }

  // Whatever is selected is seen: undoing something may lead to another page.
  #followSelection(): void {
    const { document: { pages }, selection } = this, path = isText(selection) ? selection.focus.path : selection.shapes[0]?.path;
    if (path?.[0] === 'pages') this.index = path[1] as number;
    else if (pages[this.index]?.id !== this.#id) {
      const now = pages.findIndex(({ id }) => id === this.#id);
      if (now >= 0) this.index = now;
    }
    this.index = Math.max(0, Math.min(this.index, pages.length - 1));
    this.#id = pages[this.index]?.id;
  }

  #showCursor(): void {
    const { around, mode, view, painter, input } = this, event = this.#mouse, link = event && (this.isReadOnly || (isMac() ? event.metaKey : event.ctrlKey)) ? this.#linkAt(event) : undefined;
    setStyle(view.bench, {
      cursor: around.isMoving ? 'grabbing' : around.isSpace || mode === 'hand' ? 'grab' : link ? 'pointer' : this.isReadOnly ? 'grab' : mode === 'laser' ? 'crosshair' : painter ? 'copy' : event ? input.pointer.cursor(this.document, this.selection, view.pointAt(event)) : undefined,
    });
  }

  get own(): VisioDocument { return this.isReadOnly ? this.document : this.input.shown.drawing; } // while something is dragged as it would be then
  get shown(): VisioDocument {             // with what the others are dragging
    const of = [this.own, this.#there];
    if (!this.#over?.of.every((one, i) => one === of[i])) this.#over = { of, shown: withDrawn(this.own, this.#there.flatMap(({ drawn }) => (drawn ? [drawn] : []))) };
    return this.#over!.shown;
  }
  #over: { readonly of: readonly unknown[]; readonly shown: VisioDocument } | undefined;
  get caret(): Caret | undefined { return this.isReadOnly ? undefined : this.input.caret; }
  marks(): Scene {
    const found = foundOn(this), own = this.isReadOnly ? [] : this.input.marks();
    return found.length ? [...found, ...own] : own;
  }
  painted(): void {
    const { caret, view, input, picked: [first] } = this;
    for (const show of this.painting) show();
    this.#others.show(this.#there.map((one) => seenIn(this, one)));
    this.#place.tell(this.#place.told && this.place);
    if (caret) {
      const [x, y] = view.placeOf(caret.from), [right, bottom] = view.placeOf(caret.to);
      if (input.isOwn) view.reveal({ x: Math.min(caret.from[0], caret.to[0]), y: Math.min(caret.from[1], caret.to[1]), width: Math.abs(caret.to[0] - caret.from[0]), height: Math.abs(caret.to[1] - caret.from[1]) });
      input.place(Math.min(x, right), Math.min(y, bottom), Math.max(12, Math.abs(bottom - y)));
    } else if (first && !this.isWriting && input.isOwn) {
      const box = this.boxOf(first), [x, y] = view.placeOf([box.x, box.y]);
      if (this.#byKeys) view.reveal(box);
      input.place(x, y, 12);
    }
  }
  // Where a shape stands, in points on the page.
  boxOf({ view }: Pick<Picked, 'view'>): Rect {
    const page = sizeOfPage(this.document, [...this.path])!;
    if (!isLine(view)) return boundsOf(frameOf(view, page));
    const [[x, y], [right, bottom]] = endsOf(view, page);
    return { x: Math.min(x, right), y: Math.min(y, bottom), width: Math.abs(right - x), height: Math.abs(bottom - y) };
  }

  #pinch({ phase, from, to }: Pinching): void {
    const far = ([a, b]: Pinching['from']): number => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), middle = ([a, b]: Pinching['from']): Point => [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2], at = middle(to);
    if (phase === 'down') this.#pinched = { zoom: this.zoom.now, at };
    else {
      const { zoom, at: before } = this.#pinched;
      this.view.pan(at[0] - before[0], at[1] - before[1]);
      this.zoom.set(zoom * far(to) / Math.max(1, far(from)), { clientX: at[0], clientY: at[1] } as MouseEvent);
      this.#pinched = { zoom, at };
    }
  }
  #pinched: { readonly zoom: number; readonly at: Point } = { zoom: 1, at: [0, 0] };

  // ---- the laser ----

  #laserOver(bench: HTMLElement, signal: AbortSignal): void {
    const page = bench.ownerDocument, isOn = (): boolean => this.mode === 'laser' && !this.around.isSpace, point = (at: { readonly clientX: number; readonly clientY: number }, isNew: boolean): void => {
      const [x, y] = this.view.pointAt(at);
      this.laser.add(x, y, isNew);
      this.onLaser?.(x, y, isNew);
    };
    bench.addEventListener('mousedown', (down) => {
      if (down.button || !isOn()) return;
      down.preventDefault();
      down.stopImmediatePropagation();
      const ending = new AbortController();
      point(down, true);
      page.addEventListener('mousemove', (event) => { if (event.buttons & 1) point(event, false); else ending.abort(); }, { signal: ending.signal });
      page.addEventListener('mouseup', () => { ending.abort(); }, { signal: ending.signal });
    }, { capture: true, signal });
    let finger = false;
    bench.addEventListener('touchstart', (event) => {
      finger = isOn() && event.touches.length === 1;
      if (!finger) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      point(event.touches[0]!, true);
    }, { capture: true, passive: false, signal });
    bench.addEventListener('touchmove', (event) => {
      if (!finger || event.touches.length !== 1) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      point(event.touches[0]!, false);
    }, { capture: true, passive: false, signal });
  }
  onLaser: ((x: number, y: number, isNew: boolean) => void) | undefined; // for the others who see the page

  // ---- the others ----

  readonly #others = new OthersLayer();
  #there: readonly Someone[] = [];
  seeOthers(who: Person, send: (sign: ChartSign) => void): Others { return seeOthers(this, who, send); }
  get others(): readonly Someone[] { return this.#there; }
  set others(others: readonly Someone[]) { this.#there = others; this.#hint.show(); this.view.later(); }
  onPoint: ((point: Point | undefined) => void) | undefined; // where the pointer is on the page, for them

  // What is seen, for others who are to see the same (kit/place.ts).
  readonly #place = new PlaceTeller();
  get place(): ChartPlace { return placeIn(this); }
  set onPlace(told: (() => void) | undefined) { this.#place.told = told; this.view.later(); }
  goToPlace(place: unknown): void { goToPlace(this, place); }

  // ---- links and menus ----

  #hit(event: MouseEvent) { return hitTest(this.document, [...this.path], ...this.view.pointAt(event), this.view.environment, { tolerance: 3 / this.view.scale }); }
  #isSeen([x, y]: Point): boolean { const { seen } = this.view; return x >= seen.x && y >= seen.y && x <= seen.x + seen.width && y <= seen.y + seen.height; }
  #linkAt(event: MouseEvent): ShapeLink | undefined {
    const hit = this.#hit(event);
    for (let path = hit?.path; path && path.length >= 4; path = path.slice(0, -2)) {
      const view = viewAt(this.document, path), link = view && defaultLink(view);
      if (link?.url || link?.page) return link;
    }
    return undefined;
  }
  #follow(event: MouseEvent): void { const link = this.#linkAt(event); if (link) this.follow(link); }
  follow(link: ShapeLink): void {
    if (link.url) { openUrl(externalTarget(link), this.options); return; }
    const target = link.page && localTarget(this.document.pages, link.page);
    if (!target) return;
    this.go(target.page);
    const sheet = this.sheet;
    if (!target.shape || !sheet) return;
    const sheets = pageSheets(this.document, sheet), id = /^Sheet\.(\d+)$/i.exec(target.shape)?.[1];
    const view = sheets.named(target.shape) ?? (id && sheets.get(id));
    if (view) this.bring(this.boxOf({ view }));
  }

  // What the other button is pressed on is selected, unless it is already: the menu is for that.
  #aim(event: MouseEvent): void {
    if (this.isReadOnly) return;
    if (this.using || this.mode !== 'select') { this.#away(); }
    const hit = this.#hit(event), own = shapesIn(this.selection).shapes;
    if (hit && own.some(({ path }) => path.every((key, i) => key === hit.path[i]))) return;
    this.input.select(hit ? { shapes: [{ path: hit.path.slice(0, 4) }] } : NOTHING);
  }
  openMenu(event: MouseEvent): void { this.shell.openMenu(event, menuAt(this, this.isReadOnly ? this.#hit(event)?.path : undefined)); }

  // As it is to be saved. Nothing has to be entered or worked out before that, as in a workbook.
  finish(): boolean { return true; }
  toSave(): Promise<VisioDocument> { return Promise.resolve(this.document); }

  stop(): void {
    this.#ending.abort();
    this.laser.stop();
    this.view.stop();
    this.shell.stop();
  }
}

const TOGGLED: Partial<Record<Toggled, (isOn: boolean) => Patch<CharacterProps>>> = {
  bold: (isOn) => ({ bold: !isOn }), italic: (isOn) => ({ italic: !isOn }), underline: (isOn) => ({ underline: isOn ? 'none' : 'single' }), strike: (isOn) => ({ strike: isOn ? 'none' : 'single' }),
};
const merged = (one: ShapeLook, other: ShapeLook): ShapeLook => ({ ...one, ...other, ...((one.line || other.line) && { line: { ...one.line, ...other.line } }), ...((one.ends || other.ends) && { ends: { ...one.ends, ...other.ends } }) });
