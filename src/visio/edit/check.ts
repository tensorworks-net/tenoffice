// What holds in every drawing, and how to make it so again. Commands keep to it; what several people did at once may not
// add up to it, nor do all files.
import type { Op, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { edited, textProblems } from '../../core/text/edit/index.ts';
import { newPage } from '../blank.ts';
import type { Contents, DrawingComment, VisioDocument, VisioPage, VisioShape } from '../model.ts';
import { freeName } from './carry.ts';
import { placeIn } from './context.ts';
import { dropComments, everyShape, letGo, renumbered } from './refs.ts';

function twice(ids: readonly string[]): string[] {
  const seen = new Set<string>(), duplicates: string[] = [];
  for (const id of ids) { if (seen.has(id)) duplicates.push(id); else seen.add(id); }
  return duplicates;
}

function byId<T extends { readonly id: string }>(items: readonly T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) if (!map.has(item.id)) map.set(item.id, item);
  return map;
}

// The limit used when drawing backgrounds cannot tell whether a long chain eventually loops.
// Follow each chain once and break just one link in each cycle.
function* backgrounds(pages: readonly VisioPage[], fixing = false): Generator<[number, string]> {
  if (!pages.some(({ behind }) => behind !== undefined)) return;
  const all = byId(pages), checked = new Set<VisioPage>(), circular = new Set<VisioPage>();
  for (const first of pages) {
    if (checked.has(first)) continue;
    const path = new Set<VisioPage>();
    let page: VisioPage | undefined = first;
    while (page && !checked.has(page)) {
      checked.add(page);
      path.add(page);
      page = page.behind === undefined ? undefined : all.get(page.behind);
      if (!page?.background) break;
    }
    if (page?.background && path.has(page)) {
      let at = page;
      do { circular.add(at); at = all.get(at.behind!)!; } while (at !== page);
    }
  }
  for (const [i, page] of pages.entries()) {
    const { name, behind } = page;
    if (behind === undefined) continue;
    if (!all.get(behind)?.background) yield [i, `${name} has the page ${behind} behind it, which is no background`];
    else if (circular.has(page)) yield [i, `${name} lies behind itself`];
    if (fixing && circular.has(page)) {
      let at = page;
      do { circular.delete(at); at = all.get(at.behind!)!; } while (at !== page);
    }
  }
}

function* contentsOf({ pages, masters }: VisioDocument): Generator<{ readonly path: Path; readonly contents: Contents }> {
  for (const [i, contents] of pages.entries()) yield { path: ['pages', i], contents };
  for (const [i, contents] of masters.entries()) yield { path: ['masters', i], contents };
}

// A library of masters may have no pages. After a merge the starting drawing tells us whether
// there must be a foreground page: two people can each have deleted the other's last page.
const needsPage = (drawing: VisioDocument, start?: VisioDocument): boolean =>
  !drawing.pages.length && !drawing.masters.length || !!start?.pages.some((page) => !page.background) && !drawing.pages.some((page) => !page.background);

export function* validate(drawing: VisioDocument, start?: VisioDocument): Generator<string> {
  const { pages, masters, styles, comments = [] } = drawing;
  if (needsPage(drawing, start)) yield pages.length ? 'there is no foreground page' : 'there is no page';
  for (const [what, list] of [['pages', pages], ['masters', masters], ['styles', styles]] as const) for (const id of twice(list.map((one) => one.id))) yield `two ${what} have the id ${id}`;
  for (const [, fault] of backgrounds(pages)) yield fault;
  for (const { path, contents } of contentsOf(drawing)) for (const fault of faultsIn(contents)) yield `${path.join('/')}: ${fault}`;
  for (const id of twice(comments.map((one) => one.id))) yield `two comments have the id ${id}`;
  if (comments.length) {
    const places = byId(pages), threads = byId(comments);
    for (const one of comments) {
      if (!present(places, one)) yield `the comment ${one.id} is about something that is not there`;
      else if (!answered(threads, one)) yield `the comment ${one.id} answers none`;
    }
  }
  // Only shapes have rich text. Walking the entire ShapeSheet of each master dwarfs the cost of checking it.
  for (const { path, contents } of contentsOf(drawing)) {
    for (const { text, id } of everyShape(contents.shapes)) if (text) {
      for (const { message } of textProblems(text)) yield `${[...path, ...placeIn(contents, id)!, 'text'].join('/')}: ${message}`;
    }
  }
}

function present(pages: ReadonlyMap<string, VisioPage>, { page, shape }: DrawingComment): boolean {
  const contents = pages.get(page);
  return !!contents && (shape === undefined || !!placeIn(contents, shape));
}

function answered(threads: ReadonlyMap<string, DrawingComment>, { parent }: DrawingComment): boolean {
  if (parent === undefined) return true;
  const first = threads.get(parent);
  return !!first && first.parent === undefined;
}

const known = new WeakMap<Contents, readonly string[]>();
function faultsIn(contents: Contents): readonly string[] {
  let faults = known.get(contents);
  if (faults) return faults;
  const ids = Array.from(everyShape(contents.shapes), ({ id }) => id), there = new Set(ids);
  faults = [
    ...(there.size < ids.length ? twice(ids).map((id) => `two shapes have the id ${id}`) : []), ...ids.filter((id) => !/^\d+$/.test(id)).map((id) => `${id} is no number for a shape`),
    ...(contents.connects ?? []).filter(({ from, to }) => !there.has(from) || !there.has(to)).map(({ from, to }) => `${from} is glued to ${to}, and one of them is not there`),
    ...[...everyShape(contents.shapes)].filter(({ type, shapes, master, masterShape }) => type === 'group' && !shapes?.length && master === undefined && masterShape === undefined).map(({ id }) => `the group ${id} is empty`),
  ];
  known.set(contents, faults);
  return faults;
}

