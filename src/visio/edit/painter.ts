// The look of one shape for others. What it has from the theme goes along as that, so that both change with it.
import { Draft } from '../../core/drawing/edit/draft.ts';
import { entryOf } from '../../core/entries.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { placeOf, type CellPlace } from '../formula/parse.ts';
import { cellValue } from '../formula/value.ts';
import type { Cell, VisioDocument } from '../model.ts';
import { gradientOf } from '../layout/fills.ts';
import type { GradientFill } from '../../core/drawing/model.ts';
import { outlinesOf } from '../resolve/geometry.ts';
import { CUSTOM, PATTERN_CELLS, patternIn } from '../resolve/patterns.ts';
import { cellAt, type SheetView } from '../resolve/sheets.ts';
import { Carrier } from './carry.ts';
import { isGuarded, pickedIn, putCell, selectShapes, type Command } from './context.ts';
import { setByHand } from './redirect.ts';
import { isLine } from './frames.ts';
import { openLeaves, putGradient } from './look.ts';
import { setTextLook, textLookOf, type TextLook } from './text.ts';

const words = (text: string): readonly string[] => text.split(' ');
const LINE = words('LineWeight LineColor LineColorTrans LinePattern LineCap CompoundType LineGradientEnabled LineGradientDir LineGradientAngle QuickStyleLineColor QuickStyleLineMatrix');
const ENDS = words('BeginArrow BeginArrowSize EndArrow EndArrowSize');
const AREA = words('FillForegnd FillForegndTrans FillBkgnd FillBkgndTrans FillPattern FillGradientEnabled FillGradientDir FillGradientAngle RotateGradientWithShape Rounding ShdwForegnd ShdwForegndTrans ShdwPattern ShapeShdwType ShapeShdwOffsetX ShapeShdwOffsetY '
  + 'ShapeShdwObliqueAngle ShapeShdwScaleFactor ShapeShdwBlur ShapeShdwShow GlowColor GlowColorTrans GlowSize SoftEdgesSize ReflectionTrans ReflectionSize ReflectionDist ReflectionBlur QuickStyleFillColor QuickStyleShadowColor QuickStyleFillMatrix QuickStyleEffectsMatrix '
  + 'BevelTopType BevelTopWidth BevelTopHeight BevelBottomType BevelBottomWidth BevelBottomHeight BevelDepthSize BevelDepthColor BevelContourSize BevelContourColor BevelLightingType BevelLightingAngle BevelMaterialType '
  + 'RotationType RotationXAngle RotationYAngle RotationZAngle Perspective DistanceFromGround KeepTextFlat');
const LETTERS = words('QuickStyleFontColor QuickStyleFontMatrix'), THEMED_LETTERS = words('Font AsianFont ComplexScriptFont Color').map((name) => cellAt('Character', '0', name));

export interface CopiedLook {
  readonly isLine: boolean;
  readonly cells: ReadonlyMap<string, Cell>;
  readonly patterns?: VisioDocument;         // source of masters referenced by USE
  readonly gradients: { readonly Fill?: GradientFill; readonly Line?: GradientFill }; // of its own
  readonly text: TextLook;
  readonly letters: readonly (readonly [CellPlace, Cell])[]; // what of the text goes by the theme
}

