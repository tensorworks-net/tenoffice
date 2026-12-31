// The functions that ask about shapes, pages, the document and the theme.
import { plainText } from '../../core/text/text.ts';
import { daysOf } from '../formula/dates.ts';
import { evaluate } from '../formula/evaluate.ts';
import { bound, stretched } from '../formula/functions.ts';
import { parseFormula, placeOf, type CallNode, type Node } from '../formula/parse.ts';
import { errorOf, FormulaError, integerOf, isPoint, numberOf, textOf, unknown, type Point, type Value } from '../formula/value.ts';
import { THEMED, type StyleSheet, type VisioField, type VisioPage } from '../model.ts';
import { fixedTheme } from './fixed-theme.ts';
import { fieldText } from './pages.ts';
import { pathFunction } from './path-functions.ts';
import { pageCount } from './preview.ts';
import { frontFirst, hasCategory, RELATION, relationsOf } from './relations.ts';
import type { Place, SheetView } from './sheets.ts';
import { fromPage, toPage } from './transform.ts';
import { isThemed, themeCBV, themeProperty, variantProperty } from './theme.ts';

type About = (node: CallNode, place: Place) => Value;

const given = (node: CallNode, at: number, place: Place): Value | undefined => { const one = node.arguments[at]; return one && evaluate(one, place); };
const sheetOf = (node: CallNode, place: Place): SheetView => (node.sheet ? place.sheet(node.sheet) : place.view);

// The sheet that an argument is about: the first one that a cell in it is of.
function subject(node: Node | undefined, place: Place): SheetView {
  const pending = [node];
  while (pending.length) {
    const one = pending.pop();
    switch (one?.kind) {
      case 'cell': if (one.sheet) return place.sheet(one.sheet); break;
      case 'call': for (let i = one.arguments.length - 1; i >= 0; i--) pending.push(one.arguments[i]); break;
      case 'negative': pending.push(one.of); break;
      case 'operation': pending.push(one.right, one.left); break;
    }
  }
  return place.view;
}

function pointAt(node: CallNode, place: Place): Point {
  const point = given(node, 0, place);
  if (point === undefined || !isPoint(point)) throw errorOf('#VALUE!');
  return point;
}

// Every group around either of the two has a say in where a point of one is in the other.
function between(place: Place, from: SheetView, to: SheetView | undefined, point: Point): Point {
  if (to && from.page !== to.page) throw errorOf('#VALUE!');
  for (const start of [from, to]) for (let one = start; one?.shape; one = one.parent) place.view.uses(one);
  return fromPage(to, toPage(from, point));
}

function turned(view: SheetView, angle: number): number {
  const start = toPage(view, { x: 0, y: 0 }), end = toPage(view, { x: Math.cos(angle), y: Math.sin(angle) });
  return Math.atan2(end.y - start.y, end.x - start.x);
}
function turnedBack(view: SheetView | undefined, angle: number): number {
  const start = fromPage(view, { x: 0, y: 0 }), end = fromPage(view, { x: Math.cos(angle), y: Math.sin(angle) });
  return Math.atan2(end.y - start.y, end.x - start.x);
}
function angleBetween(node: CallNode, place: Place, to: (view: SheetView) => SheetView | undefined): number {
  const angle = numberOf(given(node, 0, place) ?? 0), from = subject(node.arguments[1], place), target = to(subject(node.arguments[2], place));
  between(place, from, target, { x: 0, y: 0 });
  return turnedBack(target, turned(from, angle));
}

// The text can come from a master while its fields belong to this copy.
// A field can itself ask for the text, directly or through another shape.
const expanding = new WeakSet<SheetView>();
export function textIn(view: SheetView, front?: VisioPage, mode = 0): string {
  const own = view.text;
  if (!own) return '';
  const raw = plainText(own, (embed) => {
    if (embed.type !== 'field') return '';
    if (mode & 2) return '\x1e'; // the unexpanded field character in Shape.Text
    const field = embed as VisioField;
    if (expanding.has(view)) return field.text;
    expanding.add(view);
    try { return fieldText(view, field, front); }
    finally { expanding.delete(view); }
  });
  return mode & 1 ? raw : raw.replaceAll('\u00ad', '');
}

