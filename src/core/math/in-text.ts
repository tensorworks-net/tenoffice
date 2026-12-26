// Equations among the text of a paragraph, for the applications: where the content of a paragraph has them, `setEquations`
// puts how they look. Equations next to each other are one formula, as in Word, and one that has a line to itself and says
// so is set as large as it needs and placed in the column.
import type { Fonts } from '../fonts/fonts.ts';
import { maxOf, minOf } from '../lists.ts';
import { union } from '../paint/bounds.ts';
import type { Matrix, Rect, Scene } from '../paint/scene.ts';
import { equationOf, type TextSelection } from '../text/edit/selection.ts';
import type { Fragment, LayoutInline, ParagraphLayout, TextStyle } from '../text/layout.ts';
import type { CharacterProps } from '../text/properties.ts';
import type { Embed } from '../text/text.ts';
import { caretAt, movePlace, placeAt, selectionRects, type MathDirection, type MathSelection } from './caret.ts';
import { layoutEquation, type EquationPiece } from './layout.ts';
import type { Equation, Justify, MathPlace } from './model.ts';
import { equationIn } from './omml.ts';
import { readMathSettings } from './settings.ts';

export interface EquationsAround {
  readonly fonts: Fonts;
  readonly width?: number;                 // of the column between the indents. Absent: not known, and nothing is placed in it
  readonly settings?: string;              // the document's m:mathPr
  readonly styleOf?: (look: CharacterProps) => TextStyle | undefined; // for parts that have a look of their own. Undefined: not shown
}
export interface EquationsSet {
  readonly inlines: readonly LayoutInline[]; // as many as there were
  readonly placed?: boolean;               // some look depends on the width
  readonly alone?: boolean;                // there is nothing else in the paragraph: its first line has no indent
}

// Equations are the inlines that show something and whose embed is of type 'math'. Others stay as they are.
export type SetEquations = (inlines: readonly LayoutInline[], around: EquationsAround) => EquationsSet;

interface MathEmbed extends Embed {
  readonly omml: string;
  readonly display?: Justify | boolean;
  readonly margin?: { readonly left: number; readonly right: number }; // kept free beside it
}
const mathOf = (inline: LayoutInline | undefined): MathEmbed | undefined =>
  (inline && 'shows' in inline && inline.embed.type === 'math' ? inline.embed as MathEmbed : undefined);
const isNothing = (inline: LayoutInline): boolean =>
  ('text' in inline ? inline.hidden === true || !inline.text : !('shows' in inline || 'width' in inline || 'tab' in inline));

export const setEquations: SetEquations = (inlines, { fonts, width, settings: source, styleOf }) => {
  const result = [...inlines], settings = readMathSettings(source);
  let placed = false, others = false;
  for (let from = 0; from < inlines.length; from++) {
    if (!mathOf(inlines[from])) {
      others ||= !isNothing(inlines[from]!);
      continue;
    }
    let to = from;                         // the last that belongs to it
    for (let i = from + 1; i < inlines.length && (mathOf(inlines[i]) || isNothing(inlines[i]!)); i++) if (mathOf(inlines[i])) to = i;
    const members = inlines.slice(from, to + 1).flatMap((inline) => mathOf(inline) ?? []);
    const display = hasOwnLine(inlines, from, to) ? members.find((member) => member.display)?.display : undefined;
    const equation = together(members), { style } = inlines[from]!, left = members[0]!.margin?.left ?? 0, right = members.at(-1)!.margin?.right ?? 0;
    const laid = layoutEquation(equation, {
      fonts, style, settings, ...(styleOf && { styleOf }),
      ...(display && { display: true, ...(width !== undefined && { width: Math.max(0, width - left - right) }), ...(typeof display === 'string' && { justify: display }) }),
    });
    for (const piece of laid.pieces ?? [laid as EquationPiece]) shown.set(piece.scene, { equation, members, piece });
    for (let i = from; i <= to; i++) if (mathOf(inlines[i])) result[i] = { embed: mathOf(inlines[i])!, style };
    const { ascent, descent, scene, pieces, rtl } = laid;
    const [before, after] = rtl ? [right, left] : [left, right], last = (pieces?.length ?? 0) - 1;
    result[from] = { embed: members[0]!, style, ascent, descent, ...withRoom({ width: laid.width, scene }, left, right),
      ...(pieces && { pieces: pieces.map((piece, i) => { const own = [i ? 0 : before, i < last ? 0 : after] as const; return withRoom(piece, own[rtl ? 1 : 0], own[rtl ? 0 : 1]); }) }), ...(rtl && { rtl }) };
    if (display) placed = true;
    else others = true;
    from = to;
  }
  return { inlines: result, ...(placed && { placed, ...(!others && { alone: true }) }) };
};

