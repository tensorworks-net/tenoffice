// Writing in the pages that `view.ts` shows, and what the controls of the toolbars work on.
import type { DrawnNames } from '../../core/fonts/pack.ts';
import type { ColorContext } from '../../core/color.ts';
import type { Edit } from '../../core/document/op.ts';
import type { Media } from '../../core/document/document.ts';
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { ListAction } from '../../core/drawing/edit/lists.ts';
import { drawingAt } from '../../core/drawing/edit/places.ts';
import type { Mode } from '../../core/drawing/edit/pointer/grips.ts';
import type { Tool } from '../../core/drawing/edit/pointer/drag.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { ChartKind } from '../../core/chart/create.ts';
import type { ChartSelection } from '../../core/chart/edit/context.ts';
import type { Editor } from '../../core/edit/editor.ts';
import type { Person } from '../../core/edit/presence.ts';
import { isDrawingSelection, isTextSelection } from '../../core/edit/shapes/selection.ts';
import { isMac } from '../../core/text/edit/input/keys.ts';
import type { Pinching } from '../../core/text/edit/input/editor-input.ts';
import type { ChartCommand } from '../../core/chart/edit/pointer/selected.ts';
import type { Patch } from '../../core/text/delta.ts';
import { type Formatting, isOn } from '../../core/text/edit/format.ts';
import type { TextLook } from '../../core/text/edit/painter.ts';
import { select, type TextEdit, type TextRange, type TextSelection } from '../../core/text/edit/selection.ts';
import type { CharacterProps, ParagraphProps, Revision } from '../../core/text/properties.ts';
import { selectedCells } from '../../word/edit/cells.ts';
import { editDocument } from '../../word/edit/editor.ts';
import { applyLook, copyLook, formatParagraphs, formatText, formattingOf, resizeText, toggleText } from '../../word/edit/format.ts';
import { hasRevisions } from '../../word/edit/revisions.ts';
import { revisionBy, tracked } from '../../word/edit/track.ts';
import { isDrawn, onText, placeOf, selectedRects, textAt, WordInput, type ShownPages, type WordSelection } from '../../word/input/index.ts';
import type { UpdateOptions } from '../../word/fields/update.ts';
import type { WordDocument } from '../../word/model.ts';
import { themeFont } from '../../word/resolve/character.ts';
import type { PlacedRects } from '../../word/layout/positions.ts';
import { type Palette, paletteOf, SHADES } from '../kit/colors.ts';
import type { Entries, Option } from '../kit/control.ts';
import { h, setAttribute, setStyle } from '../kit/dom.ts';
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
import { menuAt } from './menu.ts';
import type { Merging } from './merge.ts';
import { goToPlace, placeIn, seenIn, type WordPlace } from './together.ts';
import type { Over, WordView } from './view.ts';

const LINE = 48;                           // pixels that an arrow moves what is only read

export type WordOptions = OfficeOptions<WordUi> & {
  readonly page?: number;                  // that is seen first, from 1 on
};
export type WordCommand = (document: WordDocument, selection: TextSelection) => TextEdit | undefined;

// Asked by many controls for the same document and selection, and worked out once.
interface Known { readonly document: WordDocument; readonly selection: WordSelection; formatting?: Formatting; cells?: ReturnType<typeof selectedCells> | null; drawn?: readonly Drawing[] }

export const editorFor = (document: WordDocument, options: WordOptions) => editorWith(editDocument<WordSelection>, document, options);

export class WordUi implements TextUi, DrawingUi, Zoomed, Over {
  readonly shell: Shell<WordUi>;
  readonly view: WordView;
  readonly editor: Editor<WordDocument, WordSelection>;
  readonly input: WordInput;
  readonly zoom: Zoom;
  readonly options: WordOptions;
  author: string;
  cameFrom: TextSelection | undefined;     // where in the text somebody was who has gone to a header
  found: readonly TextRange[] = [];        // what somebody is looking for, shown in all pages
  merging: Merging | undefined;            // letters are written to the people in a list
  readonly #caret = h('div', { class: 'to-caret' });
  readonly #ending = new AbortController();
  #turn = false;
  #look: { readonly look: TextLook; readonly stays: boolean } | undefined;
  #tool: Tool | undefined;
  #mode: Mode | undefined;

