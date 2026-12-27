// The layouts of OpenDocument: which placeholders a page has (<style:presentation-page-layout>), and next to nothing of
// what they look like, for that is the master's. LibreOffice knows its own by the number in the name 'AL1T0', and puts the
// placeholders where the master has its title and its outline, whatever places the file says; of these only how the
// contents share the room is true. Other programs name them otherwise, and mean the places they give.
import type { Frame, ListStyle, Placeholder, Shape, TextBody } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { length, percent, round } from '../../core/odf/values.ts';
import { elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Layout } from '../model.ts';

export const PAGE_LAYOUT = 'style:presentation-page-layout';
const PLACEHOLDER = 'presentation:placeholder';
// In Impress AL1T21 means the second layout, of type 21 (notes).
const NUMBERED = /^AL(?:(\d*)T)?(\d+)$/;

// What a presentation:class or presentation:object is with us. An outline is content of any kind.
export const KINDS: Readonly<Record<string, Placeholder>> = {
  title: { type: 'title' }, vertical_title: { type: 'title', vertical: true }, 'vertical-title': { type: 'title', vertical: true }, outline: { type: 'object' }, vertical_outline: { type: 'body', vertical: true },
  'vertical-outline': { type: 'body', vertical: true }, subtitle: { type: 'subtitle' }, text: { type: 'body' }, notes: { type: 'body' }, graphic: { type: 'picture' }, object: { type: 'object' }, chart: { type: 'chart' },
  table: { type: 'table' }, orgchart: { type: 'diagram' }, page: { type: 'slideImage' }, header: { type: 'header' }, footer: { type: 'footer' }, 'date-time': { type: 'date' }, 'page-number': { type: 'slideNumber' },
};
export type Edge = 'date' | 'footer' | 'slideNumber' | 'header';
export const EDGES: Readonly<Record<Edge, number>> = { date: 10, footer: 11, slideNumber: 12, header: 13 }; // and their indexes
export const isEdge = (type: Placeholder['type']): type is Edge => type in EDGES;

// ---- the usual ones ----

type Place = readonly [x: number, y: number, width: number, height: number]; // shares of the outline's place
const ALL: Place = [0, 0, 1, 1], HALF = 0.488, LOW = 0.477;
const [LEFT, RIGHT, TOP, BOTTOM]: readonly Place[] = [[0, 0, HALF, 1], [1 - HALF, 0, HALF, 1], [0, 0, 1, LOW], [0, 1 - LOW, 1, LOW]];
const [TOP_LEFT, TOP_RIGHT, BOTTOM_LEFT, BOTTOM_RIGHT]: readonly Place[] = [[0, 0, HALF, LOW], [1 - HALF, 0, HALF, LOW], [0, 1 - LOW, HALF, LOW], [1 - HALF, 1 - LOW, HALF, LOW]];
const THIRD = 0.322;