// With room beside it, where the scene has its place within a group.
const withRoom = <T extends { readonly width: number; readonly scene: Scene }>(piece: T, left: number, right: number): T =>
  (left || right ? { ...piece, width: piece.width + left + right, ...(left && { scene: [{ type: 'group', transform: [1, 0, 0, 1, left, 0], items: piece.scene }] }) } : piece);

// Whether there is nothing beside it up to a break of the line on either side.
function hasOwnLine(inlines: readonly LayoutInline[], from: number, to: number): boolean {
  const before = inlines.slice(0, from).findLast((inline) => !isNothing(inline)), after = inlines.slice(to + 1).find((inline) => !isNothing(inline));
  return (!before || ('text' in before && /[\v\n\f\x0e]$/.test(before.text))) && (!after || ('text' in after && /^[\v\n\f\x0e]/.test(after.text)));
}

const merged = new WeakMap<MathEmbed, { readonly members: readonly MathEmbed[]; readonly equation: Equation }>();

function together(members: readonly MathEmbed[]): Equation {
  const [first, ...others] = members, own = equationIn(first!);
  if (!others.length) return own;
  const known = merged.get(first!);
  if (known && known.members.length === members.length && known.members.every((member, i) => member === members[i])) return known.equation;
  const { paragraph } = own, equation = { lines: members.flatMap((member) => equationIn(member).lines), ...(paragraph && { paragraph }) };
  merged.set(first!, { members, equation });
  return equation;
}

// ---- where the caret can be in them ----

interface Shown {
  readonly equation: Equation;
  readonly members: readonly MathEmbed[];
  readonly piece: EquationPiece;
}
const shown = new WeakMap<Scene, Shown>();

// A place in one of the equations of a paragraph, which is at an offset of it as a letter is.
export interface EquationPlace {
  readonly offset: number;
  readonly place: MathPlace;
}

type Layout = Pick<ParagraphLayout, 'lines'>;

interface Spot extends Shown {
  readonly x: number;                      // from the paragraph's top left to the piece's
  readonly y: number;
  readonly scale: number;                  // text that is shrunk to fit its shape
  readonly offsets: readonly number[];     // of the members in the paragraph
}

function spotsOf({ lines }: Layout): Spot[] {
  // The pieces of a broken formula start between two offsets.
  const starts = [...new Set(lines.flatMap(({ fragments }) => fragments.flatMap(({ embed, start }) => (embed?.type === 'math' ? [Math.floor(start)] : []))))].sort((a, b) => a - b);
  return lines.flatMap(({ fragments, top }) => fragments.flatMap(({ scene, x, y, start }): Spot[] => {
    const [group] = scene ?? [], shrunk = group?.type === 'group' ? shown.get(group.items) : undefined, known = (scene && shown.get(scene)) ?? shrunk;
    if (!known) return [];
    const [scale = 1, , , , aside = 0] = (known === shrunk ? (group as { transform?: readonly number[] }).transform : undefined) ?? [], first = starts.indexOf(Math.floor(start));
    return [{ ...known, x: x + aside, y: top + y, scale, offsets: starts.slice(first, first + known.members.length) }];
  }));
}

// Which embed a line of the formula is of, and which line of it that is; and back.
function memberAt({ members, offsets }: Spot, { row: [line = 0, ...rest], offset }: MathPlace): EquationPlace {
  let first = 0;
  for (const [i, embed] of members.entries()) {
    const { length } = equationIn(embed).lines;
    if (line < first + length) return { offset: offsets[i]!, place: { row: [line - first, ...rest], offset } };
    first += length;
  }
  return { offset: offsets[0]!, place: { row: [line, ...rest], offset } };
}
function placeIn({ members, offsets }: Spot, { offset: at, place: { row: [line = 0, ...rest], offset } }: EquationPlace): MathPlace | undefined {
  const index = offsets.indexOf(at);
  return index < 0 ? undefined : { row: [members.slice(0, index).reduce((sum, member) => sum + equationIn(member).lines.length, line), ...rest], offset };
}

