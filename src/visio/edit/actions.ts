// What a shape itself offers when it is clicked with the other button: to hide a compartment, to be a manual step. Each is a row of
// its section 'Actions' with a formula that sets other cells when it is chosen: SETF(GetRef(Prop.Kind),"INDEX(2,Prop.Kind.Format)").
// What asks a program for something else, a dialog of Visio's or an add-on, is not offered.
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { evaluate } from '../formula/evaluate.ts';
import { isFormula, parseFormula, placeOf, type CellNode, type Node } from '../formula/parse.ts';
import { cellValue, FormulaError, type Value } from '../formula/value.ts';
import type { VisioDocument } from '../model.ts';
import { Place, type SheetView } from '../resolve/sheets.ts';
import { nothing, pathTo, pickedIn, plain, putCell, viewAt, type Command } from './context.ts';

export interface ShapeAction {
  readonly key: string;
  readonly label: string;
  readonly on?: boolean;                   // it has a mark
  readonly off?: boolean;                  // not to be chosen as things are
  readonly begins?: boolean;               // a line stands above it
}

interface Setting { readonly target: CellNode; readonly to: Node }

// The cells that a formula sets, and to what; undefined if it does anything else.
function settingsIn(node: Node): Setting[] | undefined {
  if (node.kind === 'operation' && node.operator === '+') {
    const left = settingsIn(node.left), right = settingsIn(node.right);
    return left && right && [...left, ...right];
  }
  if (node.kind !== 'call' || node.name !== 'SETF') return undefined;
  const [cell, to] = node.arguments, target = cell && targetOf(cell);
  return target && to ? [{ target, to }] : undefined;
}
// GetRef(Prop.Kind), or the name as a text.
function targetOf(node: Node): CellNode | undefined {
  if (node.kind === 'call' && node.name === 'GETREF') { const [cell] = node.arguments; return cell?.kind === 'cell' ? cell : undefined; }
  const cell = node.kind === 'value' && typeof node.value === 'string' ? parseFormula(node.value) : undefined;
  return cell?.kind === 'cell' ? cell : undefined;
}

const formulaOf = (view: SheetView, key: string): Setting[] | undefined => { const { formula } = view.find(placeOf('Action', 'Actions', key)) ?? {}; return formula === undefined ? undefined : settingsIn(parseFormula(formula)); };

// In the order that the shape wants. `&` in a label stands before the letter that chooses it.
export function actionsOf(view: SheetView): ShapeAction[] {
  const cell = (key: string, name: string) => placeOf(name, 'Actions', key);
  return view.rows('Actions').flatMap((key, i) => {
    const label = view.string(cell(key, 'Menu')).replace(/&(.)/g, '$1').trim();
    if (!label || view.is(cell(key, 'Invisible')) || !formulaOf(view, key)) return [];
    const on = view.is(cell(key, 'Checked')), off = view.is(cell(key, 'Disabled')), begins = view.is(cell(key, 'BeginGroup'));
    return [{ sort: view.string(cell(key, 'SortKey')), i, action: { key, label, ...(on && { on }), ...(off && { off }), ...(begins && { begins }) } }];
  }).sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : a.i - b.i)).map(({ action }) => action);
}

// For all selected shapes that have it.
export const runAction: Command<[key: string]> = (drawing, selection, key) => {
  const draft = new Draft(drawing);
  for (const { path, view } of pickedIn(drawing, selection)) {
    const place = placeOf('Action', 'Actions', key), found = view.find(place), settings = formulaOf(view, key);
    if (!found || !settings || view.is(placeOf('Disabled', 'Actions', key))) continue;
    const scope = new Place(view, place, found.level);
    // Each is worked out by what was there before any of it
    const all = settings.flatMap(({ target, to }) => { const value = valueOf(to, scope), at = pathOf(drawing, path, scope, target); return value === undefined || !at ? [] : [{ at, target, value }]; });
    for (const { at, target, value } of all) {
      const text = typeof value === 'string' ? value.replace(/^=/, '') : undefined, unit = viewAt(drawing, at)?.find(target)?.cell.unit;
      if (text !== undefined && !isFormula(text)) continue;
      const node = text === undefined ? undefined : parseFormula(text), isPlain = node?.kind === 'value';
      putCell(draft, at, target, node && !isPlain ? { ...(unit !== undefined && { unit }), formula: text! } : plain(cellValue(isPlain ? node.value : value), unit));
    }
  }
  return draft.ops.length ? { ops: draft.ops, selection } satisfies Edit<unknown> : nothing(selection);
};

function valueOf(node: Node, scope: Place): Value | undefined {
  try { return evaluate(node, scope); } catch (error) { if (error instanceof FormulaError) return undefined; throw error; }
}
// Another shape of the group may be meant.
function pathOf(drawing: VisioDocument, path: Path, scope: Place, { sheet }: CellNode): Path | undefined {
  if (!sheet) return path;
  try {
    const { shape } = scope.sheet(sheet);
    return shape && pathTo(drawing, path.slice(0, 2), shape.id);
  } catch (error) { if (error instanceof FormulaError) return undefined; throw error; }
}
