// Writing in the shapes on a sheet, and in the titles and labels of charts: what keys, typing and the pointer do while the caret is in
// one. Loaded with the drawings.
import type { ChartText } from '../../core/chart/paint/texts.ts';
import { chain, get, samePath, type Edit, type Path, type TextPosition } from '../../core/document/op.ts';
import type { DrawingSelection } from '../../core/drawing/edit/places.ts';
import { textNodes } from '../../core/drawing/edit/text-html.ts';
import { frameInParent, frameMatrix } from '../../core/drawing/geometry/transform.ts';
import type { Drawing, Frame } from '../../core/drawing/model.ts';
import { textLayout, type TextLayout } from '../../core/drawing/paint/text.ts';
import { besideLineIn, caretIn, lineEdgesIn, lineStartsIn, offsetIn, selectedIn, type TextCaret } from '../../core/drawing/paint/text-places.ts';
import { newGuid } from '../../core/drawing/edit/ids.ts';
import { writeHtml } from '../../core/html/write.ts';
import { Equations, insertEquation } from '../../core/math/edit/insert.ts';
import type { MathChange } from '../../core/math/edit/rows.ts';
import type { PlacedText } from '../../core/math/in-text.ts';
import { multiply, rectPath, solid, transformPoint, translation, type Scene } from '../../core/paint/scene.ts';
import { sliceText } from '../../core/text/delta.ts';
import {
  caret, clearFormatting, deleteBackward, deleteForward, deleteSelection, equationOf, formatParagraphs, formatText, insertFragment, isCaret, move, paragraphEnd, rangeOf, selectAll, selectGap, selectOf, splitParagraph, textOf,
  toggleText, typeText, type TextContext, type TextEdit, type TextSelection,
} from '../../core/text/edit/index.ts';
import { fieldOf, selectTo, typeOver, type Clipboard, type Field, type Input, type Press, type Toggled, type Typing } from '../../core/text/edit/input/index.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { LINE_BREAK, plainText, textLength, type RichText } from '../../core/text/text.ts';
import { grown, openText, SHAPE_TEXT } from '../edit/shape-text.ts';
import { frameOfDrawing } from '../layout/anchors.ts';
import { withCells } from '../layout/chart-data.ts';
import { cellsFor, chartEnvironmentFor, drawingEnvironment } from '../layout/drawings.ts';
import type { SheetEnvironment } from '../layout/environment.ts';
import { geometryOf } from '../layout/geometry.ts';
import type { Workbook } from '../model.ts';
import type { SheetView } from './moving.ts';

type Point = readonly [x: number, y: number];
type Placed = TextPosition & { readonly side?: -1 | 1 };
type TextCommand = (document: Workbook, selection: TextSelection) => TextEdit;
type ShapeEdit = Edit<TextSelection | DrawingSelection>;

const TOGGLED: Readonly<Record<Toggled, CharacterProps>> = {
  bold: { bold: true }, italic: { italic: true }, underline: { underline: 'single' }, strike: { strike: 'single' }, superscript: { script: 'super' }, subscript: { script: 'sub' },
};
const SELECTED = 0.25;                     // how much of the color is over selected letters

// Where the drawing is that a text is in, a shape or a chart.
const ownerOf = (path: Path): Path => path.slice(0, path.includes('chart') ? path.lastIndexOf('chart') : -1);
export const shapeOf = ({ focus: { path } }: TextSelection): DrawingSelection => ({ drawings: [{ path: ownerOf(path) }] });

// A drawing, and its frame as it is seen from the sheet.
export function placed(document: Workbook, path: Path, { fonts }: Pick<SheetEnvironment, 'fonts'>): { readonly drawing: Drawing; readonly frame: Frame } | undefined {
  const sheet = document.sheets[path[1] as number], item = sheet?.drawings?.[path[3] as number];
  if (!sheet || !item) return undefined;
  let { drawing } = item, frame = frameOfDrawing(item, geometryOf(document, sheet, fonts));
  for (let rest = path.slice(5); drawing.type === 'group' && rest.length; rest = rest.slice(2)) {
    const child = drawing.children[rest[1] as number];
    if (!child?.frame) return undefined;
    frame = frameInParent(child.frame, { frame, inner: drawing.inner });
    drawing = child;
  }
  return { drawing, frame };
}

