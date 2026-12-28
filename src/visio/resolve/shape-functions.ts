// The functions that ask about shapes, pages, the document and the theme.
import { plainText } from '../../core/text/text.ts';
import { evaluate } from '../formula/evaluate.ts';
import type { CallNode, Node } from '../formula/parse.ts';
import { errorOf, integerOf, isPoint, numberOf, textOf, unknown, type Point, type Value } from '../formula/value.ts';
import type { VisioField, VisioPage } from '../model.ts';
import type { Place, SheetView } from './sheets.ts';
import { fromPage, toPage } from './transform.ts';
import { isThemed, themeProperty } from './theme.ts';

type About = (node: CallNode, place: Place) => Value;

const given = (node: CallNode, at: number, place: Place): Value | undefined => { const one = node.arguments[at]; return one && evaluate(one, place); };
const sheetOf = (node: CallNode, place: Place): SheetView => (node.sheet ? place.sheet(node.sheet) : place.view);

// The sheet that an argument is about: the first one that a cell in it is of.
function subject(node: Node | undefined, place: Place): SheetView {
  const find = (one: Node | undefined): SheetView | undefined => {
    switch (one?.kind) {
      case 'cell': return one.sheet && place.sheet(one.sheet);
      case 'call': for (const inner of one.arguments) { const found = find(inner); if (found) return found; } return undefined;
      case 'negative': return find(one.of);
      case 'operation': return find(one.left) ?? find(one.right);
      default: return undefined;
    }
  };
  return find(node) ?? place.view;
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

export const textIn = (view: SheetView): string => (view.text ? plainText(view.text, (embed) => (embed.type === 'field' ? (embed as VisioField).text : '')) : '');

function shapeText(node: CallNode, place: Place): string {
  const mode = integerOf(given(node, 1, place) ?? 0);
  let text = textIn(subject(node.arguments[0], place));
  if (mode & 0x0c) text = text.replaceAll('\t', ' ');
  if (mode & 0x10) text = text.replace(/[\r\n\v]/g, ' ');
  if (mode & 0x20) text = text.replace(/[\u2018\u2019]/g, '\'').replace(/[\u201c\u201d]/g, '"');
  if (mode & 0x40) text = text.replace(/\s+/g, ' ');
  return text;
}

function measured(node: CallNode, place: Place): { readonly width: number; readonly height: number } {
  const { measure } = place.view.page.common, most = given(node, 1, place);
  if (!measure) throw unknown();
  return measure(subject(node.arguments[0], place), most === undefined ? undefined : numberOf(most));
}

// 750 asks for the name that is the same in every language.
const named = (node: CallNode, place: Place, one: { readonly name?: string; readonly universalName?: string } | undefined, none: string): string => {
  const universal = integerOf(given(node, 0, place) ?? 0) === 750;
  return (universal ? one?.universalName ?? one?.name : one?.name ?? one?.universalName) ?? none;
};

const front = (place: Place): readonly VisioPage[] => place.view.page.common.drawing.pages.filter(({ background }) => !background);
const property = (key: 'title' | 'subject' | 'author' | 'manager' | 'company' | 'category' | 'keywords' | 'description'): About => (_, place) => place.view.page.common.drawing.properties[key] ?? '';

const ABOUT: ReadonlyMap<string, About> = new Map<string, About>([
  ['THEMEVAL', (node, place) => themeProperty(place, node.arguments.length ? textOf(given(node, 0, place) ?? '') : undefined, node.arguments[1] && (() => evaluate(node.arguments[1]!, place)))],
  ['THEME', (node, place) => { if (!isThemed(place.view)) throw unknown(); return themeProperty(place, textOf(given(node, 0, place) ?? '')); }], // of files older than 2013
  ['ISTHEMED', (_, place) => isThemed(place.view)],

  ['PAR', (node, place) => between(place, subject(node.arguments[0], place), place.view.parent, pointAt(node, place))],
  ['LOC', (node, place) => between(place, subject(node.arguments[0], place), place.view, pointAt(node, place))],
  ['LOCTOLOC', (node, place) => between(place, subject(node.arguments[1], place), subject(node.arguments[2], place), pointAt(node, place))],
  ['LOCTOPAR', (node, place) => between(place, subject(node.arguments[1], place), subject(node.arguments[2], place).parent, pointAt(node, place))],
  ['ANGLETOLOC', (node, place) => angleBetween(node, place, (view) => view)],
  ['ANGLETOPAR', (node, place) => angleBetween(node, place, (view) => view.parent)],

  ['SHAPETEXT', shapeText],
  ['TEXTWIDTH', (node, place) => measured(node, place).width],
  ['TEXTHEIGHT', (node, place) => measured(node, place).height],
  ['NAME', (node, place) => named(node, place, sheetOf(node, place).shape, '')],
  ['ID', (node, place) => Number(sheetOf(node, place).id)],
  ['MASTERNAME', (node, place) => {
    const { shape, copied } = sheetOf(node, place);
    return named(node, place, shape?.master === undefined ? undefined : copied?.master, '<no master>');
  }],
  ['IS1D', (_, { view }) => ['BeginX', 'BeginY', 'EndX', 'EndY'].some((name) => view.value(name) !== undefined)],
  ['FORMULAEXISTS', ({ arguments: [cell] }, place) => {
    if (cell?.kind !== 'cell') throw errorOf('#VALUE!');
    return ![undefined, '', 'No Formula'].includes((cell.sheet ? place.sheet(cell.sheet) : place.view).find(cell)?.formula);
  }],
  ['LOCALFORMULAEXISTS', ({ arguments: [cell] }, place) => {
    if (cell?.kind !== 'cell') throw errorOf('#VALUE!');
    const found = (cell.sheet ? place.sheet(cell.sheet) : place.view).find(cell);
    return found !== undefined && found.level === 0 && found.formula !== undefined;
  }],

  ['PAGENAME', (node, place) => named(node, place, place.view.page.contents, '')],
  ['PAGENUMBER', (_, place) => front(place).indexOf(place.view.page.contents as VisioPage) + 1],
  ['PAGECOUNT', (_, place) => front(place).length],
  ['BKGPAGENAME', (node, place) => {
    const { behind } = place.view.page.contents as VisioPage;
    return named(node, place, place.view.page.common.drawing.pages.find(({ id }) => id === behind), '<no background>');
  }],
  ['TITLE', property('title')], ['SUBJECT', property('subject')], ['CREATOR', property('author')], ['MANAGER', property('manager')], ['COMPANY', property('company')], ['CATEGORY', property('category')],
  ['KEYWORDS', property('keywords')], ['DESCRIPTION', property('description')],
]);

// What depends on the clock, on files or on how text is set is not known here, and keeps the value it had.
export function callAbout(node: CallNode, place: Place): Value | undefined {
  const about = ABOUT.get(node.name);
  if (!about) { if (node.sheet) throw unknown(); return undefined; }
  return about(node, place);
}