// A formula that asks nothing but the theme means the same in any shape.
const BY_THEME = /^(?:(?:THEMEGUARD|THEMEVAL|MSOTINT|MSOSHADE|TINT|SHADE|TONE|RGB|HSL)\(|"[^"]*"|[\s\d.,()+*-])*$/i;
function cellOf(view: SheetView, place: CellPlace): Cell | undefined {
  const found = view.find(place), value = found && view.value(place);
  if (!found || value === undefined) return undefined;
  const { unit } = found.cell, isByTheme = found.formula !== undefined && /THEMEVAL/i.test(found.formula) && BY_THEME.test(found.formula);
  return { value: cellValue(value, unit), ...(unit !== undefined && { unit }), ...(isByTheme && { formula: found.formula! }) };
}

// The first part of a group that shows anything stands for it.
function shown(view: SheetView): SheetView {
  if (!view.shapes.length || outlinesOf(view, 72).some(({ filled, lined }) => filled || lined)) return view;
  return shown(view.shapes.find((one) => !one.is('LockFromGroupFormat')) ?? view.shapes[0]!);
}

export function copyLook(whole: SheetView): CopiedLook {
  const view = shown(whole), line = isLine(view), { character, paragraph, body } = textLookOf(view), { language: _, ...letters } = character as CharacterProps, { tabs: __, defaultTabSize: ___, bullet: ____, rtl: _____, ...lines } = paragraph as ParagraphProps;
  const cells = new Map([...LINE, ...LETTERS, ...(line ? ENDS : AREA)].flatMap((name) => { const cell = cellOf(view, placeOf(name)); return cell ? [[name, cell] as const] : []; }));
  let patterns: VisioDocument | undefined;
  for (const name of PATTERN_CELLS) {
    const cell = cells.get(name);
    if (cell?.value !== CUSTOM) continue;
    const formula = view.find(placeOf(name))?.formula, { drawing } = view.page.common;
    if (formula && patternIn(drawing.masters, name, formula)) {
      patterns = drawing;
      cells.set(name, { ...cell, formula });
    }
  }
  const gradients = Object.fromEntries((['Fill', 'Line'] as const).flatMap((kind) => { const fill = cells.get(`${kind}GradientEnabled`)?.formula === undefined ? gradientOf(view, kind) : undefined; return fill ? [[kind, fill]] : []; }));
  const { anchor, insetLeft, insetRight, insetTop, insetBottom } = body;
  return {
    isLine: line, cells, ...(patterns && { patterns }), gradients, text: { character: letters, paragraph: lines, ...(!line && { body: { ...(anchor && { anchor }), ...(insetLeft !== undefined && { insetLeft }), ...(insetRight !== undefined && { insetRight }), ...(insetTop !== undefined && { insetTop }), ...(insetBottom !== undefined && { insetBottom }) } }) },
    letters: THEMED_LETTERS.flatMap((place) => { const cell = cellOf(view, place); return cell?.formula !== undefined ? [[place, cell] as const] : []; }),
  };
}

// A line has no fill to take, and a shape no ends.
export const applyLook: Command<[look: CopiedLook]> = (drawing, selection, { isLine: fromLine, cells, patterns, gradients, text, letters }) => {
  const draft = new Draft(drawing), leaves = [...openLeaves(drawing, pickedIn(drawing, selection))], { body: _, ...words } = text;
  const carrier = patterns && patterns.masters !== drawing.masters ? new Carrier(draft, patterns) : undefined, imported = new Map<string, Cell>();
  for (const { path, view } of leaves) {
    const line = isLine(view), left = new Set(line ? AREA : ENDS);
    for (const [name, cell] of cells) {
      if (left.has(name)) continue;
      let moved = cell;
      if (carrier && cell.value === CUSTOM && cell.formula) {
        if (isGuarded(view, name)) continue;
        moved = imported.get(name) ?? entryOf(carrier.sheet({ cells: { [name]: cell }, sections: {} }).cells, name)!;
        imported.set(name, moved);
      }
      // It has that already from its master or a style.
      const there = view.find(placeOf(name));
      if (there && !there.own && there.formula === moved.formula && view.value(name) === moved.value) continue;
      setByHand(draft, path, view, name, moved);
    }
    for (const kind of ['Fill', 'Line'] as const) if (gradients[kind] && !(kind === 'Fill' && line)) putGradient(draft, path, view, kind, gradients[kind]);
  }
  for (const [line, own] of Map.groupBy(leaves, ({ view }) => isLine(view))) draft.add(setTextLook(draft.document, selectShapes(...own.map(({ path }) => path)), line || fromLine ? words : text).ops);
  for (const { path, view } of leaves) {
    for (const [place, cell] of letters) for (const row of view.rows('Character').length ? view.rows('Character') : ['0']) putCell(draft, path, cellAt('Character', row, place.cell), cell);
  }
  return { ops: draft.ops, selection };
};