  constructor(document: WordDocument, options: WordOptions, make: (ui: WordUi, zoom: Zoom) => { readonly shell: Shell<WordUi>; readonly view: WordView }, editor = editorFor(document, options)) {
    this.options = options;
    this.author = options.author ?? 'Author';
    this.zoom = new Zoom(options.zoom, (zoom, at) => {
      const { page } = this;
      this.view.zoom(zoom, at);
      if (this.zoom.wish === 'page') this.page = page; // it, and not the ends of two
      this.shell.done();
    }, options.onZoom);
    ({ shell: this.shell, view: this.view } = make(this, this.zoom));
    const { view, shell } = this, { signal } = this.#ending;
    this.editor = editor;
    this.editor.selection = select(['body'], 0);
    this.input = new WordInput({
      editor: this.editor,
      label: 'Document',
      layout: () => view.pages.shown.layout,
      pointAt: (event) => view.pointAt(event),
      zoom: () => view.scale,
      recording: () => this.#recording,
      through: (now, selection, edit) => this.#through(now, selection, edit),
      isReadOnly: () => this.isReadOnly,
      refused: () => { shell.kit.say('This part of the document is protected', 'error'); },
      menu: (at) => { this.openMenu(at); },
      pinched: (pinching) => { this.#pinch(pinching); },
      changed: () => { this.#changed(); },
    });
    this.editor.on(() => { this.found = []; options.onChange?.(); });
    const stop = this.input.listen(view.all);
    signal.addEventListener('abort', stop);
    view.all.addEventListener('contextmenu', (event) => { event.preventDefault(); this.openMenu(event); }, { signal });
    view.all.addEventListener('mousemove', (event) => { this.#point(event); }, { signal, passive: true });
    view.all.addEventListener('pointerup', () => { if (this.#look) this.#paint(); }, { signal });
    view.all.addEventListener('click', (event) => { if (isMac() ? event.metaKey : event.ctrlKey) follow(this); }, { signal });
    view.scroller.addEventListener('mousedown', (event) => { if (event.target === view.scroller) { event.preventDefault(); this.focus(); } }, { signal });
    view.scroller.addEventListener('keydown', (event) => { if (this.isReadOnly && this.#read(event)) { event.preventDefault(); event.stopPropagation(); } }, { capture: true, signal });
    this.zoom.listen(view.scroller, signal);
    view.all.append(this.#caret);
    this.#others = new Together<WordSelection>(this.editor, { isSelection: (value) => isTextSelection(value) || isDrawingSelection(value), seen: (other) => (this.letter ? undefined : seenIn(this, other)), later: () => { view.later(); } });
    view.all.append(this.#others.element);
    view.over = this;
    view.later();
  }

  // ---- what there is ----

  get kit(): Kit { return this.shell.kit; }
  get document(): WordDocument { return this.editor.document; }
  get selection(): WordSelection { return this.editor.selection!; }
  get at(): TextSelection { return textAt(this.selection); }
  get takesText(): boolean { return !isDrawn(this.selection); }
  // Also while a letter is seen that was made of the document: what is written would have no place in it.
  get isReadOnly(): boolean { return this.shell.isReadOnly || this.letter !== undefined; }
  set isReadOnly(isReadOnly: boolean) {
    if (isReadOnly === this.shell.isReadOnly) return;
    if (isReadOnly) {
      this.merging?.end();
      if (this.#look) this.pickLook();
      if (this.#tool) void this.tool(undefined);
      if (this.#mode) void this.mode(undefined);
    }
    this.shell.isReadOnly = isReadOnly;
    this.#changed();
    this.view.now();
  }
  // What is seen: while something is dragged as it would be then, which only somebody can do who may change it.
  get shown(): { readonly document: WordDocument; readonly selection: WordSelection } {
    const { letter } = this;
    return letter ? { document: letter, selection: this.selection } : this.isReadOnly ? this : this.input.shown;
  }
  // The one to somebody of the list, in place of the document, while that is looked at.
  get letter(): WordDocument | undefined { return this.merging?.letter; }
  get canInsert(): boolean { return this.takesText; }

  #known: Known | undefined;
  get #now(): Known {
    const { document, selection } = this;
    return this.#known?.document === document && this.#known.selection === selection ? this.#known : (this.#known = { document, selection });
  }
  get formatting(): Formatting { return this.#now.formatting ??= formattingOf(this.document, this.at); }
  get cells(): ReturnType<typeof selectedCells> {
    const now = this.#now;
    if (now.cells === undefined) now.cells = selectedCells(this.document, this.at) ?? null;
    return now.cells ?? undefined;
  }
  get drawn(): readonly Drawing[] {
    const { selection } = this;
    return this.#now.drawn ??= isDrawn(selection) ? selection.drawings.flatMap(({ path }) => drawingAt(this.document, path) ?? []) : [];
  }
  get chart(): ChartSelection | undefined { return this.input.chart; }

  // The page that is at the top of the window, or a little below it, from 1 on.
  get page(): number {
    const { layout, seen, scrolled } = this.view.pages.shown, middle = scrolled + this.view.scroller.clientHeight / 3;
    const at = seen.findLast(({ index }) => this.view.pages.shown.place({ page: index, x: 0, y: 0 })[1] <= middle) ?? seen[0];
    return layout.before + (at?.index ?? 0) + 1;
  }
  set page(page: number) { this.view.goToPage(page); }

  // Until the last page is laid out, the scroll bar has only an estimate.
  // Keep the last measured total while typing, and leave it open on arrival.
  #total?: number;
  get pageLabel(): string {
    const page = this.page;
    return `Page ${page} of ${this.#total === undefined ? '…' : Math.max(page, this.#total)}`;
  }

  #palette: { readonly theme: WordDocument['theme']; readonly palette: Palette } | undefined;
  get palette(): Palette {
    const { theme } = this.document;
    if (this.#palette?.theme !== theme || !this.#palette) this.#palette = { theme, palette: paletteOf(this.colors, SHADES.word) };
    return this.#palette.palette;
  }
  get colors(): ColorContext {
    const { theme, settings: { colorMap } } = this.document;
    return { ...(theme && { theme: theme.colors }), ...(colorMap && { map: colorMap }) };
  }
  get root(): WordDocument { return this.document; }
  fontName(font: string): string { return font.startsWith('+') ? themeFont(font, this.document) ?? '' : font; }
  readonly fontOptions = (drawn?: DrawnNames): readonly Option[] => {
    const { theme, styles } = this.document, used = new Set<string>();
    for (const { character } of Object.values(styles)) if (character?.font?.latin && !character.font.role) used.add(character.font.latin);
    return fontOptions({ names: this.options.fontNames ?? FONT_NAMES, used, drawn, fonts: this.view.pages.shown.layout.context.fonts, ...(theme && { theme: { major: theme.major.latin, minor: theme.minor.latin } }) });
  };

  // ---- what is done ----

  // A command for text. Buttons for letters also work on what is selected in the text of a shape.
  text(command: WordCommand, join?: string): boolean { return this.input.run(onText(command as Parameters<typeof onText>[0], true), join); }
  // Whether it would do anything.
  can(command: WordCommand): boolean { return this.takesText && (command(this.document, this.at)?.ops.length ?? 0) > 0; }
  draw(command: DrawingCommand): boolean { return this.input.run((document, selection) => (isDrawn(selection) ? command(document, selection) as Edit<DrawingSelection> : undefined)); }
  async editList(action: ListAction): Promise<boolean> {
    const { editDrawingList } = await import('../../word/edit/drawings.ts');
    return this.input.run((document, selection) => isDrawn(selection) ? editDrawingList(document, selection, action) : undefined);
  }
  select(selection: WordSelection): void {
    if (this.letter) this.merging!.isShown = false;
    this.input.select(selection);
    this.focus();
  }

  isOn(what: Toggled): boolean { return isOn(this.formatting, what); }
  toggle(what: Toggled): void { this.text((document, at) => toggleText(document, at, what)); }
  format(change: Patch<CharacterProps>): void { this.text((document, at) => formatText(document, at, change)); }
  formatParagraphs(change: Patch<ParagraphProps>): void { this.text((document, at) => formatParagraphs(document, at, change)); }
  resize(direction: -1 | 1): void { this.text((document, at) => resizeText(document, at, direction)); }
  onChart(command: ChartCommand<unknown>): void { this.input.run(this.input.onChart(command as ChartCommand<WordDocument>)); }

  async putPicture(media: Media): Promise<void> {
    const { insertPicture } = await import('../../word/edit/drawings.ts');
    this.text((document, at) => insertPicture(document, at, media));
  }

  // In the line where the caret is, as a picture, and selected, for it is not yet what somebody wants.
  async putChart(kind: ChartKind): Promise<void> {
    const [{ insertDrawing, selectedDrawing }, { newChart }, { chart }] = await Promise.all([import('../../word/edit/drawings.ts'), import('../../core/chart/edit/data.ts'), import('../../core/drawing/edit/insert.ts')]);
    if (!this.text((document, at) => insertDrawing(document, at, chart(newChart(kind), { x: 0, y: 0, width: 432, height: 252 })))) return;
    const { focus: { path, offset } } = this.at, drawn = selectedDrawing(this.document, select(path, offset - 1, offset));
    if (drawn) this.select(drawn);
  }

  focus(): void { this.input.focus(); }
  // Opens the window in which one looks for something, with something to look for in it if that is known.
  async find(asked: Asked = {}): Promise<void> { (await import('./find.ts')).openFind(this, asked); }

  // What fields say of the document: on which page something is, who writes it.
  async facts(): Promise<UpdateOptions> {
    const { paginate } = await import('../../word/layout/pagination.ts');
    return { now: new Date(), user: { name: this.author }, paginate: paginate(this.view.options.fonts) };
  }

  // The look of one piece of text for others: for the next that is selected, or, once it is locked, for all until Escape.
  get painting(): boolean { return this.#look !== undefined; }
  pickLook(stays = false): void {
    const look = this.#look ? undefined : copyLook(this.document, this.at);
    this.#look = look && { look, stays };
    setStyle(this.view.all, { cursor: look ? 'copy' : 'text' });
    this.shell.done();
  }
  #paint(): void {
    const { look, stays } = this.#look!;
    requestAnimationFrame(() => {
      this.text((document, at) => applyLook(document, at, look));
      if (!stays) this.pickLook();
    });
  }

  async tool(tool: Tool | undefined): Promise<void> {
    this.#tool = tool;
    (await this.input.drawings()).draw(tool);
    setStyle(this.view.all, { cursor: tool ? 'crosshair' : 'text' });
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

  // ---- tracked changes ----

  get tracks(): boolean { return this.document.settings.trackChanges ?? false; }
  get #recording(): Revision | undefined { return this.tracks ? revisionBy(this.author) : undefined; }
  // Somebody goes through what a comparison has found, until nothing of it is left.
  #reviewed: WordDocument | true | undefined;
  review(): void { this.#reviewed = true; }
  get isReviewing(): boolean {
    if (this.#reviewed && this.#reviewed !== this.document) this.#reviewed = hasRevisions(this.document) ? this.document : undefined;
    return this.#reviewed !== undefined;
  }
  #through(document: WordDocument, selection: TextSelection, edit: TextEdit): TextEdit {
    if (this.isReadOnly) return { ops: [], selection };
    const who = this.#recording;
    return who ? tracked(document, selection, edit, who) : edit;
  }

  // ---- the pages ----

  // After something else is to be seen than before, though the document is the same.
  refresh(): void {
    setStyle(this.view.all, { 'pointer-events': this.letter ? 'none' : undefined });
    this.#changed();
  }
  #changed(): void {
    const { document, selection } = this.shown;
    this.view.update(document, this.input.isOwn && !this.letter ? textAt(selection).focus : undefined);
    this.shell.done();
  }

  marks(page: number): ReturnType<Over['marks']> { return this.letter || (this.isReadOnly && isDrawn(this.selection)) ? [] : this.input.marks(page); }

  #rects: { readonly shown: ShownPages; readonly selection: WordSelection; readonly found: unknown; readonly rects: readonly (PlacedRects & { found?: true })[] } | undefined;
  rects(shown: ShownPages): readonly (PlacedRects & { found?: true })[] {
    if (this.letter) return [];
    const { selection } = this.shown, { found } = this;
    if (this.#rects?.shown === shown && this.#rects.selection === selection && this.#rects.found === found) return this.#rects.rects;
    const { layout, seen } = shown, others = found.flatMap(({ path, from, to }) => selectedRects(layout, select(path, from, to), seen).map((rects) => ({ ...rects, found: true as const })));
    this.#rects = { shown, selection, found, rects: [...others, ...selectedRects(layout, selection, seen)] };
    return this.#rects.rects;
  }

  // Who only reads has no caret to be moved: the keys for that move what is seen.
  #read({ key, shiftKey, ctrlKey, metaKey, altKey }: KeyboardEvent): boolean {
    const { view, view: { scroller } } = this, most = scroller.scrollHeight, much = Math.max(LINE, scroller.clientHeight - LINE);
    if (altKey || ctrlKey || metaKey || (shiftKey && key !== ' ')) return false;
    if (key === 'ArrowLeft' || key === 'ArrowRight') { view.turnPage(key === 'ArrowLeft' ? -1 : 1); return true; }
    const by = { ArrowUp: -LINE, ArrowDown: LINE, PageUp: -much, PageDown: much, ' ': shiftKey ? -much : much, Home: -most, End: most }[key];
    if (by === undefined) return false;
    scroller.scrollTop += by;
    return true;
  }

  #said = '';
  painted(shown: ShownPages): void {
    this.#others.painted();
    this.#place.tell(this.#place.told && this.place);
    if (shown.layout.complete && !shown.layout.before) this.#total = shown.layout.count;
    const said = this.pageLabel;
    if (said !== this.#said) {
      this.#said = said;
      this.shell.done();
    }
    const { selection } = this.shown, { scale } = this.view, place = this.letter ? undefined : placeOf(shown.layout, selection, shown.layout.pages);
    this.zoom.fits = this.view.fits;
    this.#caret.hidden = !place || isDrawn(selection) || this.isReadOnly;
    if (!place) return;
    // Who only reads has no caret, so what gets the keys stays in sight: Safari goes to it now and then as it gets the focus.
    const [x, at] = shown.place(place), y = this.isReadOnly && !this.input.isOwn ? shown.scrolled : at, key = `${x} ${y} ${place.height}`;
    if (key === this.#placed) return;
    this.#placed = key;
    setStyle(this.#caret, { left: `${x}px`, top: `${y}px`, height: `${place.height * scale}px`, rotate: place.angle ? `${place.angle}deg` : undefined });
    setAttribute(this.#caret, 'data-turn', (this.#turn = !this.#turn)); // so that it is seen while one types
    this.input.place(x, y, place.height * scale, { bottom: 24, top: 24 });
  }
  #placed = '';

  #point(event: MouseEvent): void {
    if (this.#look || this.#tool) return;
    const place = event.buttons ? undefined : this.view.pointAt(event), cursor = place && this.input.cursor(place);
    if (event.buttons) return;
    const isLink = (isMac() ? event.metaKey : event.ctrlKey);
    setStyle(this.view.all, { cursor: (this.isReadOnly && cursor ? 'default' : cursor) ?? (isLink ? 'pointer' : 'text') });
  }

  #pinch({ phase, from, to }: Pinching): void {
    const far = ([a, b]: readonly [MouseEvent, MouseEvent]): number => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (phase === 'down') this.#pinched = this.zoom.now;
    else this.zoom.set(this.#pinched * far(to) / Math.max(1, far(from)), to[0]);
  }
  #pinched = 1;

  openMenu(event: MouseEvent): void {
    if (!this.letter) this.shell.openMenu(event, menuAt(this));
  }

  // ---- the others ----

  // Who else has it open, and where they are (kit/together.ts).
  readonly #others: Together<WordSelection>;
  seeOthers(who: Person, send: (sign: SelectionSign) => void): Others { return this.#others.see(who, send); }
  // What is seen, for others who are to see the same (kit/place.ts).
  readonly #place = new PlaceTeller();
  get place(): WordPlace | undefined { return this.letter ? undefined : placeIn(this); }
  set onPlace(told: (() => void) | undefined) { this.#place.told = told; this.view.later(); }
  goToPlace(place: unknown): void { if (!this.letter) goToPlace(this, place); }

  // As it is to be saved. Nothing has to be entered or worked out before that, as in a workbook.
  finish(): boolean { return true; }
  toSave(): Promise<WordDocument> { return Promise.resolve(this.document); }

  stop(): void {
    this.#ending.abort();
    this.view.stop();
    this.shell.stop();
  }
}
