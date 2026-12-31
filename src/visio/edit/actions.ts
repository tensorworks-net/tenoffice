// What a shape itself offers when it is clicked with the other button: to hide a compartment, to be a manual step. Each is a row of
// its section 'Actions' with a formula that sets other cells when it is chosen: SETF(GetRef(Prop.Kind),"INDEX(2,Prop.Kind.Format)").
// What asks a program for something else, a dialog of Visio's or an add-on, is not offered.
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { condition, evaluate } from '../formula/evaluate.ts';
import { isFormula, parseFormula, placeOf, type CellNode, type Node } from '../formula/parse.ts';
import { cellValue, FormulaError, numberOf, type Value } from '../formula/value.ts';
import { INHERITED, type Cell, type VisioDocument } from '../model.ts';
import { Place, type SheetView } from '../resolve/sheets.ts';
import { nothing, pathTo, pickedIn, plain, putCell, type Command } from './context.ts';

interface Choice {
  readonly key: string;
  readonly label: string;
  readonly on?: boolean;                   // it has a mark
  readonly off?: boolean;                  // not to be chosen as things are
  readonly begins?: boolean;               // a line stands above it
}

export interface ShapeAction extends Choice {
  readonly flyout?: Choice;                // the parent menu, which need not have an action of its own
}

interface Setting { readonly target: CellNode; readonly value: Value; readonly fromMenu: boolean }
type Action = (scope: Place, settings: Setting[]) => number | undefined;

// Compile both arms before offering a command. Choosing an arm and evaluating the new cell
// contents only happen on invocation. SETF has a side effect, a toggle also has a result.
function actionIn(node: Node, depth = 0): Action | undefined {
  if (depth > 200) return undefined;
  if (node.kind === 'operation' && node.operator === '+') {
    const left = actionIn(node.left, depth + 1), right = actionIn(node.right, depth + 1);
    return left && right && ((scope, settings) => {
      const a = left(scope, settings), b = right(scope, settings);
      return a === undefined ? b : b === undefined ? a : a + b;
    });
  }
  if (node.kind === 'value' && depth && (typeof node.value === 'number' || typeof node.value === 'boolean')) return () => Number(node.value);
  if (node.kind !== 'call' || node.sheet) return undefined;
  const [first, second, third] = node.arguments;
  if (!first) return undefined;
  if (node.name === 'GUARD' && node.arguments.length === 1) return actionIn(first, depth + 1);
  if (node.name === 'NOT' && node.arguments.length === 1) return (scope) => numberOf(evaluate(node, scope));
  if (node.name === 'IF' && second && node.arguments.length <= 3) {
    const yes = actionIn(second, depth + 1), no = third ? actionIn(third, depth + 1) : () => 0;
    return yes && no && ((scope, settings) => (condition(evaluate(first, scope), scope) ? yes : no)(scope, settings));
  }
  if (node.name !== 'SETF' || !second || node.arguments.length !== 2) return undefined;
  const target = targetOf(first);
  return target && ((scope, settings) => {
    settings.push({ target, value: evaluate(second, scope), fromMenu: second.kind === 'cell' && second.section === 'Actions' && second.cell === 'Menu' });
    return undefined;
  });
}
// GetRef(Prop.Kind), or the name as a text.
function targetOf(node: Node): CellNode | undefined {
  if (node.kind === 'call' && !node.sheet && node.name === 'GETREF' && node.arguments.length === 1) { const [cell] = node.arguments; return cell?.kind === 'cell' ? cell : undefined; }
  const cell = node.kind === 'value' && typeof node.value === 'string' ? parseFormula(node.value) : undefined;
  return cell?.kind === 'cell' ? cell : undefined;
}

const actions = new WeakMap<Node, Action | null>();
function formulaOf(formula?: string): Action | undefined {
  if (!formula) return undefined;
  const node = parseFormula(formula);
  let action = actions.get(node);
  if (action === undefined) actions.set(node, action = actionIn(node) ?? null);
  return action ?? undefined;
}

interface MenuRow { readonly key: string; readonly sort: string }
interface MenuGroup extends MenuRow { children?: MenuRow[] }

// The default SortKey is zero. Some stencils also use letters, in lexical
// order. Preserve physical row order for ties in either kind of key.
function byKey(a: MenuRow, b: MenuRow): number {
  const x = Number(a.sort), y = Number(b.sort);
  if (Number.isFinite(x)) return Number.isFinite(y) ? x - y : -1;
  return Number.isFinite(y) || a.sort > b.sort ? 1 : a.sort < b.sort ? -1 : 0;
}