// The place at a point of a paragraph, if there is an equation.
export function equationPlaceAt(layout: Layout, x: number, y: number): EquationPlace | undefined {
  for (const spot of spotsOf(layout)) {
    const { piece, scale } = spot, left = (x - spot.x) / scale, top = (y - spot.y) / scale;
    const [first, ...others] = piece.rows, from = first && (first.rtl ? first.x - first.width : first.x); // the room beside it is of the line
    const start = minOf(others.map((row) => row.x), from ?? 0), end = maxOf(piece.rows.map((row) => (row.rtl ? row.x : row.x + row.width)));
    if (left < start - 1 || left > end + 1 || top < 0 || top > piece.ascent + piece.descent) continue;
    const place = placeAt(piece, left, top);
    if (place) return memberAt(spot, place);
  }
  return undefined;
}

const placedRect = ({ x, y, scale }: Spot, rect: Rect): Rect => ({ x: x + rect.x * scale, y: y + rect.y * scale, width: rect.width * scale, height: rect.height * scale });

export function equationCaret(layout: Layout, at: EquationPlace): Rect | undefined {
  for (const spot of spotsOf(layout).reverse()) { // where a row goes on in another line, at the start of that
    const place = placeIn(spot, at), rect = place && caretAt(spot.piece, place);
    if (rect) return placedRect(spot, rect);
  }
  return undefined;
}

// Where an arrow key leads from a place, which may be into the formula next to it. Nothing where the caret leaves them all.
export function equationMove(layout: Layout, at: EquationPlace, direction: MathDirection): EquationPlace | undefined {
  const all = spotsOf(layout), own = all.find((spot) => placeIn(spot, at));
  if (!own) return undefined;
  // One that is broken over lines has a piece in each of them.
  const rows = all.filter(({ equation }) => equation === own.equation).flatMap(({ piece, x, y, scale }) => piece.rows.map((row) => ({ ...row, x: row.x + x / scale, y: row.y + y / scale })));
  const next = movePlace(own.equation, { rows }, placeIn(own, at)!, direction);
  return next && memberAt(own, next);
}

// `offset`: of the equation. One rectangle for each line, though a line may have several pieces of it with room between them.
export function equationSelection(layout: Layout, offset: number, { anchor, focus }: MathSelection): Rect[] {
  const rects: Rect[] = [];
  for (const spot of spotsOf(layout)) {
    const [from, to] = [anchor, focus].map((place) => placeIn(spot, { offset, place }));
    if (!from || !to) continue;
    for (const each of selectionRects(spot.piece, { anchor: from, focus: to })) {
      const rect = placedRect(spot, each), last = rects.at(-1);
      if (last && last.y < rect.y + rect.height && rect.y < last.y + last.height) rects[rects.length - 1] = union(last, rect);
      else rects.push(rect);
    }
  }
  return rects;
}

// ---- for a text that somebody writes in ----

// A paragraph as it is laid out, as slides/layout, word/layout and core/drawing give it.
export interface PlacedText {
  readonly start: number;                  // its offset in the text
  readonly layout: Layout;
  readonly matrix: Matrix;                 // from there to what points are counted from
}

// Where the caret is in the equation that somebody writes in, or, of the part that is selected, all of it: in the coordinates of the paragraph.
export function writtenIn(selection: TextSelection, { start, layout }: Pick<PlacedText, 'start' | 'layout'>): { readonly caret?: Rect; readonly rects: readonly Rect[] } | undefined {
  const at = equationOf(selection), { equation } = selection;
  if (!at || !equation) return undefined;
  const offset = at.offset - start, rects = equationSelection(layout, offset, equation), caret = rects.length ? undefined : equationCaret(layout, { offset, place: equation.focus });
  return caret || rects.length ? { rects, ...(caret && { caret }) } : undefined; // others have changed it
}