// Operations that make a drawing keep to all of the above. They follow from the drawing alone.
export function repair(drawing: VisioDocument, start?: VisioDocument): readonly Op[] {
  if (validate(drawing, start).next().done) return [];
  const draft = new Draft(drawing);
  for (const list of ['pages', 'masters', 'styles'] as const) repairNumbers(draft, list);
  if (needsPage(drawing, start)) {
    const { pages, comments } = draft.document, used = new Set([...pages, ...(start?.pages ?? [])].map(({ id }) => id));
    for (const comment of comments ?? []) used.add(comment.page);
    let id = 0;
    while (used.has(String(id))) id++;
    draft.insert(['pages'], 0, [newPage(String(id), freeName(pages, 'Page-1'))]);
  }
  for (const [i] of backgrounds(draft.document.pages, true)) draft.set(['pages', i, 'behind'], undefined);
  for (const { path } of contentsOf(draft.document)) {
    repairContents(draft, path);
    const contents = draft.get<Contents>(path)!;
    for (const { text, id } of everyShape(contents.shapes)) if (text) {
      const fixes = [...textProblems(text)].flatMap(({ fix }) => fix);
      if (fixes.length) draft.add(edited([...path, ...placeIn(contents, id)!, 'text'], fixes));
    }
  }
  repairComments(draft);
  return draft.ops;
}

function numbersFor(items: Iterable<{ readonly id: string }>): () => string {
  const used = new Set<string>();
  let last = 0;
  for (const { id } of items) {
    const n = Number(id);
    if (Number.isSafeInteger(n) && n > last) last = n;
    used.add(id);
  }
  return () => {
    do { last = last === Number.MAX_SAFE_INTEGER ? 1 : last + 1; } while (used.has(String(last)));
    return String(last);
  };
}

function repairNumbers(draft: Draft<VisioDocument>, list: 'pages' | 'masters' | 'styles' | 'comments'): void {
  const items = draft.document[list] ?? [], seen = new Set<string>();
  let next: (() => string) | undefined;
  for (const [i, { id }] of items.entries()) {
    if (seen.has(id)) draft.set([list, i, 'id'], (next ??= numbersFor(items))());
    else seen.add(id);
  }
}

// Those about what is gone go as well. An answer to one that is gone stands by itself.
function repairComments(draft: Draft<VisioDocument>): void {
  if (!draft.document.comments?.length) return;
  const places = byId(draft.document.pages);
  dropComments(draft, (one) => !present(places, one));
  repairNumbers(draft, 'comments');
  const comments = draft.document.comments ?? [], threads = byId(comments);
  for (const [i, one] of comments.entries()) if (!answered(threads, one)) {
    draft.set(['comments', i, 'parent'], undefined);
    threads.set(one.id, draft.get<DrawingComment>(['comments', i])!);
  }
}

function repairContents(draft: Draft<VisioDocument>, path: Path): void {
  const read = (): Contents => draft.get<Contents>(path)!;
  if (!faultsIn(read()).length) return;
  // The first keeps its number, for it is that one that is found by it
  const seen = new Set<string>(), next = numbersFor(everyShape(read().shapes));
  const number = (shapes: readonly VisioShape[], list: Path): void => {
    for (const [i, original] of shapes.entries()) {
      let shape = original;
      if (seen.has(shape.id) || !/^\d+$/.test(shape.id)) {
        const ids = new Map<string, string>();
        for (const { id } of everyShape([shape])) if (!ids.has(id)) ids.set(id, next());
        shape = renumbered(shape, ids, true);
        draft.remove(list, i);
        draft.insert(list, i, [shape]);
      }
      seen.add(shape.id);
      if (shape.shapes) number(shape.shapes, [...list, i, 'shapes']);
    }
  };
  number(read().shapes, [...path, 'shapes']);
  // Work from the inside out. Losing the last member can make the enclosing group empty too.
  const gone = new Set<string>();
  function prune(shapes: readonly VisioShape[], list: Path): number {
    let left = shapes.length, empty = 0;
    for (let i = shapes.length - 1; i >= 0; i--) {
      const shape = shapes[i]!, count = shape.shapes?.length ? prune(shape.shapes, [...list, i, 'shapes']) : 0;
      if (shape.type === 'group' && !count && shape.master === undefined && shape.masterShape === undefined) {
        if (!shape.text) { gone.add(shape.id); left--; empty++; continue; }
        draft.set([...list, i, 'type'], 'shape');
      }
      if (empty) { draft.remove(list, i + 1, empty); empty = 0; }
    }
    if (empty) draft.remove(list, 0, empty);
    return left;
  }
  prune(read().shapes, [...path, 'shapes']);
  const there = new Set(Array.from(everyShape(read().shapes), ({ id }) => id));
  for (const { from, to } of read().connects ?? []) {
    if (!there.has(from)) gone.add(from);
    if (!there.has(to)) gone.add(to);
  }
  if (gone.size) letGo(draft, path, gone);
}
