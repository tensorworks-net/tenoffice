// What shapes are to one another without being in a group: containers and what is in them, lists, which are containers that
// keep theirs in a row, and callouts with what they are about. What a shape is stands in its cell User.msvStructureType, and
// with whom in its cell Relationships: `SUM(DEPENDSON(4,Sheet.3!SheetRef()))` is one that the container 3 has in it. Both sides
// say it. Here it is the one in the container who is asked, for that one is what people move in and out; the other side only
// gives the order.
import { entryOf } from '../../core/entries.ts';
import { parseFormula, placeOf } from '../formula/parse.ts';
import type { Cell } from '../model.ts';
import type { PageSheets, SheetView } from './sheets.ts';

export type Structure = 'container' | 'list' | 'callout' | 'heading';
export const RELATION = { members: 1, items: 2, callouts: 3, containers: 4, list: 5, target: 6 } as const;
export type Relations = ReadonlyMap<number, readonly string[]>; // ids by what they are to the shape

const STRUCTURES: Readonly<Record<string, Structure>> = { container: 'container', list: 'list', callout: 'callout', heading: 'heading' };
export const userCell = (row: string) => placeOf('Value', 'User', row);
const TYPE = userCell('msvStructureType');

export const structureOf = (view: SheetView): Structure | undefined => (view.shape && view.hasRow('User', 'msvStructureType') ? entryOf(STRUCTURES, view.string(TYPE).toLowerCase()) : undefined);
export const isContainer = (view: SheetView): boolean => { const structure = structureOf(view); return structure === 'container' || structure === 'list'; };

const NONE: Relations = new Map(), parsed = new WeakMap<Cell, Relations>();
// `named` finds the number of a shape that is called by its name.
export function relationsIn(cell: Cell | undefined, named?: (name: string) => string | undefined): Relations {
  if (!cell?.formula) return NONE;
  let known = parsed.get(cell);
  if (known) return known;
  const all = new Map<number, string[]>(), sum = parseFormula(cell.formula);
  for (const part of sum.kind === 'call' ? (sum.name === 'SUM' ? sum.arguments : [sum]) : []) {
    const [kind, ...others] = part?.kind === 'call' && part.name === 'DEPENDSON' ? part.arguments : [];
    if (kind?.kind !== 'value' || typeof kind.value !== 'number') continue;
    const ids = all.get(kind.value) ?? [];
    all.set(kind.value, ids);
    for (const other of others) {
      const name = other?.kind === 'call' ? other.sheet?.shape : undefined, id = name === undefined ? undefined : /^sheet\.(\d+)$/i.exec(name)?.[1] ?? named?.(name);
      if (id !== undefined && !ids.includes(id)) ids.push(id);
    }
  }
  parsed.set(cell, known = all);
  return known;
}
// Only what the shape says itself: in a master it is about shapes there.
export const relationsOf = (view: SheetView): Relations => relationsIn(entryOf(view.sheet.cells, 'Relationships'), (name) => view.page.named(name)?.id);

export function relationsFormula(relations: Relations): string | undefined {
  const parts = [...relations].flatMap(([kind, ids]) => (ids.length ? [`DEPENDSON(${kind},${ids.map((id) => `Sheet.${id}!SheetRef()`).join(',')})`] : []));
  return parts.length ? `SUM(${parts.join(',')})` : undefined;
}

// ---- who is with whom on a page ----

export interface Standing {
  readonly members: ReadonlyMap<string, readonly SheetView[]>; // of containers, and of lists the items in their order before others
  readonly items: ReadonlyMap<string, readonly SheetView[]>;
  readonly callouts: ReadonlyMap<string, readonly SheetView[]>;
}

const standings = new WeakMap<PageSheets, Standing>(), NOBODY: Standing = { members: new Map(), items: new Map(), callouts: new Map() };
export function standingOn(page: PageSheets): Standing {
  let known = standings.get(page);
  if (known) return known;
  const members = new Map<string, SheetView[]>(), items = new Map<string, SheetView[]>(), callouts = new Map<string, SheetView[]>();
  const add = (all: Map<string, SheetView[]>, id: string, view: SheetView): void => { const other = page.get(id), list = all.get(id); if (!other || other === view || list?.includes(view)) return; if (list) list.push(view); else all.set(id, [view]); };
  for (const view of page.all()) {
    const relations = relationsOf(view);
    if (relations === NONE) continue;
    for (const id of relations.get(RELATION.list) ?? []) add(items, id, view);
    for (const id of relations.get(RELATION.target) ?? []) add(callouts, id, view);
    for (const id of [...relations.get(RELATION.list) ?? [], ...relations.get(RELATION.containers) ?? []]) add(members, id, view);
  }
  for (const [all, kinds] of [[items, [RELATION.items]], [members, [RELATION.items, RELATION.members]], [callouts, [RELATION.callouts]]] as const) {
    for (const [id, list] of all) { const order = kinds.flatMap((kind) => relationsOf(page.get(id)!).get(kind) ?? []), rank = ({ id: one }: SheetView): number => { const at = order.indexOf(one); return at < 0 ? order.length : at; }; list.sort((a, b) => rank(a) - rank(b)); }
  }
  standings.set(page, known = members.size || callouts.size ? { members, items, callouts } : NOBODY);
  return known;
}

// ---- asked about one shape ----

// What is in a container. In a list those that it keeps in a row are first, in their order.
export const membersOf = (view: SheetView): readonly SheetView[] => standingOn(view.page).members.get(view.id) ?? [];
export const itemsOf = (view: SheetView): readonly SheetView[] => standingOn(view.page).items.get(view.id) ?? [];
export const calloutsOf = (view: SheetView): readonly SheetView[] => standingOn(view.page).callouts.get(view.id) ?? [];

const others = (view: SheetView, ...kinds: number[]): SheetView[] => { const relations = relationsOf(view); return [...new Set(kinds.flatMap((kind) => relations.get(kind) ?? []))].flatMap((id) => { const other = view.page.get(id); return other && other !== view ? [other] : []; }); };
export const listOf = (view: SheetView): SheetView | undefined => others(view, RELATION.list)[0];
export const targetOf = (view: SheetView): SheetView | undefined => others(view, RELATION.target)[0];
// The containers that a shape is in, that of a list as well, the one in front first. What these are in is for them to say.
export function containersOf(view: SheetView): SheetView[] {
  const all = others(view, RELATION.list, RELATION.containers);
  if (all.length < 2) return all;          // it is asked of every shape, and most are in one or none
  const order = [...view.page.all()];
  return all.sort((a, b) => order.indexOf(b) - order.indexOf(a));
}

// All that goes where a shape goes: what is in it, if it is a container, what is in that, and the callouts of all of these.
export function alongWith(views: Iterable<SheetView>): SheetView[] {
  const all = new Set<SheetView>(views), given = new Set(all);
  for (const view of all) { // it grows as this goes on
    for (const one of membersOf(view)) all.add(one);
    for (const one of calloutsOf(view)) all.add(one);
  }
  return [...all].filter((view) => !given.has(view));
}

export const categoriesIn = (view: SheetView, row: string): string[] => view.string(userCell(row)).split(';').map((one) => one.trim()).filter((one) => one !== '' && one !== '0');
export const hasCategory = (view: SheetView, category: string): boolean => categoriesIn(view, 'msvShapeCategories').some((one) => one.toLowerCase() === category.trim().toLowerCase());