function shapeText(node: CallNode, place: Place): string {
  const mode = integerOf(given(node, 1, place) ?? 0);
  let text = textIn(subject(node.arguments[0], place), place.front, mode);
  if (mode & 0x0c) text = text.replaceAll('\t', ' ');
  if (mode & 0x10) text = text.replace(/[\r\n\v]/g, ' ');
  if (mode & 0x20) text = text.replace(/[\u2018\u2019]/g, '\'').replace(/[\u201c\u201d]/g, '"');
  if (mode & 0x40) text = text.replace(/\s+/g, ' ');
  return text;
}

// EVALTEXT uses the same side-effect-free evaluator as a cell. A label may lead back to
// itself or to a label already evaluated in this expression, including through another shape.
const expressions = new WeakMap<Place, Map<SheetView, Value | FormulaError>>();
let evaluating = 0;
function evalText(node: CallNode, place: Place): Value {
  const argument = node.arguments[0];
  if (argument?.kind !== 'cell' || argument.cell.toLowerCase() !== 'thetext' || evaluating >= 32) throw errorOf('#VALUE!');
  const view = subject(argument, place);
  let cache = expressions.get(place);
  if (!cache) expressions.set(place, cache = new Map());
  const known = cache.get(view);
  if (known instanceof FormulaError) throw known;
  if (known !== undefined) return known;
  const text = textIn(view, place.front).trim();
  if (!text) return 0;
  cache.set(view, errorOf('#REF!'));
  evaluating++;
  try {
    const value = evaluate(parseFormula(text), place);
    cache.set(view, value);
    return value;
  } catch (error) {
    if (error instanceof FormulaError) cache.set(view, error);
    throw error;
  } finally {
    evaluating--;
  }
}

function measured(node: CallNode, place: Place): { readonly width: number; readonly height: number } {
  const source = node.arguments[0];
  if (source?.kind !== 'cell' || source.key.toLowerCase() !== 'thetext' || node.arguments.length > 2) throw errorOf('#VALUE!');
  const { measure } = place.view.page.common, most = given(node, 1, place);
  if (!measure) throw unknown();
  place.view.uses(place.view.page.sheet);   // letters are as large as they are on any page: how much of the drawing they take goes by its scale
  return measure(subject(source, place), most === undefined ? undefined : numberOf(most));
}

// 750 asks for the name that is the same in every language.
const named = (node: CallNode, place: Place, one: { readonly name?: string; readonly universalName?: string } | undefined, none: string): string => {
  const universal = integerOf(given(node, 0, place) ?? 0) === 750;
  return (universal ? one?.universalName ?? one?.name : one?.name ?? one?.universalName) ?? none;
};

const numbers = new WeakMap<readonly VisioPage[], ReadonlyMap<VisioPage, number>>();
function pageNumbers(place: Place): ReadonlyMap<VisioPage, number> {
  const { pages } = place.view.page.common.drawing;
  let known = numbers.get(pages);
  if (!known) numbers.set(pages, known = new Map(pages.filter(({ background }) => !background).map((page, i) => [page, i + 1])));
  return known;
}
const pageOf = (node: CallNode, place: Place): VisioPage => place.page(node.sheet);
const timestamp = (key: 'created' | 'modified' | 'printed'): About => (_, place) => {
  const saved = place.view.page.common.drawing.properties[key], date = saved && daysOf(saved);
  if (date === undefined || date === '') throw unknown(); // Keep the saved field when metadata is missing.
  return date;
};
const property = (key: 'title' | 'subject' | 'author' | 'manager' | 'company' | 'category' | 'keywords' | 'description'): About => (_, place) => place.view.page.common.drawing.properties[key] ?? '';

