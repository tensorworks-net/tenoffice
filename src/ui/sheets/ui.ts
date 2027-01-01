// Writing in the sheet that `view.ts` shows, and what the controls of the toolbars work on.
import type { DrawnNames } from '../../core/fonts/pack.ts';
import type { ColorContext } from '../../core/color.ts';
import type { ChartKind } from '../../core/chart/create.ts';
import type { ChartSelection } from '../../core/chart/edit/context.ts';
import type { ChartCommand } from '../../core/chart/edit/pointer/selected.ts';
import type { Media } from '../../core/document/document.ts';
import { chain, type Edit } from '../../core/document/op.ts';
import { drawingAt } from '../../core/drawing/edit/places.ts';
import type { Tool } from '../../core/drawing/edit/pointer/drag.ts';
import type { Mode } from '../../core/drawing/edit/pointer/grips.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Editor } from '../../core/edit/editor.ts';
import type { Person } from '../../core/edit/presence.ts';
import { isDrawingSelection, isTextSelection } from '../../core/edit/shapes/selection.ts';
import type { Patch } from '../../core/text/delta.ts';
import { type Formatting, formatParagraphs, formattingOf, formatText, isOn, toggleText as toggleLetters, TOGGLES } from '../../core/text/edit/format.ts';
import type { Pinching } from '../../core/text/edit/input/editor-input.ts';
import { isMac } from '../../core/text/edit/input/keys.ts';
import type { TextEdit, TextSelection } from '../../core/text/edit/selection.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { editDrawings, insertChart } from '../../sheets/edit/drawings.ts';
import { editWorkbook } from '../../sheets/edit/editor.ts';
import type { FoundCell } from '../../sheets/edit/find.ts';
import { commonFormat, type FormatChange, formatCells, resizeText, toggleText } from '../../sheets/edit/formats.ts';
import { isEditable } from '../../sheets/edit/page.ts';
import { type EditContext, isSheetSelection, select, type Selected, selected, type SheetCommand, type SheetSelection } from '../../sheets/edit/selection.ts';
import { grown, SHAPE_TEXT } from '../../sheets/edit/shape-text.ts';
import { Calculation } from '../../sheets/formula/calculation.ts';
import { areCells, isDrawn, isText, pointTo, sheetInput, type SheetInput, sheetOf, type WorkbookSelection } from '../../sheets/input/index.ts';
import { sheetHit, type SheetHit } from '../../sheets/layout/hit.ts';
import type { CellRange } from '../../sheets/grid.ts';
import type { CellFormat, Sheet, Workbook } from '../../sheets/model.ts';
import type { Place } from '../../sheets/refs.ts';
import { type Palette, paletteOf, SHADES } from '../kit/colors.ts';
import type { Entries, Option } from '../kit/control.ts';
import { setStyle } from '../kit/dom.ts';
import type { Asked } from '../kit/find-panel.ts';
import type { Kit } from '../kit/flyout.ts';
import { editorWith, type OfficeOptions, type Shell } from '../kit/shell.ts';
import { PlaceTeller } from '../kit/place.ts';
import { type Others, type SelectionSign, Together } from '../kit/together.ts';
import { Zoom, type Zoomed } from '../kit/zoom.ts';
import type { DrawingCommand, DrawingUi } from '../drawing/ui.ts';
import { SIZES, type TextUi, type Toggled } from '../text/controls.ts';
import { FONT_NAMES, fontOptions } from '../text/fonts.ts';
import { CellBar } from './bar.ts';
import { alignmentOf, asFormatting, fontChange } from './letters.ts';
import { Over } from './over.ts';
import { whyNot } from './entered.ts';
import { menuAt } from './menu.ts';
import { type Allowed, isRefused } from './protection.ts';
import { summaryOf, type Summary } from './summary.ts';
import { SheetTabs } from './tabs.ts';
import { goToPlace, placeIn, seenIn, type SheetPlace } from './together.ts';
import type { Tracing } from './tracing.ts';
import type { SheetsView } from './view.ts';