interface Laid extends Pick<TextLayout, 'block' | 'matrix'> {
  readonly font?: CharacterProps;          // in a chart: of letters that say nothing themselves
}

export class ShapeText {
  readonly #view: () => SheetView;
  readonly equations = new Equations();
  #column: { readonly x: number; readonly selection: TextSelection } | undefined; // that the caret keeps to from line to line
  #copied: { readonly mark: string; readonly text: RichText } | undefined;
  #inChart: { readonly of: readonly unknown[]; readonly found: ReturnType<ChartText> } | undefined; // the last text there that was laid out

  constructor(view: () => SheetView) { this.#view = view; }

  // ---- what is there ----

  // The text as it is laid out, to be seen from the sheet.
  #layoutOf(document: Workbook, path: Path): Laid | undefined {
    const { environment } = this.#view(), own = ownerOf(path), { drawing, frame } = placed(document, own, environment) ?? {};
    if (!drawing || !frame) return undefined;
    if (drawing.type === 'shape') return textLayout(drawing, drawingEnvironment(document, environment), frame);
    if (drawing.type !== 'chart') return undefined;
    const chart = withCells(drawing.chart, cellsFor(document, path[1] as number, undefined, environment)), { width, height } = frame;
    const by = chartEnvironmentFor(document, environment), of = [chart, path.join(), width, height, by];
    if (!this.#inChart || of.some((one, i) => one !== this.#inChart!.of[i])) {
      const scene = environment.charts?.(chart, width, height, by);
      this.#inChart = { of, found: scene && environment.chartText?.(chart, path.slice(own.length + 1), scene) };
    }
    const { found } = this.#inChart;
    return found?.block && { block: found.block, font: found.font, matrix: multiply(frameMatrix(frame), found.matrix) };
  }
  get #fonts() { return this.#view().environment.fonts; }