// What a container says of who is in it, and a shape of what it is in.
function related(view: SheetView, place: Place, ...kinds: number[]): SheetView[] {
  place.view.uses(view);
  const relations = relationsOf(view), all: SheetView[] = [];
  let seen: Set<SheetView> | undefined;
  for (const kind of kinds) for (const id of relations.get(kind) ?? []) {
    const other = view.page.get(id);
    if (!other) { place.view.readsElsewhere = true; continue; }
    if (seen?.has(other) || !seen && all.includes(other)) continue;
    all.push(place.view.uses(other));
    if (seen) seen.add(other);
    else if (all.length === 8) seen = new Set(all);
  }
  return all;
}
const count = (...kinds: number[]): About => (node, place) => related(sheetOf(node, place), place, ...kinds).length;

// A list's Relationships cell gives the order. Asking every item for its
// number must not create a dependency from each item to every other one.
// A changed list or a missing or renamed sheet can change the positions.
const listNumbers = new WeakMap<SheetView, ReadonlyMap<string, number>>();
function positionsIn(list: SheetView, place: Place): ReadonlyMap<string, number> {
  place.view.uses(list);
  place.view.readsOrder = true;
  let known = listNumbers.get(list);
  if (!known) {
    const numbers = new Map<string, number>();
    for (const id of relationsOf(list).get(RELATION.items) ?? []) {
      if (list.page.get(id) && id !== list.id) numbers.set(id, numbers.size + 1);
    }
    listNumbers.set(list, known = numbers);
  }
  return known;
}

function listOrder(node: CallNode, place: Place): number {
  const view = sheetOf(node, place), [list] = related(view, place, RELATION.list);
  return list ? positionsIn(list, place).get(view.id) ?? -1 : -1;
}

// The sheet that a function finds: CONTAINERSHEETREF(1,"Swimlane")!Width.
export function sheetFound(node: CallNode, place: Place): SheetView {
  const start = sheetOf(node, place);
  if (node.name === 'SHEETREF') return start;
  if (node.name === 'CALLOUTTARGETREF' || node.name === 'LISTSHEETREF') {
    const [found] = related(start, place, node.name === 'LISTSHEETREF' ? RELATION.list : RELATION.target);
    if (!found) throw errorOf('#REF!');
    return found;
  }
  if (node.name !== 'CONTAINERSHEETREF') throw unknown();
  // The first may be a shape to begin with
  const [head] = node.arguments, isNested = head?.kind === 'call' && /SHEETREF$|TARGETREF$/.test(head.name), from = isNested ? sheetFound(head, place) : start, index = given(node, isNested ? 1 : 0, place), category = given(node, isNested ? 2 : 1, place);
  const all = related(from, place, RELATION.containers, RELATION.list);
  if (all.length > 1) place.view.readsOrder = true;
  const found = frontFirst(category === undefined ? all : all.filter((one) => hasCategory(one, textOf(category))))[integerOf(index ?? 1) - 1];
  if (!found) throw errorOf('#REF!');
  return found;
}

// In a font cell Visio writes the face that the ID denotes. Both XML readers
// use this name in the model. Elsewhere the numeric ID belongs to the host.
function fontName(node: CallNode, place: Place): string {
  if (!/^(?:Asian|ComplexScript|Bullet)?Font$/.test(place.place.cell) || place.view.find(place.place)?.cell.value === THEMED) throw unknown();
  const name = given(node, 0, place);
  if (typeof name !== 'string' || !name) throw unknown();
  return name;
}

