// Working on the slides that `view.ts` shows, and what the controls of the toolbars work on.
import type { DrawnNames } from '../../core/fonts/pack.ts';
import type { ColorContext, Rgba } from '../../core/color.ts';
import type { ChartKind } from '../../core/chart/create.ts';
import type { ChartSelection } from '../../core/chart/edit/context.ts';
import type { ChartCommand } from '../../core/chart/edit/pointer/selected.ts';
import { get, type Edit, type Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import type { Media } from '../../core/document/document.ts';
import { drawingAt, type DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { Mode } from '../../core/drawing/edit/pointer/grips.ts';
import type { Tool } from '../../core/drawing/edit/pointer/drag.ts';
import { blockOf, type CellBlock, type CellSelection } from '../../core/drawing/edit/table.ts';
import { groupsAround } from '../../core/drawing/edit/transform.ts';
import type { Drawing, DrawingTable } from '../../core/drawing/model.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import type { Editor } from '../../core/edit/editor.ts';
import type { Person } from '../../core/edit/presence.ts';
import { isDrawingSelection, isTextSelection } from '../../core/edit/shapes/selection.ts';
import { rectPath, solid, type Scene } from '../../core/paint/scene.ts';
import type { Patch } from '../../core/text/delta.ts';
import { type Formatting, isOn } from '../../core/text/edit/format.ts';
import type { Pinching } from '../../core/text/edit/input/editor-input.ts';
import { isMac } from '../../core/text/edit/input/keys.ts';
import type { TextContext } from '../../core/text/edit/context.ts';
import { select, type TextEdit, type TextRange, type TextSelection } from '../../core/text/edit/selection.ts';
import type { CharacterProps, Hyperlink, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, isRichText, textLength } from '../../core/text/text.ts';
import { isSlideSelection, onSlides, selectSlides, TEXT, textOfAll, textsOf, textsOfDrawings, type SlideSelection } from '../../slides/edit/context.ts';
import { insertDrawing, insertPictureOn } from '../../slides/edit/drawings.ts';
import { editPresentation } from '../../slides/edit/editor.ts';
import { formatParagraphs, formatText, formattingOf, linkAt, resizeText, toggleText } from '../../slides/edit/text.ts';
import { cellsOf, drawnIn, isDrawn, isText, onCells, onDrawn, onText, slideInput, type PresentationSelection, type SlideInput } from '../../slides/input/index.ts';
import { overviewInput, type OverviewInput } from '../../slides/input/overview/index.ts';
import { hitTest, inCharts, type Hit } from '../../slides/layout/index.ts';
import { selectionRects, type SlideCaret } from '../../slides/layout/positions.ts';
import { sheetAt, type Sheet } from '../../slides/resolve/index.ts';
import type { Presentation, Slide } from '../../slides/model.ts';
import { isToldShow, type ToldShow } from '../../slides/show/told.ts';
import { type Palette, paletteOf, SHADES } from '../kit/colors.ts';
import type { Entries, Option } from '../kit/control.ts';
import { h, setStyle } from '../kit/dom.ts';
import type { Asked } from '../kit/find-panel.ts';
import type { Kit } from '../kit/flyout.ts';
import { editorWith, type OfficeOptions, Shell } from '../kit/shell.ts';
import { PlaceTeller } from '../kit/place.ts';
import { type Others, type SelectionSign, Together } from '../kit/together.ts';
import { Zoom, type Zoomed } from '../kit/zoom.ts';
import type { DrawingCommand, DrawingUi } from '../drawing/ui.ts';
import type { TextUi, Toggled } from '../text/controls.ts';
import { FONT_NAMES, fontOptions } from '../text/fonts.ts';
import { follow } from './links.ts';
import { menuAt, sectionMenu } from './menu.ts';
import type { Notes } from './notes.ts';
import type { Painter } from './painter.ts';
import type { PresentOptions, Show } from './present.ts';
import { standingLooks } from './standing.ts';
import { goToPlace, placeIn, seenIn, type SlidePlace } from './together.ts';
import type { Over, SlidesView } from './view.ts';

export type SlidesOptions = OfficeOptions<SlidesUi> & {
  readonly notes?: boolean;                // whether the notes are seen from the start. Without it they are, but not on a phone
  readonly page?: number;                  // the slide that is seen first, from 1 on
  readonly speaker?: false;                // no second window for whoever speaks: where a page may open none
};
export type SlideTextCommand = (document: Presentation, selection: TextSelection, context: TextContext<Presentation>) => TextEdit | undefined;
export type SlideDrawingCommand = (document: Presentation, selection: DrawingSelection) => Edit<DrawingSelection> | undefined;
export type SlideCommand = (document: Presentation, selection: SlideSelection) => Edit<SlideSelection>;
export interface Cells { readonly path: Path; readonly table: DrawingTable; readonly block: CellBlock }

const FAR = 90, PAUSE = 160;               // pixels of the wheel for the next slide, and milliseconds until the one after that

// Asked by many controls for the same document and selection, and worked out once.
interface Known { readonly of: readonly unknown[]; texts?: readonly Path[]; at?: TextSelection | null; formatting?: Formatting; drawn?: readonly Drawing[]; cells?: Cells | null; sheet?: Sheet | null }

export const editorFor = (document: Presentation, options: SlidesOptions) => editorWith(editPresentation<PresentationSelection>, document, options);

export class SlidesUi implements TextUi, DrawingUi, Zoomed, Over {
  readonly shell: Shell<SlidesUi>;
  readonly view: SlidesView;
  readonly editor: Editor<Presentation, PresentationSelection>;
  readonly input: SlideInput;              // on the slide
  readonly overview: OverviewInput;        // in the list
  readonly zoom: Zoom;
  readonly options: SlidesOptions;
  author: string;
  index = 0;                               // of the slide that is seen
  standing: { readonly list: 'layouts' | 'masters'; readonly id: string } | undefined; // or what slides stand on
  found: readonly TextRange[] = [];        // what somebody is looking for
  painter: Painter | undefined;            // the look of one thing, for others
  notes: Notes | undefined;
  readonly painting = new Set<() => void>(); // what is done after the slide is painted, by whatever shows something of it elsewhere
  readonly #ending = new AbortController();
  readonly #start = h('button', { class: 'to-start to-writes', type: 'button' }, 'Add a slide');
  #id: string | undefined;                 // of the slide, for others may put one in before it

  constructor(document: Presentation, options: SlidesOptions, make: (ui: SlidesUi) => { readonly shell: Shell<SlidesUi>; readonly view: SlidesView }, editor = editorFor(document, options)) {
    this.options = options;
    this.author = options.author ?? 'Author';
    this.editor = editor;
    this.editor.selection = { drawings: [] };
    this.zoom = new Zoom(options.zoom, (zoom, at) => { this.view.isFit = this.zoom.wish === 'page'; this.view.zoom(zoom, at); this.shell.done(); }, options.onZoom, 'page');
    ({ shell: this.shell, view: this.view } = make(this));
    const { view, shell } = this, { signal } = this.#ending, common = {
      editor, environment: () => view.environment,
      through: (document: Presentation, selection: PresentationSelection, edit: Edit<PresentationSelection>): Edit<PresentationSelection> => (this.isReadOnly ? { ops: [], selection } : this.standing ? standingLooks(document, edit) : edit),
      isReadOnly: () => this.isReadOnly,
      menu: (at: MouseEvent) => { this.openMenu(at); },
      changed: () => { this.changed(); },
    };
    this.index = view.index;
    this.#id = document.slides[this.index]?.id;
    this.input = slideInput({ ...common, label: 'Slide', sheet: () => this.sheetPath, zoom: () => view.scale, pointAt: view.pointAt, pinched: (pinching) => { this.#pinch(pinching); } });
    this.overview = overviewInput({ ...common, label: 'Slides', current: () => this.index, slideAt: (event) => view.list.at(event) });
    editor.on(() => { this.found = []; options.onChange?.(); });
    for (const stop of [this.input.listen(view.bench), this.overview.listen(view.list.all)]) signal.addEventListener('abort', stop);
    const { bench, scroller, list } = view;
    for (const element of [bench, list.all]) element.addEventListener('contextmenu', (event) => { event.preventDefault(); if (event.button === 2 || event.ctrlKey) this.#aim(event, element === bench); this.openMenu(event); }, { signal });
    bench.addEventListener('mousemove', (event) => { if (!event.buttons) setStyle(bench, { cursor: this.painter ? 'copy' : this.#linkAt(event) ? 'pointer' : this.#cursorAt(event) }); }, { signal, passive: true });
    bench.addEventListener('pointerup', () => { if (this.painter) requestAnimationFrame(() => { this.painter?.paint(this); }); }, { signal });
    scroller.addEventListener('mousedown', (event) => { if (event.target === scroller) { event.preventDefault(); this.focus(); } }, { signal }); // its bars do not take the keyboard
    // With Ctrl a link is followed, and nothing is chosen by that click.
    for (const name of ['pointerdown', 'mousedown', 'click'] as const) scroller.addEventListener(name, (event) => {
      const link = event.button || !bench.contains(event.target as Node) ? undefined : this.#linkAt(event);
      if (!link) return;
      event.preventDefault();
      event.stopPropagation();
      if (name === 'click') follow(this, link);
    }, { capture: true, signal });
    list.all.addEventListener('dblclick', () => { this.select({ drawings: [] }); }, { signal });
    list.onSection = (index, event) => { shell.openMenu(event, sectionMenu(this, index)); };
    this.#start.addEventListener('click', () => { shell.act('new-slide'); });
    this.#turnPages(scroller, signal);
    this.zoom.listen(scroller, signal);
    this.#others = new Together<PresentationSelection>(editor, { isSelection: (value) => isTextSelection(value) || isDrawingSelection(value) || isSlideSelection(value), seen: (other) => seenIn(this, other), later: () => { view.later(); } });
    bench.append(this.#others.element);
    view.over = this;
    this.changed();
  }

  // ---- what there is ----

  get kit(): Kit { return this.shell.kit; }
  get document(): Presentation { return this.editor.document; }
  get root(): Presentation { return this.document; }
  get selection(): PresentationSelection { return this.editor.selection ?? { drawings: [] }; }
  get isReadOnly(): boolean { return this.shell.isReadOnly; }
  set isReadOnly(isReadOnly: boolean) {
    if (isReadOnly === this.isReadOnly) return;
    if (isReadOnly) {
      this.painter = undefined;
      void this.tool(undefined);
      void this.mode(undefined);
      if (this.standing) this.go(this.index); // the way back to the slides is a tool
    }
    this.shell.isReadOnly = isReadOnly;
    this.view.prompts = !isReadOnly;
    this.changed();
    this.view.now();
  }
  get slide(): Slide | undefined { return this.standing ? undefined : this.document.slides[this.index]; }
  get sheetPath(): Path | undefined { return this.standing ? [this.standing.list, this.standing.id] : this.document.slides[this.index] && ['slides', this.index]; }
  get list(): Path { return [...this.sheetPath ?? ['slides', this.index], 'shapes']; }
  get standingName(): string {
    const { standing, document: { layouts, masters } } = this;
    return (standing?.list === 'layouts' ? entryOf(layouts, standing.id)?.name : standing && entryOf(masters, standing.id)?.name) ?? (standing?.list === 'layouts' ? 'Layout' : 'Master');
  }
  get canInsert(): boolean { return this.sheetPath !== undefined && !this.isReadOnly; }
  get chosen(): SlideSelection { const { selection } = this; return 'slides' in selection && selection.slides.length ? selection : selectSlides(this.index); } // the slides that commands are for

  #known: Known | undefined;
  get #now(): Known {
    const of = [this.document, this.selection, this.index, this.standing];
    return this.#known?.of.every((one, i) => one === of[i]) ? this.#known : (this.#known = { of });
  }
  get sheet(): Sheet | undefined {
    const now = this.#now;
    if (now.sheet === undefined) now.sheet = (this.sheetPath && sheetAt(this.document, this.sheetPath)) ?? null;
    return now.sheet ?? undefined;
  }
  // The texts of the drawings that are selected as such, for which the buttons for text are as well.
  get #texts(): readonly Path[] { const { selection } = this; return this.#now.texts ??= isDrawn(selection) ? textsOfDrawings(this.document, selection).filter((path) => isRichText(get(this.document, path))) : []; }
  get at(): TextSelection | undefined {
    const { selection } = this;
    if (isText(selection)) return selection;
    const [first] = this.#texts;
    return (this.#now.at ??= first ? select(first, 0, textLength(get(this.document, first) as never)) : null) ?? undefined;
  }
  get takesText(): boolean { return this.at !== undefined; }
  get isWriting(): boolean { return isText(this.selection); }
  get formatting(): Formatting { return this.#now.formatting ??= formattingOf(this.document, this.at!, this.isWriting ? this.context : textOfAll(this.#texts)); }
  get context(): TextContext<Presentation> { return isText(this.selection) && this.selection.focus.path.includes('chart') ? inCharts(this.view.environment) : TEXT; }
  // Those that are selected, or the one that somebody writes in.
  get drawn(): readonly Drawing[] { return this.#now.drawn ??= drawnIn(this.document, this.selection).drawings.flatMap(({ path }) => drawingAt(this.document, path) ?? []); }
  get chart(): ChartSelection | undefined { return this.input.chart; }
  // The table that somebody is in, or that is selected as a whole.
  get cells(): Cells | undefined {
    const now = this.#now;
    if (now.cells === undefined) now.cells = this.#cells() ?? null;
    return now.cells ?? undefined;
  }
  #cells(): Cells | undefined {
    const { document, selection, drawn } = this, [only] = drawn, path = drawnIn(document, selection).drawings[0]?.path;
    if (drawn.length !== 1 || only?.type !== 'table' || !path) return undefined;
    const { table } = only, cells = isText(selection) ? cellsOf(document, selection) : undefined, block = cells && blockOf(document, cells);
    return { path, table, block: block ?? { top: 0, left: 0, bottom: table.rows.length - 1, right: table.columns.length - 1 } };
  }

  get theme(): Theme | undefined { return this.sheet?.theme ?? Object.values(this.document.themes)[0]; }
  get colors(): ColorContext { const { theme, sheet } = this; return { ...(theme && { theme: theme.colors }), ...(sheet && { map: sheet.colorMap }) }; }
  #palette: { readonly theme: unknown; readonly map: unknown; readonly palette: Palette } | undefined;
  get palette(): Palette {
    const { theme, map } = this.colors;
    if (!this.#palette || this.#palette.theme !== theme || this.#palette.map !== map) this.#palette = { theme, map, palette: paletteOf(this.colors, SHADES.slides) };
    return this.#palette.palette;
  }
  fontName(font: string): string { return font.startsWith('+') ? (font.startsWith('+mj') ? this.theme?.major : this.theme?.minor)?.latin ?? '' : font; }
  readonly fontOptions = (drawn?: DrawnNames): readonly Option[] => {
    const { document: { slides }, theme } = this, used = new Set<string>();
    for (const { shapes } of slides) for (const shape of shapes) for (const { text } of textsOf(shape, [])) for (const block of text.blocks) {
      if (isParagraph(block)) for (const { props } of block.content) if (props.font?.latin && !props.font.latin.startsWith('+')) used.add(props.font.latin);
    }
    return fontOptions({ names: this.options.fontNames ?? FONT_NAMES, used, drawn, fonts: this.view.environment.fonts, ...(theme && { theme: { major: theme.major.latin, minor: theme.minor.latin } }) });
  };

  // ---- what is done ----

  text(command: SlideTextCommand, join?: string): boolean { return this.input.run(onText(command, this.context), join); }
  draw(command: DrawingCommand): boolean { return this.input.run(onDrawn((document, selection) => command(document, selection, onSlides(document, this.view.environment.presets)))); }
  drawings(command: SlideDrawingCommand): boolean { return this.input.run(onDrawn(command)); }
  inCells(command: (document: Presentation, selection: CellSelection) => Edit<CellSelection> | undefined): boolean { return this.input.run(onCells(command)); }
  onChart(command: ChartCommand<unknown>): void { this.input.run(this.input.onChart(command as ChartCommand<Presentation>)); }
  // For the slides that are chosen in the list, or the one that is seen. What is selected on it stays so, unless other slides are chosen by it.
  slides(command: SlideCommand): boolean {
    return this.overview.run((document, selection) => {
      const { chosen } = this, edit = command(document, chosen), isSame = edit.selection === chosen || (edit.selection.slides.length === chosen.slides.length && edit.selection.slides.every(({ path }, i) => path[1] === chosen.slides[i]!.path[1]));
      return { ops: edit.ops, selection: isSame ? selection : edit.selection };
    });
  }
  // For the document as a whole.
  change(command: (document: Presentation) => { readonly ops: Edit<unknown>['ops'] }, join?: string): boolean { return this.input.run((document, selection) => ({ ops: command(document).ops, selection }), join); }
  select(selection: PresentationSelection): void {
    ('slides' in selection ? this.overview : this.input).select(selection);
    this.focus();
  }
  // The number of the slide, as in the list.
  get page(): number { return this.index + 1; }
  set page(page: number) { this.go(page - 1); }

  // To another slide.
  go(to: number): void {
    const { slides } = this.document, index = Math.max(0, Math.min(slides.length - 1, to));
    if (index === this.index && !this.standing) return;
    this.standing = undefined;
    this.index = index;
    this.#id = slides[index]?.id;
    if ('slides' in this.selection) this.overview.select(selectSlides(index));
    else this.input.select({ drawings: [] });
    this.view.scroller.scrollTo(0, 0);
    this.changed();
  }

  isOn(what: Toggled): boolean { return isOn(this.formatting, what); }
  toggle(what: Toggled): void { this.text((document, at, context) => toggleText(document, at, what, context)); }
  format(change: Patch<CharacterProps>): void { this.text((document, at, context) => formatText(document, at, change, context)); }
  formatParagraphs(change: Patch<ParagraphProps>): void { this.text((document, at, context) => formatParagraphs(document, at, change, context)); }
  resize(direction: -1 | 1): void { this.text((document, at, context) => resizeText(document, at, direction, context)); }

  // Something new, in the middle or where there is a place for it.
  put(make: (room: { readonly width: number; readonly height: number }) => Parameters<typeof insertDrawing>[2]): void {
    const { list } = this, { width, height } = this.document;
    this.input.run((document, selection) => insertDrawing(document, list, make({ width, height }), isDrawn(selection) ? selection : undefined));
    this.input.focus();
  }
  putPicture(media: Media): void {
    const { list } = this;
    this.input.run((document, selection) => insertPictureOn(document, list, media, isDrawn(selection) ? { selection } : {}));
    this.input.focus();
  }
  async putChart(kind: ChartKind): Promise<void> {
    const [{ newChart }, { chart }] = await Promise.all([import('../../core/chart/edit/data.ts'), import('../../core/drawing/edit/insert.ts')]);
    this.put(({ width, height }) => chart(newChart(kind), { x: width * 0.2, y: height * 0.2, width: width * 0.6, height: height * 0.6 }));
  }

  tool(tool: Tool | undefined): Promise<void> {
    if (!isDrawn(this.selection)) this.input.select({ drawings: [] });
    this.input.drawings().draw(tool);
    setStyle(this.view.bench, { cursor: tool ? 'crosshair' : undefined });
    this.input.focus();
    this.shell.done();
    return Promise.resolve();
  }
  mode(mode: Mode | undefined): Promise<void> {
    this.input.drawings().edit(mode);
    this.changed();
    return Promise.resolve();
  }

  // (a show has the keyboard as long as it lasts: what is typed is not for the slides behind it)
  focus(): void { (this.#show ?? ('slides' in this.selection ? this.overview : this.input)).focus(); }
  // Opens the window in which one looks for something, with something to look for in it if that is known.
  async find(asked: Asked = {}): Promise<void> { (await import('./find.ts')).openFind(this, asked); }

  // ---- what is shown ----

  changed(): void {
    this.#follow();
    const { view, overview } = this, { goal } = overview, isNone = this.sheetPath === undefined;
    view.update(this.document, this.sheetPath, { current: this.index, chosen: overview.chosen, goal });
    if ('slides' in this.selection) overview.place(...view.list.placeOf(this.index));
    if (isNone !== this.#start.isConnected) { if (isNone) view.scroller.append(this.#start); else this.#start.remove(); }
    this.shell.done();
  }

  // Whatever is selected is seen: undoing something may lead to another slide.
  #follow(): void {
    const { document: { slides, layouts, masters }, selection } = this, path = 'slides' in selection ? selection.slides.at(-1)?.path : isText(selection) ? selection.focus.path : selection.drawings[0]?.path, [list, key] = path ?? [];
    if (list === 'slides') { this.standing = undefined; this.index = key as number; }
    else if (list === 'layouts' || list === 'masters') this.standing = { list, id: key as string };
    else if (slides[this.index]?.id !== this.#id) {
      const now = slides.findIndex(({ id }) => id === this.#id);
      if (now >= 0) this.index = now;
    }
    if (this.standing && !Object.hasOwn(this.standing.list === 'layouts' ? layouts : masters, this.standing.id)) this.standing = undefined;
    this.index = Math.max(0, Math.min(this.index, slides.length - 1));
    this.#id = slides[this.index]?.id;
  }

  #cursorAt(event: MouseEvent): string | undefined {
    const cursor = this.input.cursor(this.view.pointAt(event));
    return this.isReadOnly && cursor !== 'text' ? undefined : cursor;
  }

  get shown(): Presentation { return this.isReadOnly ? this.document : this.input.shown.document; } // while something is dragged as it would be then
  get caret(): SlideCaret | undefined { return this.isReadOnly || 'slides' in this.selection ? undefined : this.input.caret; }
  marks(): Scene {
    const found = this.found.length ? foundOn(this) : [], own = 'slides' in this.selection || (this.isReadOnly && !this.isWriting) ? [] : this.input.marks();
    return found.length ? [...found, ...own] : own;
  }
  painted(): void {
    const { caret, view } = this;
    for (const show of this.painting) show();
    this.#others.painted();
    this.#place.tell(this.#place.told && this.place);
    if (!caret) return;
    const [x, y] = view.placeOf(caret.from), [right, bottom] = view.placeOf(caret.to);
    this.input.place(Math.min(x, right), Math.min(y, bottom), Math.max(12, Math.abs(bottom - y)));
  }

  #pinch({ phase, from, to }: Pinching): void {
    const far = ([a, b]: Pinching['from']): number => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (phase === 'down') this.#pinched = this.zoom.now;
    else this.zoom.set(this.#pinched * far(to) / Math.max(1, far(from)), to[0]);
  }
  #pinched = 1;

  // The wheel goes on to the next slide where there is nothing more to scroll, and so do the keys that do in the list.
  #turnPages(scroller: HTMLElement, signal: AbortSignal): void {
    let far = 0, last = 0;
    scroller.addEventListener('wheel', (event) => {
      const { deltaY, deltaMode, ctrlKey, timeStamp } = event, by = deltaMode ? deltaY * 30 : deltaY;
      if (ctrlKey || !by) return;
      const rest = by > 0 ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop : scroller.scrollTop;
      if (rest > 1) { far = 0; return; }
      far = Math.sign(far) === Math.sign(by) ? far + by : by;
      if (Math.abs(far) < FAR || timeStamp - last < PAUSE) return;
      far = 0;
      last = timeStamp;
      this.go(this.index + Math.sign(by));
    }, { passive: true, signal });
    this.view.bench.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || this.isWriting || this.drawn.length) return;
      const to = { PageDown: this.index + 1, ArrowDown: this.index + 1, ArrowRight: this.index + 1, PageUp: this.index - 1, ArrowUp: this.index - 1, ArrowLeft: this.index - 1, Home: 0, End: this.document.slides.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      this.go(to);
    }, { signal });
  }

  #hit(event: MouseEvent): Hit | undefined {
    const { sheet, view } = this;
    return sheet && hitTest(sheet, ...view.pointAt(event), view.environment, { tolerance: 3 / view.scale, prompts: true });
  }
  #linkAt(event: MouseEvent): Hyperlink | undefined {
    if (!(isMac() ? event.metaKey : event.ctrlKey)) return undefined;
    const hit = this.#hit(event);
    return (hit?.text && linkAt(this.document, { anchor: hit.text, focus: hit.text })?.link) ?? hit?.drawing.link;
  }

  // What the other button is pressed on is selected, unless it is already: the menu is for that.
  #aim(event: MouseEvent, isOnSlide: boolean): void {
    const { document, selection, view } = this;
    if (!isOnSlide) {
      const at = view.list.at(event);
      if (at && !('slides' in selection && this.overview.chosen.includes(at.index))) this.overview.select(selectSlides(at.index));
    } else {
      const hit = this.#hit(event);
      if (hit && drawnIn(document, selection).drawings.some(({ path }) => path.every((key, i) => key === hit.path[i]))) return;
      this.input.select({ drawings: hit ? [{ path: groupsAround(document, hit.path)[0]?.path ?? hit.path }] : [] });
    }
  }

  openMenu(event: MouseEvent): void {
    this.shell.openMenu(event, menuAt(this));
  }

  // The show, over everything. The screen is asked for at once, for browsers only give it to somebody who has just clicked.
  present(fromStart = false): Promise<void> {
    if (this.#show || this.#isComing) return Promise.resolve();
    const { audience: told } = this;
    return this.#open(!told, () => ({ told, from: fromStart ? undefined : this.document.slides[this.index]?.id }));
  }

  // Whoever watches the show on a machine of their own, and is told what to show there with `watch`: undefined when it is over. As long as
  // there is somebody, `present` leaves the screen to them, and has the notes, what comes next and the time around the slide.
  audience: ((show: ToldShow | undefined) => void) | undefined;
  get showing(): ToldShow | undefined { return this.#show?.isAudience === false ? this.#show.told : undefined; } // for somebody who has just come
  endShow(): void { if (this.#show?.isAudience === false) this.#show.stop(); }

  // The show of somebody else. Takes anything, for it comes from others.
  watch(told: unknown): void {
    this.#told = isToldShow(told) ? told : undefined;
    if (this.#show?.isAudience === false || this.#isComing) return;
    if (!this.#told) this.#show?.stop();
    else if (this.#show) this.#show.follow(this.#told);
    else void this.#open(false, () => (this.#told ? { audience: this.#told } : undefined));
  }
  #told: ToldShow | undefined;

  async #open(isFull: boolean, options: () => PresentOptions | undefined): Promise<void> {
    const screen = h('div', { class: 'to-show', tabindex: '-1' });
    this.#isComing = true;
    this.shell.root.append(screen);
    if (isFull) void screen.requestFullscreen?.().catch(() => {});
    try {
      const { present } = await import('./present.ts'), how = this.#ending.signal.aborted ? undefined : options();
      if (how) this.#show = present(this, screen, { ...how, ended: () => { this.#show = undefined; } });
      else screen.remove();
    } catch (error) {
      screen.remove();
      throw error;
    } finally { this.#isComing = false; }
  }
  #isComing = false;
  #show: Show | undefined;

  // ---- the others ----

  // Who else has it open, and where they are (kit/together.ts).
  readonly #others: Together<PresentationSelection>;
  seeOthers(who: Person, send: (sign: SelectionSign) => void): Others { return this.#others.see(who, send); }
  // What is seen, for others who are to see the same (kit/place.ts).
  readonly #place = new PlaceTeller();
  get place(): SlidePlace | undefined { return placeIn(this); }
  set onPlace(told: (() => void) | undefined) { this.#place.told = told; this.view.later(); }
  goToPlace(place: unknown): void { goToPlace(this, place); }

  // As it is to be saved. Nothing has to be entered or worked out before that, as in a workbook.
  finish(): boolean { return true; }
  toSave(): Promise<Presentation> { return Promise.resolve(this.document); }

  stop(): void {
    this.#show?.stop();
    this.#ending.abort();
    this.view.stop();
    this.shell.stop();
  }
}

// What is found on the slide that is seen, under what is selected.
const YELLOW: Rgba = [255, 214, 64, 0.45];
function foundOn({ found, sheet, sheetPath = [], view: { environment } }: SlidesUi): Scene {
  if (!sheet) return [];
  return found.filter(({ path }) => path[0] === sheetPath[0] && path[1] === sheetPath[1] && path[2] === 'shapes').flatMap((range) => {
    const { rects = [], matrix } = selectionRects(sheet, range, environment) ?? {};
    return rects.length ? [{ type: 'group', ...(matrix && { transform: matrix }), items: rects.map((rect) => ({ type: 'path', path: rectPath(rect), fill: solid(YELLOW) }) as const) } as const] : [];
  });
}