// A flyout belongs to the preceding non-child row, even when that row has
// no executable action. Group before sorting so a child cannot move menus.
export function actionsOf(view: SheetView): ShapeAction[] {
  const cell = (key: string, name: string) => placeOf(name, 'Actions', key);
  const groups: MenuGroup[] = [], actions: ShapeAction[] = [];
  for (const key of view.rows('Actions')) {
    const row = { key, sort: view.string(cell(key, 'SortKey')) }, last = groups.at(-1);
    if (last && view.is(cell(key, 'FlyoutChild'))) (last.children ??= []).push(row);
    else groups.push(row);
  }
  const choice = (key: string): Choice | undefined => {
    const label = view.string(cell(key, 'Menu')).replace(/&(.)/g, '$1').trim();
    if (!label || view.is(cell(key, 'Invisible'))) return undefined;
    const on = view.is(cell(key, 'Checked')), off = view.is(cell(key, 'Disabled')), begins = view.is(cell(key, 'BeginGroup'));
    return { key, label, ...(on && { on }), ...(off && { off }), ...(begins && { begins }) };
  };
  const runnable = (key: string) => formulaOf(view.find(cell(key, 'Action'))?.formula);
  for (const { key, children } of groups.sort(byKey)) {
    const item = choice(key);
    if (!item) continue;
    if (!children) {
      if (runnable(key)) actions.push(item);
      continue;
    }
    for (const child of children.sort(byKey)) {
      const one = choice(child.key);
      if (one && runnable(child.key)) actions.push({ ...one, flyout: item, ...(item.off && { off: true }) });
    }
  }
  return actions;
}

// For all selected shapes that have it.
export const runAction: Command<[key: string]> = (drawing, selection, key) => {
  const draft = new Draft(drawing);
  for (const { path, view } of pickedIn(drawing, selection)) {
    const place = placeOf('Action', 'Actions', key), found = view.find(place), run = formulaOf(found?.formula);
    if (!found || !run || view.is(placeOf('Disabled', 'Actions', key)) || view.is(placeOf('Invisible', 'Actions', key))) continue;
    if (view.is(placeOf('FlyoutChild', 'Actions', key))) {
      const option = actionsOf(view).find((one) => one.key.toLowerCase() === key.toLowerCase());
      if (!option || option.off) continue;
    }
    const scope = new Place(view, place, found.level), settings: Setting[] = [];
    try {
      // Resolve the whole command against the original drawing before writing any part of it.
      const result = run(scope, settings), changes = settings.map((setting) => changeOf(drawing, path, scope, setting));
      if (changes.some((change) => !change)) continue;
      for (const change of changes) if (change) putCell(draft, change.at, change.target, change.cell, change.type);
      if (result !== undefined && result !== found.cell.value) {
        putCell(draft, path, place, { ...plain(result, found.cell.unit), formula: found.own ? found.cell.formula! : INHERITED });
      }
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
    }
  }
  return draft.ops.length ? { ops: draft.ops, selection } satisfies Edit<unknown> : nothing(selection);
};

// An action can address another shape or the page sheet, e.g. an option shared by all racks on the page.
function changeOf(drawing: VisioDocument, path: Path, scope: Place, { target: requested, value, fromMenu }: Setting) {
  const view = requested.sheet ? scope.sheet(requested.sheet) : scope.view, target = view.address(requested);
  let at: Path | undefined = path;
  if (view !== scope.view) {
    const { page } = view;
    let base: Path = path.slice(0, 2);
    if (page !== scope.view.page) {
      const index = drawing.pages.findIndex((one) => one === page.contents);
      if (index < 0) return undefined;
      base = ['pages', index];
    }
    at = view === page.sheet ? [...base, 'sheet'] : view.shape && pathTo(drawing, base, view.id);
    if (!at) return undefined;
  }
  const { section, row } = target, type = section !== undefined && row !== undefined ? view.rowType(section, row) : undefined;
  // Old stencils use the Menu cell itself as the choice for a list property, including spaces in the label.
  const choice = fromMenu && section === 'Property' && target.cell === 'Value' && typeof value === 'string'
    && view.string(placeOf('Format', section, row)).split(';').includes(value);
  const text = !choice && typeof value === 'string' ? value.replace(/^=/, '') : undefined, unit = view.find(target)?.cell.unit;
  if (text !== undefined && !isFormula(text)) return undefined;
  const node = text === undefined ? undefined : parseFormula(text);
  const cell: Cell = node && node.kind !== 'value' ? { ...(unit !== undefined && { unit }), formula: text! } : plain(cellValue(node?.value ?? value, unit), unit);
  return { at, target, cell, type };
}
