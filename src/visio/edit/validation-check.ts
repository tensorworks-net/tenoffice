// Local evaluation of Check Diagram expressions. A filter selects the targets of
// a rule. A target that passes the filter but fails the test produces an issue.
// Validation adds shape sets to ShapeSheet expressions, including a quoted
// predicate in FILTERSET that is evaluated in the context of each member.
import type { Edit } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { child, isElement, xml, type XmlElement } from '../../core/package/xml.ts';
import { evaluate } from '../formula/evaluate.ts';
import { FUNCTIONS } from '../formula/functions.ts';
import { parseFormula, placeOf, type CallNode, type CellNode, type Node } from '../formula/parse.ts';
import { toNumber, type ResultUnit } from '../formula/units.ts';
import { booleanOf, errorOf, FormulaError, integerOf, numberOf, textOf, type Value } from '../formula/value.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import { pageCount } from '../resolve/preview.ts';
import { categoriesIn } from '../resolve/relations.ts';
import { pageSheets, Place, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { isLine } from './frames.ts';
import { setIndex, targetId } from './parts.ts';
import { validationIn, validationSource, type ValidationRule } from './validation.ts';
import { onLayer, related, role, targetsOn } from './validation-shapes.ts';

export interface RuleFinding {
  readonly ruleSet: string;
  readonly rule: string;
  readonly page?: string;
  readonly shape?: string;
  readonly ignored: boolean;
  readonly visible: boolean;
}
export interface RuleCheck {
  readonly issues: readonly RuleFinding[];
  readonly skipped: readonly { readonly ruleSet: string; readonly rule: string; readonly reason: string }[];
  readonly checked: number;
}

const SETS = new Set(['SHAPESONPAGE', 'PARENTCONTAINERS', 'CONTAINERMEMBERS', 'LISTMEMBERS', 'CALLOUTS',
  'ONBOUNDARYOF', 'GLUEDSHAPES', 'CONNECTEDSHAPES', 'FILTERSET']);
const CHECK = new Set(['AGGCOUNT', 'ROLE', 'ONLAYER', 'HASCATEGORY', 'IS1D', 'MASTERNAME', 'NAME', 'ID', 'TYPE', 'SHAPETEXT', 'TITLE',
  'PAGENAME', 'PAGENUMBER', 'PAGECOUNT', 'BKGPAGENAME', 'ISERROR', 'ISERR', 'ISERRNA', 'ISERRVALUE', 'IF', 'IFERROR', 'NA',
  'CREATOR', 'MANAGER', 'COMPANY', 'CATEGORY', 'DESCRIPTION', 'SUBJECT', 'KEYWORDS', 'FORMULAEXISTS', 'LOCALFORMULAEXISTS']);
const COMPARE = new Set(['=', '<>', '>', '>=', '<', '<=']);
const END = /^(?:Begin|End)[XY]$/i;
const AT = placeOf('PinX');
const EMPTY: readonly SheetView[] = [];

class Unsupported extends Error {}

interface Expression { readonly root: Node; readonly cells: readonly CellNode[]; readonly cost: number }

function compile(text: string): Expression {
  if (text.length > 32_767) throw new Unsupported('Expression too long');
  const cells: CellNode[] = [];
  let cost = 0;
  function visit(node: Node, depth: number): Node {
    if (depth > 160) throw new Unsupported('Expression nested too deeply');
    cost++;
    switch (node.kind) {
      case 'operation': {
        const left = visit(node.left, depth + 1), right = visit(node.right, depth + 1);
        // The validation language compares numeric equivalents. STRSAME compares text.
        return COMPARE.has(node.operator) ? { kind: 'call', name: node.operator, arguments: [left, right] } : { ...node, left, right };
      }
      case 'negative': return { ...node, of: visit(node.of, depth + 1) };
      case 'cell': cells.push(node); return node;
      case 'call': {
        if (!SETS.has(node.name) && !CHECK.has(node.name) && !Object.hasOwn(FUNCTIONS, node.name)) throw new Unsupported(`Unsupported function ${node.name}`);
        const name = node.name === 'ISERROR' && node.arguments[0]?.kind === 'cell' ? 'ISERROR.CELL' : node.name;
        return { ...node, name, arguments: node.arguments.map((part) => part && visit(part, depth + 1)) };
      }
      default: return node;
    }
  }
  const root = visit(parseFormula(text), 0);
  if (root.kind === 'error' && root.code === '#NAME?') throw new Unsupported('Unrecognized expression');
  return { root, cells, cost };
}

function comparison(operator: string, a: Value, b: Value): boolean {
  // Palette indexes and explicit RGB colors are different kinds of color here.
  const numeric = (v: Value): number => typeof v !== 'string' ? numberOf(v)
    : /^#[a-f0-9]{6}$/i.test(v) ? 0x1000000 + parseInt(v.slice(1), 16) : toNumber(v) ?? 0;
  const delta = numeric(a) - numeric(b), equal = Math.abs(delta) < 1e-9;
  switch (operator) {
    case '=': return equal;
    case '<>': return !equal;
    case '<': return delta < 0 && !equal;
    case '>': return delta > 0 && !equal;
    case '<=': return delta < 0 || equal;
    default: return delta > 0 || equal;
  }
}

class Run {
  readonly #expressions = new Map<string, Expression>();
  readonly #filters = new WeakMap<readonly SheetView[], Map<string, readonly SheetView[]>>();
  readonly #targets = new Map<PageSheets, readonly SheetView[]>();
  #remaining = 20_000_000;

  targets(page: PageSheets): readonly SheetView[] {
    let shapes = this.#targets.get(page);
    if (!shapes) this.#targets.set(page, shapes = targetsOn(page));
    return shapes;
  }

  test(text: string, place: CheckPlace): boolean {
    let expression = this.#expressions.get(text);
    if (!expression) this.#expressions.set(text, expression = compile(text));
    if ((this.#remaining -= expression.cost) < 0) throw new RangeError('Too many validation calculations');
    try {
      // Names are bound before a branch of IF or OR is selected. Missing named
      // rows invalidate the expression, even when that branch would be skipped.
      for (const cell of expression.cells) {
        if (cell.sheet) continue;
        if (cell.section === 'Property' || cell.section === 'User' || cell.section === 'Actions') {
          const where = place.view.address(cell);
          if (where.row !== undefined && !place.view.hasRow(cell.section, where.row)) return false;
        } else if (!cell.section && !/^(?:TheText|Width|Height|FlipX|FlipY|LineColor|FillForegnd|Angle)$/i.test(cell.cell)
          && !END.test(cell.cell) && !place.view.find(cell)) return false;
      }
      return booleanOf(evaluate(expression.root, place));
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      if (!error.code) throw new Unsupported('Unavailable ShapeSheet value');
      return false;
    }
  }

  filter(input: readonly SheetView[], text: string, depth: number): readonly SheetView[] {
    if (!text || !input.length) return EMPTY;
    if (text.length > 32_767) throw new Unsupported('Predicate too long');
    if (depth > 12) throw new Unsupported('Too many nested FILTERSET predicates');
    let known = this.#filters.get(input);
    if (!known) this.#filters.set(input, known = new Map());
    let result = known.get(text);
    if (!result) {
      const predicate = parseFormula(text);
      result = predicate.kind === 'error' && predicate.code === '#NAME?' ? EMPTY
        : input.filter((view) => this.test(text, new CheckPlace(this, view, 'shape', depth)));
      known.set(text, result);
    }
    return result;
  }
}

type Target = ValidationRule['target'];
class CheckPlace extends Place {
  readonly run: Run;
  readonly target: Target;
  readonly depth: number;

  constructor(run: Run, view: SheetView, target: Target, depth = 0) {
    super(view, AT, 0);
    this.run = run;
    this.target = target;
    this.depth = depth;
  }

  override cell(node: CellNode, result?: ResultUnit): Value {
    const view = node.sheet ? this.sheet(node.sheet) : this.view;
    if (!node.sheet && this.target === 'page' && (node.cell === 'Width' || node.cell === 'Height')) return view.read(placeOf('Page' + node.cell));
    if (END.test(node.cell) && !isLine(view)) throw errorOf('#REF!');
    if (node.section === 'Property' && node.cell === 'Label' && !view.find(view.address(node))) return '';
    return super.cell(node, result);
  }

  #arg(node: CallNode, i: number): Value {
    const part = node.arguments[i];
    if (!part) throw errorOf('#VALUE!');
    return evaluate(part, this);
  }

  #set(node: Node | undefined): readonly SheetView[] {
    if (!node || node.kind !== 'call' || !SETS.has(node.name)) return EMPTY;
    const { name, arguments: args } = node;
    if (node.sheet && (node.sheet.of !== 'page' || node.sheet.page !== undefined)) throw errorOf('#REF!');
    if (name === 'SHAPESONPAGE') {
      if (args.length || this.target === 'document' || (!node.sheet && this.view.type !== 'shape')) return EMPTY;
      return this.run.targets(this.view.page);
    }
    if (name === 'FILTERSET') return this.run.filter(this.#set(args[0]), textOf(this.#arg(node, 1)), this.depth + 1);
    const direction = name === 'GLUEDSHAPES' || name === 'CONNECTEDSHAPES' ? integerOf(this.#arg(node, 0)) : 0;
    return related(this.view, name, direction);
  }

  override call(node: CallNode): Value | undefined {
    const { name, arguments: args } = node, view = this.view;
    if (COMPARE.has(name)) return comparison(name, this.#arg(node, 0), this.#arg(node, 1));
    switch (name) {
      case 'AGGCOUNT': return this.#set(args[0]).length;
      case 'AND': case 'OR':
        if (!args.length) throw errorOf('#VALUE!');
        for (let i = 0; i < args.length; i++) if (booleanOf(this.#arg(node, i)) === (name === 'OR')) return name === 'OR';
        return name === 'AND';
      case 'NOT': return !booleanOf(this.#arg(node, 0));
      case 'ISERROR.CELL': {
        const cell = args[0] as CellNode;
        try {
          this.cell(cell);
          const target = cell.sheet ? this.sheet(cell.sheet) : view;
          target.read(cell, false);
          return false;
        } catch (error) {
          if (error instanceof FormulaError && error.code) return true;
          throw error;
        }
      }
      case 'ROLE': case 'IS1D': case 'ONLAYER':
        if (!view.shape || args.length !== (name === 'ONLAYER' ? 1 : 0)) throw errorOf('#VALUE!');
        if (name === 'ROLE') return role(view);
        if (name === 'ONLAYER') return onLayer(view, textOf(this.#arg(node, 0)));
        return isLine(view);
      case 'HASCATEGORY': return categoriesIn(view, 'msvShapeCategories').includes(textOf(this.#arg(node, 0)));
      case 'SHAPETEXT': {
        const value = super.call(node);
        return typeof value === 'string' ? value.replace(/\r?\n/g, '\r\n') : value;
      }
      case 'MASTERNAME': {
        const { copied } = view;
        if (!copied) return '<no master>';
        const master = copied.master, shape = view.levels[1] as VisioShape | undefined;
        const universal = args[0] && integerOf(this.#arg(node, 0)) === 750;
        const source = (universal && master.universalName) || master.name;
        if (!shape) return source;
        const part = (universal && shape.universalName) || shape.name || `Sheet.${shape.id}`;
        return `${source}:${part}`;
      }
    }
    if (SETS.has(name)) throw errorOf('#VALUE!');
    return super.call(node);
  }
}

const issueKey = ({ ruleSet, rule, page, shape }: Partial<RuleFinding>): string => JSON.stringify([ruleSet, rule, page, shape]);
const ruleKey = (set: string, rule: string): string => JSON.stringify([set, rule]);

// An editor can show a report and then apply it. Only reuse a report for
// exactly the same immutable drawing, and let past reports be collected.
const reports = new WeakMap<VisioDocument, WeakRef<RuleCheck>>();

/** Evaluate enabled validation rules locally. Does not alter the drawing or run commands. */
export function checkDiagram(drawing: VisioDocument): RuleCheck {
  const known = reports.get(drawing)?.deref();
  if (known) return known;
  const report = check(drawing);
  report.issues.forEach(Object.freeze);
  report.skipped.forEach(Object.freeze);
  Object.freeze(report.issues);
  Object.freeze(report.skipped);
  reports.set(drawing, new WeakRef(Object.freeze(report)));
  return report;
}

function check(drawing: VisioDocument): RuleCheck {
  const saved = validationIn(drawing);
  if (!saved) return { issues: [], skipped: [], checked: 0 };
  const pages = drawing.pages.filter((page) => !page.background), [first] = pages;
  const run = new Run(), ignored = new Set(saved.issues.filter((issue) => issue.ignored).map(issueKey));
  const issues: RuleFinding[] = [];
  type Rule = { readonly ruleSet: string; readonly rule: ValidationRule; checked: number; reason?: string };
  const rules: Rule[] = saved.ruleSets.flatMap((set) => set.enabled ? set.rules.map((rule) => ({ ruleSet: set.id, rule, checked: 0 })) : []);
  if (!first || pageCount(drawing, pages.length) > pages.length) {
    const skipped = rules.map(({ ruleSet, rule }) => ({ ruleSet, rule: rule.id, reason: 'The check needs all foreground pages' }));
    return { issues: [], skipped, checked: 0 };
  }
  const declared = new Map<string, Rule>();
  for (const entry of rules) {
    const key = ruleKey(entry.ruleSet, entry.rule.id), seen = declared.get(key);
    if (!entry.ruleSet || !entry.rule.id) entry.reason = 'Missing rule or set identifier';
    if (seen) seen.reason = entry.reason = 'Duplicate rule identifier';
    declared.set(key, entry);
  }
  const byTarget = Map.groupBy(rules.filter((entry) => !entry.reason && entry.rule.test), ({ rule }) => rule.target);

  const inspect = (view: SheetView, target: Target): void => {
    const place = new CheckPlace(run, view, target);
    for (const entry of byTarget.get(target) ?? []) {
      if (entry.reason) continue;
      const { ruleSet, rule } = entry;
      try {
        entry.checked++;
        if (rule.filter && !run.test(rule.filter, place)) continue;
        if (run.test(rule.test, place)) continue;
        if (issues.length >= 250_000) throw new RangeError('Too many validation issues');
        const key = { ruleSet, rule: rule.id, ...(target !== 'document' && { page: view.page.contents.id }), ...(view.shape && { shape: view.id }) };
        const muted = ignored.size > 0 && ignored.has(issueKey(key));
        issues.push({ ...key, ignored: muted, visible: saved.showIgnored || !(rule.ignored || muted) });
      } catch (error) {
        if (!(error instanceof Unsupported)) throw error;
        entry.reason = error.message;
      }
    }
  };
  if (byTarget.has('document')) inspect(new Place(pageSheets(drawing, first, true).sheet, AT, 0).sheet({ of: 'document' }), 'document');
  if (byTarget.has('page') || byTarget.has('shape')) for (const page of pages) {
    const sheets = pageSheets(drawing, page, true);
    inspect(sheets.sheet, 'page');
    if (byTarget.has('shape')) for (const view of run.targets(sheets)) inspect(view, 'shape');
  }
  const skipped = rules.flatMap(({ ruleSet, rule, reason }) => reason ? [{ ruleSet, rule: rule.id, reason }] : []);
  const checked = rules.reduce((count, entry) => count + (entry.reason ? 0 : entry.checked), 0);
  // A rule might reach an unsupported branch only on a later shape. Never
  // expose its partial result as a successful check.
  const unavailable = new Set(skipped.map(({ ruleSet, rule }) => ruleKey(ruleSet, rule)));
  return { issues: unavailable.size ? issues.filter(({ ruleSet, rule }) => !unavailable.has(ruleKey(ruleSet, rule))) : issues, skipped, checked };
}

const NO_TARGET = '4294967295';
function issueOf(finding: RuleFinding, id: string): XmlElement {
  return xml('vis:Issue', { ID: id, Ignored: finding.ignored || undefined },
    xml('vis:IssueTarget', { PageID: finding.page ?? NO_TARGET, ShapeID: finding.shape ?? NO_TARGET }),
    xml('vis:RuleInfo', { RuleSetID: finding.ruleSet, RuleID: finding.rule }));
}

/**
 * Explicitly refresh the saved issues as one undoable edit. Inactive rules, rules
 * without tests and rules the library cannot check keep their saved results.
 * The ISO date-time supplied by the caller is recorded only after a complete check.
 */
export function recheckValidation<S>(drawing: VisioDocument, selection: S, checkedAt: string): Edit<S> & RuleCheck {
  const day = checkedAt.slice(0, 10);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?$/.test(checkedAt)
    || !Number.isFinite(Date.parse(checkedAt)) || !new Date(day).toISOString().startsWith(day))
    throw new RangeError('The validation time must be an ISO date and time');
  const result = checkDiagram(drawing), draft = new Draft(drawing), source = validationSource(drawing);
  if (!source || !result.checked) return { ...result, ops: [], selection };
  const { path, root } = source, list = child(root, 'vis:Issues');
  const active = new Set<string>(), pending = new Map(result.issues.map((issue) => [issueKey(issue), issue]));
  for (const set of validationIn(drawing)!.ruleSets) {
    if (set.enabled) for (const rule of set.rules) if (rule.test) active.add(ruleKey(set.id, rule.id));
  }
  for (const skipped of result.skipped) active.delete(ruleKey(skipped.ruleSet, skipped.rule));
  const used = new Set<string>();
  let last = 0;
  const kept = (list?.children ?? []).filter((item) => {
    if (!isElement(item) || item.name !== 'vis:Issue') return true;
    const id = item.attributes['ID'];
    if (id) {
      used.add(id);
      if (Number.isSafeInteger(Number(id)) && Number(id) < 0xffffffff) last = Math.max(last, Number(id));
    }
    const info = child(item, 'vis:RuleInfo')?.attributes, ruleSet = info?.['RuleSetID'], rule = info?.['RuleID'];
    if (!ruleSet || !rule || !active.has(ruleKey(ruleSet, rule))) return true;
    // Keep the identity, ignored state and extension elements of unchanged issues.
    const target = child(item, 'vis:IssueTarget')?.attributes, page = targetId(target?.['PageID']), shape = page && targetId(target?.['ShapeID']);
    return pending.delete(issueKey({ ruleSet, rule, ...(page && { page }), ...(shape && { shape }) }));
  });
  for (const item of pending.values()) {
    do last = last >= 0xfffffffe ? 1 : last + 1; while (used.has(String(last)));
    used.add(String(last));
    kept.push(issueOf(item, String(last)));
  }
  const children = root.children.slice(), properties = child(root, 'vis:ValidationProperties');
  const changed = kept.length !== (list?.children.length ?? 0) || kept.some((node, i) => node !== list?.children[i]);
  if (!changed && (result.skipped.length || checkedAt === properties?.attributes['LastValidated'])) return { ...result, ops: [], selection };
  if (list) children[children.indexOf(list)] = { ...list, children: kept };
  else if (kept.length) children.push(xml('vis:Issues', null, kept));
  if (!result.skipped.length) {
    if (properties) children[children.indexOf(properties)] = { ...properties, attributes: { ...properties.attributes, LastValidated: checkedAt } };
    else children.unshift(xml('vis:ValidationProperties', { LastValidated: checkedAt, ShowIgnored: false }));
  }
  setIndex(draft, path, { ...root, children });
  return { ...result, ops: draft.ops, selection };
}