export interface SheetsOptions extends OfficeOptions<SheetsUi> {
  readonly locale?: string;                // how numbers, dates and formulas are written: 'de-DE'. Without it 'en-US'
}
export type CellsCommand = (workbook: Workbook, selection: SheetSelection) => SheetCommand | undefined;

// Asked by many controls for the same document and selection, and worked out once.
interface Known { readonly document: Workbook; readonly selection: WorkbookSelection; format?: CellFormat; formatting?: Formatting; drawn?: readonly Drawing[]; selected?: Selected }

const MOVES = /resize|move|crosshair|grab/;  // of what somebody can do who may change something
const GOES = /^(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/;

export const editorFor = (document: Workbook, options: SheetsOptions) => editorWith(editWorkbook<WorkbookSelection>, document, options);

export class SheetsUi implements TextUi, DrawingUi, Zoomed {
  readonly shell: Shell<SheetsUi>;
  readonly view: SheetsView;
  readonly editor: Editor<Workbook, WorkbookSelection>;
  readonly input: SheetInput;
  readonly zoom: Zoom;
  readonly tabs: SheetTabs;
  readonly options: SheetsOptions;
  readonly calculation: Calculation;
  author: string;
  copied: { readonly document: Workbook; readonly selection: SheetSelection } | undefined; // for pasting only a part of it
  goal: Place | undefined;                 // the cell that is to be brought into sight
  isGoing = false;                         // to a place that may be on another sheet
  found: readonly FoundCell[] = [];        // what somebody is looking for
  tracing: Tracing | undefined;            // arrows from cells to the formulas that use them, since somebody asked for some
  isInBar = false;                         // somebody writes in the bar above the sheet, so the caret is there
  readonly #ending = new AbortController();
  #cells: SheetSelection;                  // those that were selected last, also while a drawing is
  readonly #left = new Map<string, SheetSelection>(); // and on each sheet
  #allowed: Allowed | undefined;           // what the command is for that is being done
  #tool: Tool | undefined;
  #mode: Mode | undefined;
  #at: Place | undefined;
  #summing: ReturnType<typeof setTimeout> | undefined;

  constructor(document: Workbook, options: SheetsOptions, make: (ui: SheetsUi) => { readonly shell: Shell<SheetsUi>; readonly view: SheetsView }, editor = editorFor(document, options)) {
    this.options = options;
    this.author = options.author ?? 'Author';
    const calculation = this.calculation = new Calculation(document);
    ({ shell: this.shell, view: this.view } = make(this));
    const { view, shell } = this, { signal } = this.#ending;
    this.zoom = new Zoom(view.zoom, (zoom, at) => { const { wish } = this.zoom; view.setZoom(zoom, at, typeof wish === 'string' ? wish : undefined); shell.done(); }, options.onZoom);
    this.editor = editor;
    this.editor.selection = this.#cells = firstSelection(document, view.index);
    this.input = sheetInput({
      editor: this.editor,
      label: 'Cell',
      view: () => ({ window: view.window, environment: view.environment }),
      pointAt: (event) => view.pointAt(event),
      context: { calculation, ...(options.locale && { locale: options.locale }) },
      through: (now, selection, edit) => this.#through(now, selection, edit),
      isReadOnly: () => this.isReadOnly,
      canWrite: (selection) => this.#mayWrite(selection),
      check: (now, selection) => {
        const { why, isWarning } = whyNot(now, selection, calculation) ?? {};
        if (why !== undefined && isWarning) shell.kit.say(why);
        return isWarning ? undefined : why;
      },
      refused: (why) => { shell.kit.say(why === 'protected' ? PROTECTED : 'This cannot be done here', 'error'); },
      hit: (hit) => this.#hit(hit),
      menu: (at) => { this.openMenu(at); },
      pinched: (pinching) => { this.#pinch(pinching); },
      changed: () => { this.#changed(); },
    });
    this.editor.on(({ document: now, ops }) => {
      this.found = [];
      this.zoom.hold();                    // it does not get smaller because somebody has written further to the right
      this.#fitted = '';
      calculation.update(now, ops);
      this.calculate();
      options.onChange?.();
    });
    const stop = this.input.listen(view.all), { all } = view;
    signal.addEventListener('abort', stop);
    all.addEventListener('mousedown', () => { this.isInBar = false; this.#rest(undefined); }, { signal, capture: true });
    view.scroller.addEventListener('mousedown', (event) => { if (event.target === view.scroller) { event.preventDefault(); this.focus(); } }, { signal }); // its bars do not take the keyboard
    // A key that goes somewhere shows where that is, also when it is where one was already and the sheet has been scrolled away from there.
    all.addEventListener('keydown', ({ key }) => {
      const { cell, isOwn, caret } = this.input;
      if (!GOES.test(key) || !isOwn || caret || !cell) return;
      this.goal ??= cell;
      view.later();
    }, { signal });
    all.addEventListener('contextmenu', (event) => { event.preventDefault(); this.#take(event); this.openMenu(event); }, { signal });
    all.addEventListener('mousemove', (event) => { this.#point(event); }, { signal, passive: true });
    all.addEventListener('mouseleave', () => { this.#rest(undefined); }, { signal });
    all.addEventListener('click', (event) => { this.#click(event); }, { signal });
    for (const type of ['copy', 'cut'] as const) all.addEventListener(type, () => { this.copied = this.hasCells && !this.input.editing ? { document: this.document, selection: this.#cells } : undefined; }, { signal, capture: true });
    this.zoom.listen(view.scroller, signal);
    this.tabs = new SheetTabs(this, signal);
    this.#others = new Together<WorkbookSelection>(this.editor, { isSelection: (value) => isSheetSelection(value) || isTextSelection(value) || isDrawingSelection(value), seen: (other) => seenIn(this, other), later: () => { view.later(); } });
    view.seen.append(this.#others.element);
    view.over = new Over(this, new CellBar(this, signal), this.tabs, signal);
    view.calculates(calculation);
    this.calculate();
    this.#changed();
  }

  // ---- what there is ----

  get kit(): Kit { return this.shell.kit; }
  get document(): Workbook { return this.editor.document; }
  get selection(): WorkbookSelection { return this.editor.selection!; }
  get index(): number { return this.input.sheet; }
  get sheet(): Sheet { return this.document.sheets[this.index]!; }
  get cells(): SheetSelection { return this.#cells; }
  get hasCells(): boolean { return areCells(this.selection) && this.sheet.type !== 'chartsheet'; }
  get takesText(): boolean { return !isDrawn(this.selection) && this.sheet.type !== 'chartsheet'; }
  get isReadOnly(): boolean { return this.shell.isReadOnly; }
  // Whoever goes on to read only has entered what they were writing in a cell, or if that cannot be entered (`finish`), has not.
  set isReadOnly(isReadOnly: boolean) {
    if (isReadOnly === this.isReadOnly) return;
    if (isReadOnly) {
      this.input.finish();
      this.input.cancel();
      if (this.#tool) void this.tool(undefined);
      if (this.#mode) void this.mode(undefined);
    }
    this.shell.isReadOnly = isReadOnly;
    this.#changed();
    this.view.now();
  }
  // What is seen: while something is dragged as it would be then, which only somebody can do who may change it.
  get shown(): { readonly document: Workbook; readonly selection: WorkbookSelection } { return this.isReadOnly ? this : this.input.shown; }
  get canInsert(): boolean { return !this.isReadOnly && this.sheet.type !== 'chartsheet'; }
  get context(): EditContext & { readonly calculation: Calculation; readonly fonts: NonNullable<EditContext['fonts']> } {
    const { locale } = this.options, { fonts } = this.view.environment;
    return { calculation: this.calculation, fonts, ...(locale && { locale }) };
  }

  #known: Known | undefined;
  get #now(): Known {
    const { document, selection } = this;
    return this.#known?.document === document && this.#known.selection === selection ? this.#known : (this.#known = { document, selection });
  }
  get selected(): Selected { return this.#now.selected ??= selected(this.document, this.#cells); }
  get cellFormat(): CellFormat { return this.#now.format ??= commonFormat(this.document, this.#cells); } // what the cells have in common
  get formatting(): Formatting {
    const { selection, document } = this;
    return this.#now.formatting ??= isText(selection) ? formattingOf(document, selection, SHAPE_TEXT) : asFormatting(this.cellFormat);
  }
  get drawn(): readonly Drawing[] {
    const { selection } = this;
    return this.#now.drawn ??= isDrawn(selection) ? selection.drawings.flatMap(({ path }) => drawingAt(this.document, path) ?? []) : [];
  }
  get chart(): ChartSelection | undefined { return this.input.chart; }

  #palette: { readonly theme: Workbook['theme']; readonly palette: Palette } | undefined;
  get palette(): Palette {
    const { theme } = this.document;
    if (this.#palette?.theme !== theme || !this.#palette) this.#palette = { theme, palette: paletteOf(this.colors, SHADES.sheets) };
    return this.#palette.palette;
  }
  get colors(): ColorContext { return { theme: this.document.theme.colors }; }
  get root(): Workbook { return this.document; }
  fontName(font: string): string {
    const { theme } = this.document;
    return font.startsWith('+') ? theme[font.startsWith('+mj') ? 'major' : 'minor'].latin ?? '' : font;
  }
  readonly fontOptions = (drawn?: DrawnNames): readonly Option[] => {
    const { theme: { major, minor }, styles } = this.document, used = new Set<string>();
    for (const { format: { font } } of Object.values(styles)) if (font?.font?.latin && font.font.latin !== major.latin && font.font.latin !== minor.latin) used.add(font.font.latin);
    return fontOptions({ names: this.options.fontNames ?? FONT_NAMES, used, drawn, fonts: this.view.environment.fonts, ...(major.latin && minor.latin && { theme: { major: major.latin, minor: minor.latin } }) });
  };

  // Of what is found, what is on the sheet that is seen.
  #here: { readonly found: readonly FoundCell[]; readonly index: number; readonly ranges: readonly CellRange[] } | undefined;
  get foundHere(): readonly CellRange[] {
    const { found, index } = this;
    if (this.#here?.found !== found || this.#here.index !== index) this.#here = { found, index, ranges: found.filter(({ sheet }) => sheet === index).map(({ row, column }) => ({ top: row, bottom: row, left: column, right: column })) };
    return this.#here.ranges;
  }

  // What the cells that are selected come to, worked out a moment after they were.
  summary: Summary | undefined;
  #sum(): void {
    clearTimeout(this.#summing);
    this.#summing = setTimeout(() => {
      const before = this.summary, isOne = this.#cells.ranges === this.#cells.active;
      this.summary = this.hasCells && !isOne ? summaryOf(this.document, this.#cells, this.calculation) : undefined;
      if (before || this.summary) this.shell.done();
    }, 60);
  }

  // ---- what is done ----

  // A command for cells. While drawings are selected it is for those that were before. `needs`: what a protected sheet may allow.
  do(command: CellsCommand, needs?: Allowed, join?: string): boolean {
    if (needs !== 'formatCells' && !this.input.finish()) return true; // it says itself what is wrong
    const cells = this.#cells;
    this.#allowed = needs;
    try {
      return this.input.run((document, selection) => command(document, areCells(selection) ? selection : cells), join);
    } finally { this.#allowed = undefined; }
  }
  // Whether it would do anything.
  can(command: CellsCommand): boolean { return this.hasCells && !this.isReadOnly && (command(this.document, this.#cells)?.ops.length ?? 0) > 0; }
  setFormat(change: FormatChange): boolean { return this.do((document, selection) => formatCells(document, selection, change), 'formatCells'); }
  draw(command: DrawingCommand): boolean {
    return this.input.run((document, selection): Edit<WorkbookSelection> | undefined => (isDrawn(selection)
      ? editDrawings(document, sheetOf(selection), selection, this.view.environment.fonts, (page, own) => command(page, own)) : undefined));
  }
  select(selection: WorkbookSelection): void {
    this.input.select(selection);
    this.focus();
  }
  // To cells, on whatever sheet they are.
  goTo(index: number, ranges: Parameters<typeof select>[1], active?: Place): void {
    this.isGoing = true;
    this.select(select(index, ranges, active));
  }

  // A sheet, with what was selected there when somebody left it.
  show(index: number): void {
    const { sheets } = this.document, was = this.index;
    if (index === was || !sheets[index]) return;
    this.input.show(index);
    const kept = this.#left.get(sheets[index].id);
    if (kept && !this.input.editing && this.index === index) this.input.select({ ...kept, path: select(index, 'A1').path });
    this.focus();
  }

  // The text in a shape has letters and paragraphs as anywhere, and the shape grows with it.
  #inShape(command: (document: Workbook, selection: TextSelection) => TextEdit): void {
    this.input.run((document, selection): Edit<WorkbookSelection> | undefined => (isText(selection)
      ? chain<Workbook, TextSelection>(document, selection, command, (now, at) => grown(now, at, this.view.environment)) : undefined));
  }
  isOn(what: Toggled): boolean { return isOn(this.formatting, what); }
  toggle(what: Toggled): void {
    if (isText(this.selection)) this.#inShape((document, at) => toggleLetters(document, at, SHAPE_TEXT, TOGGLES[what]));
    else if (what === 'superscript' || what === 'subscript') this.setFormat({ font: { script: this.isOn(what) ? null : what === 'superscript' ? 'super' : 'sub' } });
    else if (what === 'bold' || what === 'italic' || what === 'underline' || what === 'strike') this.do((document, selection) => toggleText(document, selection, what), 'formatCells');
  }
  format(change: Patch<CharacterProps>): void {
    if (isText(this.selection)) this.#inShape((document, at) => formatText(document, at, SHAPE_TEXT, change));
    else this.setFormat(fontChange(change, this.document));
  }
  formatParagraphs(change: Patch<ParagraphProps>): void {
    if (isText(this.selection)) this.#inShape((document, at) => formatParagraphs(document, at, SHAPE_TEXT, change));
    else this.setFormat({ align: { horizontal: alignmentOf(change) } });
  }
  resize(direction: -1 | 1): void {
    if (!isText(this.selection)) { this.do((document, selection) => resizeText(document, selection, direction), 'formatCells'); return; }
    const { size = 11 } = this.formatting.character.props, next = direction > 0 ? SIZES.find((one) => one > size) : SIZES.findLast((one) => one < size);
    if (next) this.format({ size: next });
  }
  onChart(command: ChartCommand<unknown>): void { this.input.run(this.input.onChart(command as ChartCommand<Workbook>)); }

  // At the cell that is active, and selected.
  async putPicture(media: Media): Promise<void> {
    const [{ insertPicture }, { drawingsIn }] = await Promise.all([import('../../core/drawing/edit/insert.ts'), import('./places.ts')]);
    this.input.run((document) => drawingsIn(this, document, (page, list, room) => insertPicture(page, list, media, room, { at: [room.x + room.width / 2, room.y + room.height / 2] })));
    this.focus();
  }
  // Of the cells that are selected, or of all around the one that is.
  putChart(kind: ChartKind): void {
    const cells = this.#cells;
    if (!this.input.run((document): Edit<WorkbookSelection> => insertChart(document, cells, kind, this.context))) this.kit.say('Select the cells with the numbers first');
    this.focus();
  }

  focus(): void { this.input.focus(); }
  // Opens the window in which one looks for something, with something to look for in it if that is known.
  async find(asked: Asked = {}): Promise<void> { (await import('./find.ts')).openFind(this, asked); }

  async tool(tool: Tool | undefined): Promise<void> {
    this.#tool = tool;
    (await this.input.drawings()).draw(tool);
    setStyle(this.view.all, { cursor: tool ? 'crosshair' : undefined });
    this.focus();
    this.shell.done();
  }
  async mode(mode: Mode | undefined): Promise<void> {
    this.#mode = mode;
    (await this.input.drawings()).edit(mode);
    this.view.later();
    this.shell.done();
  }
  get hasMode(): boolean { return this.#mode !== undefined; }

  // ---- what may be done ----

  #through(document: Workbook, selection: WorkbookSelection, edit: Edit<WorkbookSelection>): Edit<WorkbookSelection> {
    if (this.isReadOnly) return { ops: [], selection };
    if (!isRefused(document, selection, edit.ops, this.#allowed)) return edit;
    this.kit.say(PROTECTED, 'error');
    return { ops: [], selection };
  }
  #mayWrite(selection: SheetSelection): boolean {
    if (this.isReadOnly) return false;
    if (!this.document.sheets[sheetOf(selection)]?.protection || isEditable(this.document, selection)) return true;
    this.kit.say(PROTECTED, 'error');
    return false;
  }

  // ---- the sheet ----

  // First what is in sight, and then the rest, while one goes on working.
  calculate(): void {
    const show = (): void => { this.view.refresh(); this.#sum(); };
    if (this.calculation.done) { this.view.refresh(); return; }
    void this.calculation.finish(undefined, show).then(show);
  }

  #changed(): void {
    const { document, selection } = this.shown, { editing } = this.input;
    if (areCells(selection)) {
      if (selection !== this.#cells) this.#sum();
      this.#cells = selection;
      const { id } = document.sheets[sheetOf(selection)] ?? {};
      if (id) this.#left.set(id, selection);
    }
    if (!editing) this.isInBar = false;
    this.#rest(undefined);
    const { cell, isOwn } = this.input;
    if (isOwn && !this.input.caret && cell && (cell.row !== this.#at?.row || cell.column !== this.#at.column || editing)) this.goal = cell;
    this.#at = cell;
    this.view.update(document, this.input.sheet);
    this.shell.done();
  }

  #point(event: MouseEvent): void {
    if (event.buttons) { this.#rest(undefined); return; }
    if (!this.#tool) {
      const cursor = this.input.cursor(event) ?? 'cell';
      setStyle(this.view.all, { cursor: this.isReadOnly && MOVES.test(cursor) ? 'default' : cursor });
    }
    this.#rest(event);
  }
  // Where the pointer rests there may be something to say of it: a comment, where a link leads.
  #resting: ReturnType<typeof setTimeout> | undefined;
  #rest(event: MouseEvent | undefined): void {
    clearTimeout(this.#resting);
    this.hover?.(undefined);
    if (event) this.#resting = setTimeout(() => { this.hover?.(event); }, 250);
  }
  hover: ((event: MouseEvent | undefined) => void) | undefined; // comes with hover.ts

  hitAt(event: MouseEvent): SheetHit | undefined {
    const { view, index, document } = this, { ranges, active } = this.selected;
    return sheetHit(document, index, view.window, ...view.pointAt(event), view.environment, sheetOf(this.#cells) === index && this.hasCells ? { selection: ranges, active } : {});
  }

  // The other button takes what is under it, if that is not selected already.
  #take(event: MouseEvent): void {
    const { index, document } = this, hit = this.hitAt(event);
    if (hit?.type === 'drawing') {
      const at = document.sheets[index]!.drawings?.indexOf(hit.item) ?? -1, path = ['sheets', index, 'drawings', at, 'drawing'];
      if (at >= 0 && !(isDrawn(this.selection) && this.selection.drawings.some((one) => one.path.join() === path.join()))) this.select({ drawings: [{ path }] });
      return;
    }
    const next = hit && pointTo(document, index, hit);
    if (!next) return;
    const [cells] = selected(document, next).ranges, { ranges } = this.selected, isIn = this.hasCells && sheetOf(this.#cells) === index && cells
      && ranges.some(({ top, left, bottom, right }) => cells.top >= top && cells.left >= left && cells.bottom <= bottom && cells.right <= right);
    if (!isIn) this.select(next);
    else this.focus();
  }

  #click(event: MouseEvent): void {
    if (event.shiftKey || (isMac() ? event.metaKey : event.ctrlKey) || this.input.editing || !this.hasCells) return;
    const hit = this.hitAt(event);
    if (hit?.type === 'cell' && hit.link && this.#cells.ranges === this.#cells.active) void import('./links.ts').then(({ follow }) => { follow(this, hit.link!.link); });
  }

  // What the sheet cannot do by itself.
  #hit(hit: SheetHit): boolean {
    if (this.isReadOnly) return false;
    if (hit.type === 'filter') void import('./filter.ts').then(({ openFilter }) => { openFilter(this, hit); });
    else if (hit.type === 'list') void import('./choices.ts').then(({ openChoices }) => { openChoices(this, hit); });
    else return false;
    return true;
  }

  #pinched = 1;
  // How large the sheet can be for all of it to be seen is asked again when it is another, and the window or the sheet has another size: the rows
  // that come into sight then may be higher than was thought. While somebody scrolls it stays as it is.
  fit(): void {
    const { view, zoom } = this, { width, height } = view.size, fitted = `${view.index} ${width} ${height} ${zoom.now}`;
    if (fitted === this.#fitted) return;
    if (!this.#fitted.startsWith(`${view.index} `)) zoom.hold();
    this.#fitted = fitted;
    queueMicrotask(() => { if (!this.#ending.signal.aborted) zoom.fits = view.fits; }); // after the picture, for it may take another one
  }
  #fitted = '';

  #pinch({ phase, from, to }: Pinching): void {
    const far = ([a, b]: readonly [MouseEvent, MouseEvent]): number => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (phase === 'down') this.#pinched = this.zoom.now;
    else this.zoom.set(this.#pinched * far(to) / Math.max(1, far(from)), to[0]);
  }

  openMenu(event: MouseEvent): void {
    this.shell.openMenu(event, menuAt(this, this.hitAt(event)));
  }

  // ---- the others ----

  // Who else has it open, and where they are (kit/together.ts).
  readonly #others: Together<WorkbookSelection>;
  seeOthers(who: Person, send: (sign: SelectionSign) => void): Others { return this.#others.see(who, send); }
  // What is seen, for others who are to see the same (kit/place.ts).
  readonly #place = new PlaceTeller();
  get place(): SheetPlace { return placeIn(this); }
  set onPlace(told: (() => void) | undefined) { this.#place.told = told; this.view.later(); }
  goToPlace(place: unknown): void { goToPlace(this, place); }
  painted(): void {
    this.tracing?.painted();
    this.#others.painted();
    this.#place.tell(this.#place.told && this.place);
  }

  // What is still being typed in a cell goes into it. False if it cannot be entered, which is said there.
  finish(): boolean { return this.isReadOnly || this.input.finish(); }
  // As it is to be saved: with the results of its formulas, which whoever reads the file without calculating needs.
  async toSave(): Promise<Workbook> {
    this.finish();
    const { withResults } = await import('../../sheets/formula/results.ts');
    while (!this.calculation.done) await this.calculation.finish(); // it may be changed meanwhile
    return withResults(this.calculation.workbook, this.calculation);
  }

  stop(): void {
    this.#ending.abort();
    clearTimeout(this.#summing);
    clearTimeout(this.#resting);
    this.view.stop();
    this.shell.stop();
  }
}

const PROTECTED = 'This sheet is protected';

// Where somebody was when the file was saved.
function firstSelection({ sheets }: Workbook, index: number): SheetSelection {
  const { active, selection } = sheets[index]?.view ?? {};
  try { return active ? { ...select(index, active), ...(selection && { ranges: selection }) } : select(index, 'A1'); } catch { return select(index, 'A1'); }
}
