// A drawing-window edit can change another cell or part of a formula. Explicit ShapeSheet edits
// (setCell, SETF) instead replace the cell directly. See Visio's SETATREF and BOUND functions.
import type { Path } from '../../core/document/op.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { daysOf } from '../formula/dates.ts';
import { evaluate } from '../formula/evaluate.ts';
import { parseFormula, placeOf, writtenCalls, type CellNode, type CellPlace, type WrittenCall } from '../formula/parse.ts';
import { measurementInFile, unitNamed } from '../formula/units.ts';
import { cellValue, FormulaError, rounded, textOf } from '../formula/value.ts';
import type { Cell, VisioDocument } from '../model.ts';
import { Place, type SheetView } from '../resolve/sheets.ts';
import { pathTo, putCell } from './context.ts';

interface Target {
  readonly view: SheetView;
  readonly path: Path;
  readonly place: CellPlace;
}

const SPECIAL = /\b(?:(?:THEME)?GUARD|BOUND|SETATREF(?:EXPR)?)\s*\(/i;
const MAX_REDIRECTS = 10; // the limit in Visio

function targetOf(from: Target, ref: CellNode, scope: Place): Target | undefined {
  const view = ref.sheet ? scope.sheet(ref.sheet) : from.view, place = view.address(ref);
  if (!view.find(place)) return undefined;
  if (view === from.view) return { view, place, path: from.path };
  const { drawing } = view.page.common;
  if (view.sheet === drawing.sheet) return { view, place, path: ['sheet'] };
  const page = drawing.pages.indexOf(view.page.contents);
  const at: Path = page >= 0 ? ['pages', page] : ['masters', drawing.masters.indexOf(view.page.contents)];
  if (at[1] === -1) return undefined;
  const path = view === view.page.sheet ? [...at, 'sheet'] : view.shape && pathTo(drawing, at, view.id);
  return path && { view, place, path };
}

// The assignment is a formula, sometimes a single literal. Stored distances are in inches,
// angles in radians and percentages in fractions of one regardless of the display unit.
function written({ value, formula, unit }: Cell, place: CellPlace): string {
  if (formula) return formula.replace(/^=/, '');
  if (typeof value === 'string') {
    if (unit === 'DATE') return `DATETIME(${daysOf(value) ?? 0})`;
    if (unit === 'CY') return value;
    return `"${value.replaceAll('"', '""')}"`;
  }
  if (unit?.includes('^')) return String(measurementInFile(value ?? 0, unit));
  const measure = unitNamed(unit), dimension = measure?.dimension;
  if (measure && unit && /^(?:IN|FT|MM|CM|M|PT|RAD|DEG|ED|EH|EM|ES|EW|PER)$/.test(unit)) return `${rounded((value ?? 0) / measure.size)}${unit === 'PER' ? '%' : unit}`;
  if (dimension === 'angle' || place.cell === 'Angle' || place.cell === 'TxtAngle') return `${rounded((value ?? 0) * 180 / Math.PI)}DEG`;
  if (dimension === 'length' || /^(?:(?:Txt)?(?:Width|Height|Pin[XY]|LocPin[XY])|Page(?:Width|Height)|(?:Begin|End)[XY])$/.test(place.cell) || place.section === 'Control') return `${value ?? 0}IN`;
  return String(value ?? 0);
}

type Change = { from: number; end: number; text: string };

// Use the parser's offsets, for commas, quotes and even function names can be inside strings.
// Replacing an enclosing call takes precedence over any of its children.
function changed(formula: string, changes: Change[], from = 0, end = formula.length): string {
  let text = '';
  for (const part of changes.sort((a, b) => a.from - b.from || b.end - a.end)) {
    if (part.from < from || part.end > end) continue;
    text += formula.slice(from, part.from) + part.text;
    from = part.end;
  }
  return text + formula.slice(from, end);
}

function assigned(formula: string, call: WrittenCall, calls: readonly WrittenCall[], next: Cell, scope: Place): Cell {
  const span = call.spans[1];
  if (!span || !call.node.arguments[1]) return next;
  const [from, end] = span, replacements: Change[] = [];
  for (const inner of calls) {
    if (inner.from < from || inner.end > end) continue;
    const { name } = inner.node;
    if (name === 'SETATREFEXPR') {
      const text = written(next, scope.place);
      replacements.push({ ...inner, text: next.formula ? `(${text})` : text });
    } else if (name === 'SETATREFEVAL') {
      const text = changed(formula, replacements, inner.open + 1, inner.end - 1);
      const value = evaluate(parseFormula(text), scope);
      replacements.push({ ...inner, text: typeof value === 'string' ? written({ value }, scope.place) : typeof value === 'number' ? written({ ...next, formula: undefined, value }, scope.place) : textOf(value) });
    }
  }
  const text = changed(formula, replacements, from, end), node = parseFormula(text);
  if (node.kind === 'value') return { value: cellValue(node.value), ...(node.unit && { unit: node.unit }) };
  return { formula: text, ...(next.unit && { unit: next.unit }) };
}

function give(draft: Draft<VisioDocument>, target: Target, cell: Cell): void {
  const { view, path, place } = target, { section, row } = place;
  const type = section && row ? view.rowType(section, row) : undefined;
  putCell(draft, path, place, cell, type);
}

// A protected or missing destination leaves the source formula untouched. Different SETATREF
// calls in one formula can receive the same new value. Follow each destination at most once.
export function setByHand(draft: Draft<VisioDocument>, path: Path, view: SheetView, name: string | CellPlace, cell: Cell, data = false): boolean {
  const place = typeof name === 'string' ? placeOf(name) : name, first = { view, path, place };
  return apply(draft, first, cell, data, 0);
}

function apply(draft: Draft<VisioDocument>, target: Target, input: Cell, data: boolean, depth: number, seen?: Set<string>): boolean {
  const { view, place, path } = target, { cell: existing, formula, level = 0 } = view.find(place) ?? {};
  const next = input.unit === undefined && existing?.unit && !data ? { ...input, unit: existing.unit } : input;
  if (!formula || !SPECIAL.test(formula)) { give(draft, target, next); return true; }
  const key = path.join('/') + ':' + place.key;
  if (seen?.has(key)) return false;
  (seen ??= new Set()).add(key);
  const parsed = writtenCalls(formula);
  if (!parsed) return false;
  const { root, calls } = parsed;
  // A drawing-window action respects the outer GUARD. A linked-data refresh
  // also checks guards inside branches of the formula (MS-VSDX 2.2.10.3).
  if (root.kind === 'call' && root.name === 'GUARD') return false;
  if (data && calls.some(({ node }) => node.name === 'GUARD' || node.name === 'THEMEGUARD')) return false;
  if (root.kind === 'call' && root.name === 'BOUND') {
    const span = calls.at(-1)?.spans[0];
    if (!span) return false;
    // The first argument is replaced even when it used to be a redirect of its own.
    give(draft, target, { ...(next.unit && { unit: next.unit }), formula: formula.slice(0, span[0]) + written(next, place) + formula.slice(span[1]) });
    return true;
  }
  const redirects = calls.filter(({ node }) => node.name === 'SETATREF');
  const expressions = calls.filter(({ node }) => node.name === 'SETATREFEXPR');
  if (!redirects.length && !expressions.length) { give(draft, target, next); return true; }
  let applied = false;
  if (depth < MAX_REDIRECTS) for (const call of redirects) {
    const ref = call.node.arguments[0];
    if (ref?.kind !== 'cell') continue;
    try {
      const scope = new Place(view, place, level), other = targetOf(target, ref, scope);
      if (!other) continue;
      const sent = data ? next : assigned(formula, call, calls, next, scope);
      if (apply(draft, other, sent, data, depth + 1, seen)) applied = true;
    } catch (error) { if (!(error instanceof FormulaError)) throw error; }
  }
  if (expressions.length && (applied || !redirects.length)) {
    const text = written(next, place);
    const changes = expressions.map(({ open, end }) => ({ from: open + 1, end: end - 1, text }));
    give(draft, target, { ...existing, formula: changed(formula, changes) });
    applied = true;
  }
  return applied;
}