interface Usual { readonly number: number; readonly type: string; readonly name: string; readonly title?: false | 'vertical_title'; readonly contents?: readonly Place[]; readonly as?: string }
const USUAL: readonly Usual[] = [
  { number: 0, type: 'title', name: 'Title Slide', contents: [ALL], as: 'subtitle' },
  { number: 1, type: 'obj', name: 'Title and Content', contents: [ALL] },
  { number: 3, type: 'twoObj', name: 'Two Content', contents: [LEFT!, RIGHT!] },
  { number: 19, type: 'titleOnly', name: 'Title Only' },
  { number: 20, type: 'blank', name: 'Blank', title: false },
  { number: 32, type: 'objOnly', name: 'Centered Text', title: false, contents: [ALL], as: 'subtitle' },
  { number: 12, type: 'objAndTwoObj', name: 'Content and Two Contents', contents: [LEFT!, TOP_RIGHT!, BOTTOM_RIGHT!] },
  { number: 14, type: 'objOverTx', name: 'Content over Content', contents: [TOP!, BOTTOM!] },
  { number: 15, type: 'twoObjAndObj', name: 'Two Contents and Content', contents: [TOP_LEFT!, BOTTOM_LEFT!, RIGHT!] },
  { number: 16, type: 'twoObjOverTx', name: 'Two Contents over Content', contents: [TOP_LEFT!, TOP_RIGHT!, BOTTOM!] },
  { number: 18, type: 'fourObj', name: 'Four Contents', contents: [TOP_LEFT!, TOP_RIGHT!, BOTTOM_LEFT!, BOTTOM_RIGHT!] },
  { number: 34, type: 'cust', name: 'Six Contents', contents: [0, LOW].flatMap((y) => [0, 1, 2].map((column): Place => [column * ((1 - THIRD) / 2), y && 1 - LOW, THIRD, LOW])) },
  { number: 28, type: 'vertTitleAndTx', name: 'Vertical Title, Vertical Text', title: 'vertical_title', contents: [ALL], as: 'vertical_outline' },
  { number: 29, type: 'vertTx', name: 'Title, Vertical Text', contents: [ALL], as: 'vertical_outline' },
];
const TITLE_PLACE = { 'svg:x': '8%', 'svg:y': '5%', 'svg:width': '84%', 'svg:height': '20%' }; // which has to be said, and is not looked at
const toShare = (value: number): string => `${round(value * 100)}%`;
const elementOf = ({ number, title, contents = [], as = 'outline' }: Usual): XmlElement => xml(PAGE_LAYOUT, { 'style:name': `AL${number}T${number}` }, [
  ...(title === false ? [] : [xml(PLACEHOLDER, { 'presentation:object': title ?? 'title', ...TITLE_PLACE })]),
  ...contents.map(([x, y, width, height]) => xml(PLACEHOLDER, { 'presentation:object': as, 'svg:x': toShare(x), 'svg:y': toShare(y), 'svg:width': toShare(width), 'svg:height': toShare(height) })),
]);
// Every master has the first five: they are what the application offers, whether a slide has them or not.
export const STANDARD: readonly XmlElement[] = USUAL.slice(0, 5).map(elementOf);

const objectsOf = (element: XmlElement): readonly XmlElement[] => [...elements(element, PLACEHOLDER)].filter(({ attributes }) => attributes['presentation:object'] !== 'handout');
const CONTENTS = (kind: Placeholder | undefined): boolean => kind !== undefined && kind.type !== 'title' && kind.type !== 'slideImage' && !isEdge(kind.type);

// The layout for a page that names none: the usual one with such placeholders, or that for a title and content.
export function closest(classes: readonly string[]): XmlElement {
  const wanted = classes.filter((name) => name === 'title' || CONTENTS(entryOf(KINDS, name))).map((name) => (name === 'title' || name === 'subtitle' ? name : 'outline')).join(' ');
  return STANDARD.find((element) => objectsOf(element).map(({ attributes }) => attributes['presentation:object']).join(' ') === wanted) ?? STANDARD[wanted.startsWith('title') ? 1 : 4]!;
}

// The usual one that is most like a layout of another kind.
export function usualFor({ type, shapes }: Layout): XmlElement {
  const count = shapes.filter(({ placeholder }) => CONTENTS(placeholder)).length, hasTitle = shapes.some(({ placeholder }) => placeholder?.type === 'title' || placeholder?.type === 'centeredTitle');
  const found = USUAL.find((usual) => usual.type === type) ?? USUAL.find((usual) => (usual.contents?.length ?? 0) === count && (usual.title !== false) === hasTitle && usual.as === undefined);
  return elementOf(found ?? USUAL[hasTitle ? (count ? 1 : 3) : count ? 5 : 4]!);
}

// ---- layouts ----

// What a master has for the layouts on it.
export interface Ground {
  readonly id: string;
  readonly title?: Frame | undefined;
  readonly contents?: Frame | undefined;
  readonly edges: readonly Edge[];
  readonly looks: Readonly<Partial<Record<Placeholder['type'], { readonly listStyle?: ListStyle; readonly body?: TextBody }>>>; // of placeholders the master has none of
}

// What tells layouts apart, apart from their names: LibreOffice makes a new name for each kind of page that has one.
export function signature(element: XmlElement): string {
  const isOwn = !NUMBERED.test(element.attributes['style:name'] ?? '');
  return JSON.stringify([isOwn && element.attributes['style:display-name'], ...places(element, isOwn).map(({ object, place }) => [object, ...(place ?? []).map((value) => Math.round(value * (isOwn ? 1 : 100)))])]);
}