// C and D of an EllipticalArcTo row describe the axes together. A
// matching pair supplies the orientation convention, never the radii.
function ellipse(node: CallNode, place: Place): number {
  const { view, place: { section, row, cell } } = place, theta = node.name === '_ELLIPSE_THETA';
  const values = node.arguments.map((one) => one && evaluate(one, place));
  let before;
  if (section?.startsWith('Geometry') && row !== undefined && cell === (theta ? 'C' : 'D')) {
    const c = view.find(placeOf('C', section, row)), d = view.find(placeOf('D', section, row));
    const angle = Number(c?.cell.value), ratio = Number(d?.cell.value);
    if (c?.formula?.startsWith('_ELLIPSE_THETA(') && d?.formula?.startsWith('_ELLIPSE_ECC(') &&
        parseFormula(theta ? c.formula : d.formula) === node && Number.isFinite(angle) && Number.isFinite(ratio) && ratio > 0) before = { angle, ratio };
  }
  const axes = stretched(values, before);
  return theta ? axes.angle : axes.ratio;
}

const ABOUT: ReadonlyMap<string, About> = new Map<string, About>([
  ['FONT', fontName], ['FONTTOID', fontName],
  ['THEMEPROP', (node, place) => variantProperty(sheetOf(node, place), textOf(given(node, 0, place) ?? ''))],
  ['THEMEVAL', (node, place) => themeProperty(place, node.arguments.length ? textOf(given(node, 0, place) ?? '') : undefined, node.arguments[1] && (() => evaluate(node.arguments[1]!, place)))],
  ['THEME', (node, place) => {
    const name = textOf(given(node, 0, place) ?? ''), fixed = fixedTheme(place, name);
    if (fixed !== undefined) return fixed;
    return themeProperty(place, name);
  }],
  ['ISTHEMED', (_, place) => isThemed(place.view)],
  ['THEMECBV', (node, place) => {
    const color = given(node, 0, place), index = given(node, 1, place);
    if (index === undefined || !(typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) || typeof color === 'number' && Number.isInteger(color) && color >= 0)) throw errorOf('#VALUE!');
    return themeCBV(sheetOf(node, place), color, numberOf(index));
  }],

  ['BOUND', (node, place) => {
    const values = node.arguments.map((argument) => argument && evaluate(argument, place));
    // A stencil can leave the first argument blank until the first drag.
    values[0] ??= place.view.number(place.place);
    return bound(values, /^(?:Txt)?Angle$/i.test(place.place.cell));
  }],
  ['RECTSECT', pathFunction], ['PATHLENGTH', pathFunction], ['POINTALONGPATH', pathFunction],
  ['NEARESTPOINTONPATH', pathFunction], ['ANGLEALONGPATH', pathFunction], ['PATHSEGMENT', pathFunction],
  ['_ELLIPSE_THETA', ellipse], ['_ELLIPSE_ECC', ellipse],

  ['PAR', (node, place) => between(place, subject(node.arguments[0], place), place.view.parent, pointAt(node, place))],
  ['LOC', (node, place) => between(place, subject(node.arguments[0], place), place.view, pointAt(node, place))],
  ['LOCTOLOC', (node, place) => between(place, subject(node.arguments[1], place), subject(node.arguments[2], place), pointAt(node, place))],
  ['LOCTOPAR', (node, place) => between(place, subject(node.arguments[1], place), subject(node.arguments[2], place).parent, pointAt(node, place))],
  ['ANGLETOLOC', (node, place) => angleBetween(node, place, (view) => view)],
  ['ANGLETOPAR', (node, place) => angleBetween(node, place, (view) => view.parent)],

  ['SHAPETEXT', shapeText], ['EVALTEXT', evalText],
  ['TEXTWIDTH', (node, place) => measured(node, place).width],
  ['TEXTHEIGHT', (node, place) => measured(node, place).height],
  ['NAME', (node, place) => {
    const target = sheetOf(node, place);
    if (node.sheet?.of === 'style') return named(node, place, target.sheet as StyleSheet, '');
    // Only the root dropped from the stencil takes its base name from
    // the master. Members linked by MasterShape still use Sheet.<id>.
    if (target.shape?.master !== undefined && !target.shape.name && !target.shape.universalName) {
      return `${named(node, place, target.copied?.master, 'Sheet')}.${target.id}`;
    }
    return named(node, place, target.shape, target.shape ? `Sheet.${target.id}` : '');
  }],
  ['ID', (node, place) => Number(sheetOf(node, place).id)],
  ['TYPE', (node, place) => {
    const target = sheetOf(node, place);
    if (!target.shape) return target === target.page.sheet ? 70 : target === target.page.common.document ? 79 : 74;
    switch (target.type) {
      case 'group': return 71;
      case 'shape': return 72;
      case 'guide': return 77;
      case 'picture': return 78;
    }
  }],
  ['MASTERNAME', (node, place) => {
    const { shape, copied, levels } = sheetOf(node, place);
    // A child linked through MasterShape belongs to the stencil too. An
    // independent shape grouped with the instance has no such link.
    const linked = shape?.master !== undefined || shape?.masterShape !== undefined && levels.length > 1;
    return named(node, place, linked ? copied?.master : undefined, '<no master>');
  }],
  ['IS1D', (_, { view }) => ['BeginX', 'BeginY', 'EndX', 'EndY'].some((name) => view.value(name) !== undefined)],
  ['FORMULAEXISTS', ({ arguments: [cell] }, place) => {
    if (cell?.kind !== 'cell') throw errorOf('#VALUE!');
    const view = cell.sheet ? place.sheet(cell.sheet) : place.view;
    return ![undefined, '', 'No Formula'].includes(view.find(view.address(cell))?.formula);
  }],
  ['LOCALFORMULAEXISTS', ({ arguments: [cell] }, place) => {
    if (cell?.kind !== 'cell') throw errorOf('#VALUE!');
    const view = cell.sheet ? place.sheet(cell.sheet) : place.view, found = view.find(view.address(cell));
    return found !== undefined && found.level === 0 && found.formula !== undefined;
  }],

  ['CONTAINERCOUNT', count(RELATION.containers, RELATION.list)], ['CONTAINERMEMBERCOUNT', count(RELATION.members, RELATION.items)], ['CALLOUTCOUNT', count(RELATION.callouts)],
  ['LISTMEMBERCOUNT', (node, place) => positionsIn(sheetOf(node, place), place).size], ['LISTORDER', listOrder],
  ['HASCATEGORY', (node, place) => hasCategory(place.view.uses(sheetOf(node, place)), textOf(given(node, 0, place) ?? ''))],

  ['PAGENAME', (node, place) => named(node, place, pageOf(node, place), '')],
  ['PAGENUMBER', (node, place) => pageNumbers(place).get(pageOf(node, place)) ?? 0],
  ['PAGECOUNT', (_, place) => pageCount(place.view.page.common.drawing, pageNumbers(place).size)],
  ['BKGPAGENAME', (node, place) => {
    const { behind } = pageOf(node, place);
    return named(node, place, place.view.page.common.drawing.pages.find(({ id }) => id === behind), '<no background>');
  }],
  ['DOCCREATION', timestamp('created')], ['DOCLASTEDIT', timestamp('modified')], ['DOCLASTSAVE', timestamp('modified')], ['DOCLASTPRINT', timestamp('printed')],
  ['TITLE', property('title')], ['SUBJECT', property('subject')], ['CREATOR', property('author')], ['MANAGER', property('manager')], ['COMPANY', property('company')], ['CATEGORY', property('category')],
  ['KEYWORDS', property('keywords')], ['DESCRIPTION', property('description')],
]);

// What depends on the clock, on files or on how text is set is not known here, and keeps the value it had.
export function callAbout(node: CallNode, place: Place): Value | undefined {
  const about = ABOUT.get(node.name);
  if (!about) { if (node.sheet) throw unknown(); return undefined; }
  return about(node, place);
}