  // The paragraph at a place, in which there may be equations, and what of one is selected.
  readonly #placing = (document: Workbook) => ({ path, offset }: TextPosition): PlacedText | undefined => {
    const layout = this.#layoutOf(document, path), part = layout?.block.parts.findLast(({ start }) => start <= offset);
    return part && { start: part.start, layout: part.layout, matrix: multiply(layout!.matrix, translation(part.x, part.y)) };
  };
  #inEquation(document: Workbook, selection: TextSelection) {
    const at = equationOf(selection), { inEquations } = this.#view().environment, text = at && inEquations && this.#placing(document)(at), found = text && inEquations!.writtenIn(selection, text);
    return found && { ...found, matrix: text.matrix };
  }

  // Undefined: something is selected.
  caret(document: Workbook, selection: TextSelection): TextCaret | undefined {
    const { caret, matrix } = this.#inEquation(document, selection) ?? {};
    if (caret && matrix) return { from: transformPoint(matrix, caret.x, caret.y), to: transformPoint(matrix, caret.x, caret.y + caret.height) };
    const { path, offset, side } = selection.focus as Placed, layout = isCaret(selection) ? this.#layoutOf(document, path) : undefined;
    return layout && caretIn(layout, offset, this.#fonts, side);
  }

  // What is painted over the letters that are selected.
  marks(document: Workbook, selection: TextSelection, [red, green, blue]: readonly number[]): Scene {
    const { path, from, to } = rangeOf(document, selection), layout = from === to ? undefined : this.#layoutOf(document, path);
    if (!layout) return [];
    const { rects, matrix } = this.#inEquation(document, selection) ?? selectedIn(layout, from, to, this.#fonts), fill = solid([red!, green!, blue!, SELECTED]);
    return [{ type: 'group', transform: matrix, items: rects.map((rect) => ({ type: 'path', fill, path: rectPath(rect) })) }];
  }

  field(document: Workbook, selection: TextSelection): Field {
    if (selection.equation || this.#view().environment.inEquations) this.equations.prepare();
    return this.equations.now?.field(document, selection) ?? fieldOf(document, selection, undefined, (path, from, to) => { const layout = this.#layoutOf(document, path); return layout ? lineStartsIn(layout, from, to) : []; });
  }

  // What is in force where somebody writes.
  #context({ focus: { path } }: TextSelection): TextContext<Workbook> {
    if (!path.includes('chart')) return SHAPE_TEXT;
    return { ...SHAPE_TEXT, paragraph: (_, __, { props }) => ({ align: 'center', ...props }), character: (document, path, _, own) => ({ ...this.#layoutOf(document, path)?.font, ...own }) };
  }

  // ---- writing ----

  // A shape that grows with its text does so with each change of it.
  #changed(document: Workbook, selection: TextSelection, command: TextCommand): TextEdit {
    return chain<Workbook, TextSelection>(document, selection, command, (now, selection) => (now === document ? { ops: [], selection } : grown(now, selection, this.#view().environment)));
  }

  // Into the shape that is selected, where the pointer is or behind what is there.
  open(document: Workbook, { drawings: [first, ...more] }: DrawingSelection, at?: Point, clicks = 1): TextEdit | undefined {
    const opened = first && !more.length ? openText(document, first.path) : undefined;
    return opened && chain<Workbook, TextSelection>(document, opened.selection, () => opened, (now, selection) => ({ ops: [], selection: (at && this.placeAt(now, selection.focus.path, at, clicks)) ?? selection }));
  }

  type(document: Workbook, selection: TextSelection, typing: Typing): TextEdit { return this.#changed(document, selection, (document, selection) => this.equations.type(document, selection, typing) ?? typeOver(document, selection, typing, typeText)); }

  write(document: Workbook, selection: TextSelection, text: string): TextEdit { return this.#changed(document, selection, (document, selection) => typeText(document, selection, text.replace(/\r\n?/g, '\n'))); }

  // Undefined for what is not up to this.
  input(document: Workbook, selection: TextSelection, input: Input): TextEdit | undefined {
    const now = this.equations.now, command = now?.within(document, selection) && now.input(document, selection, input) ? (document: Workbook, selection: TextSelection) => now.input(document, selection, input)! : this.#commandFor(document, selection, input);
    return command && this.#changed(document, selection, command);
  }
  #commandFor(document: Workbook, selection: TextSelection, input: Input): TextCommand | undefined {
    switch (input.does) {
      case 'enter': return splitParagraph;
      case 'lineBreak': return (document, selection) => typeText(document, selection, LINE_BREAK);
      case 'cut': return empty;
      case 'delete': {
        if (input.unit === 'selection' || !isCaret(selection)) return empty;
        const { unit, direction } = input;
        if (unit !== 'line') return (document, selection) => (direction > 0 ? deleteForward : deleteBackward)(document, selection, unit);
        const { path, offset } = selection.focus, edge = this.#edges(document, selection.focus)?.[direction > 0 ? 'end' : 'start'].offset;
        if (edge === undefined || edge === offset) return direction > 0 ? deleteForward : deleteBackward; // as on a Mac, on to the next line
        return (document) => deleteSelection(document, selectOf({ path, from: Math.min(offset, edge), to: Math.max(offset, edge) }));
      }
      default: return formatting(input, this.#context(selection));
    }
  }

  // A new one where somebody writes. In charts there are none.
  newEquation(document: Workbook, selection: TextSelection): TextEdit | undefined {
    return selection.focus.path.includes('chart') ? undefined : this.#changed(document, selection, (document, selection) => insertEquation(document, selection, { display: true }));
  }
  onEquation(document: Workbook, selection: TextSelection, changes: readonly MathChange[]): TextEdit | undefined {
    return this.equations.now?.within(document, selection) && this.#changed(document, selection, (document, selection) => this.equations.now!.inEquation(document, selection, changes)!);
  }

  // What only formats is done to all that is written in the shapes that are selected.
  format(document: Workbook, selection: DrawingSelection, input: Input): ShapeEdit | undefined {
    const texts = selection.drawings.flatMap(({ path }) => textsOf(get(document, path) as Drawing | undefined, path)), [first] = texts;
    const ranges = (document: Workbook) => texts.map((path) => ({ path, from: 0, to: textLength(textOf(document, path)) })), command = first && formatting(input, { ...SHAPE_TEXT, ranges });
    return command && chain<Workbook, TextSelection | DrawingSelection>(document, selection,
      (document, selection): ShapeEdit => ({ ops: command(document, selectOf(ranges(document)[0]!)).ops, selection }),
      ...texts.map((path) => (document: Workbook, selection: TextSelection | DrawingSelection): ShapeEdit => ({ ops: grown(document, caret(path, 0), this.#view().environment).ops, selection })));
  }

  // ---- keys ----

  press(document: Workbook, selection: TextSelection, press: Press): ShapeEdit | undefined {
    const inEquation = this.equations.now?.press(document, selection, press, this.#placing(document));
    if (inEquation) return inEquation;
    switch (press.does) {
      case 'move': return { ops: [], selection: this.#moved(document, selection, press) };
      case 'tab': return press.back ? { ops: [], selection } : this.write(document, selection, '\t');
      case 'all': return { ops: [], selection: selectAll(document, selection) };
      case 'escape': case 'edit': case 'drawings': return { ops: [], selection: shapeOf(selection) }; // out of the text: its shape is selected
      default: return undefined;
    }
  }

  #edges(document: Workbook, { path, offset, side }: Placed) { const layout = this.#layoutOf(document, path); return layout && lineEdgesIn(layout, offset, side); }

  #moved(document: Workbook, selection: TextSelection, { to, reach, extend }: Extract<Press, { readonly does: 'move' }>): TextSelection {
    const focus = selection.focus as Placed, { path } = focus, text = textOf(document, path), x = this.#column?.selection === selection ? this.#column.x : undefined;
    this.#column = undefined;
    const go = (place: { readonly offset: number; readonly side?: -1 | 1; readonly x?: number } | undefined): TextSelection => {
      if (!place) return selection;
      const there: Placed = { path, offset: place.offset, ...(place.side === -1 && { side: -1 }) }, next = { anchor: extend ? selection.anchor : there, focus: there };
      if (place.x !== undefined) this.#column = { x: place.x, selection: next };
      return next;
    };
    const end = (isLast: boolean) => ({ offset: isLast ? paragraphEnd(text, text.blocks.length - 1) : 0 });
    switch (to) {
      case 'left': case 'right': {
        // The keys show where, not whether that is forwards.
        const isAhead = (to === 'right') !== (this.caret(document, caret(path, focus.offset))?.rtl ?? false);
        if (reach === 'end') return go(this.#edges(document, focus)?.[isAhead ? 'end' : 'start']);
        const next = move(document, selection, reach ? 'word' : 'letter', isAhead ? 1 : -1, extend);
        return (!reach && !extend && this.equations.now?.entered(document, selection, next)) || next;
      }
      case 'home': case 'end': return go(reach ? end(to === 'end') : this.#edges(document, focus)?.[to === 'end' ? 'end' : 'start']);
      case 'up': case 'down': {
        const direction = to === 'down' ? 1 : -1, layout = this.#layoutOf(document, path);
        if (reach === 'end') return go(end(direction > 0));
        if (reach) return move(document, selection, 'paragraph', direction, extend);
        const range = rangeOf(document, selection), from: Placed = extend || isCaret(selection) ? focus : { path, offset: direction < 0 ? range.from : range.to };
        return go((layout && besideLineIn(layout, from.offset, from.side ?? 1, direction, this.#fonts, x)) ?? this.#edges(document, from)?.[direction > 0 ? 'end' : 'start']); // on the last line to its end
      }
      default: return selection;
    }
  }

  // ---- the pointer ----

  // What a click selects in the text at a path: a place, a word, a paragraph.
  placeAt(document: Workbook, path: Path, [x, y]: Point, clicks: number, from?: TextSelection): TextSelection | undefined {
    const layout = this.#layoutOf(document, path);
    if (!layout || (from && !samePath(from.focus.path, path))) return undefined;
    const { offset: found, side } = offsetIn(layout, x, y, this.#fonts), offset = Math.min(found, textLength(textOf(document, path)) - (path.includes('chart') ? 1 : 0)); // an empty title shows what it would be called
    const place: Placed = { path, offset, ...(side === -1 && { side }) };
    return this.equations.now?.point(document, place, [x, y], clicks, this.#placing(document), from) ?? selectTo(document, place, clicks, from);
  }

  // ---- the clipboard ----

  copy(document: Workbook, selection: TextSelection): Clipboard | undefined {
    if (isCaret(selection)) return undefined;
    const inEquation = this.equations.now?.copy(document, selection);
    if (inEquation) return inEquation;
    const { path, from, to } = rangeOf(document, selection), text = sliceText(textOf(document, path), from, to), context = this.#context(selection), { theme } = document;
    const nodes = textNodes(text, {
      theme, colors: drawingEnvironment(document, this.#view().environment).colors ?? {},
      paragraph: (paragraph) => context.paragraph(document, path, paragraph), character: (paragraph, props) => context.character(document, path, paragraph, props),
    });
    this.#copied = { mark: `<!--tenoffice-text ${newGuid()}-->`, text };
    return { 'text/plain': plainText(text).replaceAll(LINE_BREAK, '\n'), 'text/html': this.#copied.mark + nodes.map(writeHtml).join('') };
  }

  // Letters that were copied in a shape look as they did, others as those where they go.
  paste(document: Workbook, selection: TextSelection, clipboard: Clipboard): TextEdit {
    if (this.equations.now?.within(document, selection)) return this.#changed(document, selection, (document, selection) => this.equations.now!.paste(document, selection, clipboard['text/plain'] ?? '')!);
    const own = this.#copied && clipboard['text/html']?.includes(this.#copied.mark) ? this.#copied.text : undefined;
    return own ? this.#changed(document, selection, (document, selection) => insertFragment(document, selection, own)) : this.write(document, selection, (clipboard['text/plain'] ?? '').replace(/\r?\n$/, ''));
  }
}

const empty = (document: Workbook, selection: TextSelection): TextEdit => deleteSelection(document, selectGap(document, selection)); // with the space that would be left over between words

// Undefined for what does not format, and for lists and links, which there are no keys for in the shapes of a sheet.
function formatting(input: Input, context: TextContext<Workbook>): TextCommand | undefined {
  switch (input.does) {
    case 'toggle': return (document, selection) => toggleText(document, selection, context, TOGGLED[input.what]);
    case 'align': return (document, selection) => formatParagraphs(document, selection, context, { align: input.to });
    case 'font': return (document, selection) => formatText(document, selection, context, { font: { latin: input.value } });
    case 'clear': return (document, selection) => clearFormatting(document, selection, context);
    default: return undefined;
  }
}

const textsOf = (drawing: Drawing | undefined, path: Path): Path[] => (drawing?.type === 'group' ? drawing.children.flatMap((child, i) => textsOf(child, [...path, 'children', i]))
  : drawing?.type === 'shape' && drawing.text && textLength(drawing.text) && !drawing.formula ? [[...path, 'text']] : []);