// Placeholders with their places: shares of what they all take up, but for those of other programs.
function places(element: XmlElement, isOwn: boolean): { readonly object: string; readonly place: readonly [number, number, number, number] | undefined }[] {
  const found = objectsOf(element).map(({ attributes }) => {
    const all = ['svg:x', 'svg:y', 'svg:width', 'svg:height'].map((name) => (isOwn ? length(entryOf(attributes, name)) : length(entryOf(attributes, name)) ?? percent(entryOf(attributes, name))));
    return { object: attributes['presentation:object'] ?? '', place: all.every((value) => value !== undefined) ? all as unknown as readonly [number, number, number, number] : undefined };
  });
  if (isOwn) return found;
  const contents = found.filter(({ object, place }) => place && CONTENTS(entryOf(KINDS, object))).map(({ place }) => place!);
  const [left, top, right, bottom] = [Math.min(...contents.map(([x]) => x)), Math.min(...contents.map(([, y]) => y)), Math.max(...contents.map(([x, , width]) => x + width)), Math.max(...contents.map(([, y, , height]) => y + height))];
  return found.map(({ object, place }) => {
    if (!place || !CONTENTS(entryOf(KINDS, object))) return { object, place: undefined };
    const [x, y, width, height] = place, [across, down] = [right - left || 1, bottom - top || 1];
    return { object, place: [(x - left) / across, (y - top) / down, width / across || 1, height / down || 1] };
  });
}

// The layout that an element makes on a master. It is known by it when the file is written.
export function arrange(element: XmlElement, ground: Ground): Layout {
  const { attributes } = element, numbered = NUMBERED.exec(attributes['style:name'] ?? ''), isOwn = !numbered;
  // A notes layout can be assigned to a slide. Neither the page image nor
  // the speaker's notes is a content placeholder on the slide.
  const all = places(element, isOwn).filter(({ object }) => object !== 'notes' && object !== 'page');
  const shapes: Shape[] = [], count = all.filter(({ object }) => CONTENTS(entryOf(KINDS, object))).length;
  let index = 0;
  const add = (placeholder: Placeholder, frame?: Frame): void => {
    const look = ground.looks[placeholder.type];
    shapes.push({ type: 'shape', id: String(shapes.length + 2), name: `${NAMES[placeholder.type] ?? 'Placeholder'} ${shapes.length + 1}`, placeholder, ...(frame && { frame }), body: { ...look?.body }, ...(look?.listStyle && { listStyle: look.listStyle }) });
  };
  for (const { object, place } of all) {
    const kind = entryOf(KINDS, object);
    if (!kind || isEdge(kind.type)) continue;
    const isTitle = kind.type === 'title', own = isOwn && place ? { x: place[0], y: place[1], width: place[2], height: place[3] } : undefined;
    const behind = isTitle ? ground.title : ground.contents;
    const within = !isOwn && place && behind && count > 1 ? { x: round(behind.x + place[0] * behind.width), y: round(behind.y + place[1] * behind.height), width: round(place[2] * behind.width), height: round(place[3] * behind.height) } : undefined;
    add(isTitle ? kind : { ...kind, index: ++index }, own ?? within);
  }
  for (const edge of ground.edges) if (edge !== 'header') add({ type: edge, index: EDGES[edge] });
  // Older saves here used AL<n>T0 for every type. A title slide has a subtitle.
  const type = numbered?.[2] === '0' && numbered[1] && !all.some(({ object }) => object === 'subtitle') ? numbered[1] : numbered?.[2];
  const usual = USUAL.find(({ number }) => number === Number(type));
  return { master: ground.id, type: usual?.type ?? typeOf(all.map(({ object }) => object)), name: attributes['style:display-name'] ?? usual?.name ?? 'Other', shapes };
}
const NAMES: Readonly<Partial<Record<Placeholder['type'], string>>> = {
  title: 'Title', subtitle: 'Subtitle', body: 'Text Placeholder', object: 'Content Placeholder', picture: 'Picture Placeholder', chart: 'Chart Placeholder', table: 'Table Placeholder', diagram: 'Diagram Placeholder',
  date: 'Date Placeholder', footer: 'Footer Placeholder', slideNumber: 'Slide Number Placeholder',
};
const typeOf = (objects: readonly string[]): string => {
  const contents = objects.filter((object) => CONTENTS(entryOf(KINDS, object))), hasTitle = objects.some((object) => entryOf(KINDS, object)?.type === 'title');
  if (!contents.length) return hasTitle ? 'titleOnly' : 'blank';
  if (contents.length === 1) return contents[0] === 'subtitle' && hasTitle ? 'title' : hasTitle ? 'obj' : 'objOnly';
  return contents.length === 2 && hasTitle ? 'twoObj' : 'cust';
};
