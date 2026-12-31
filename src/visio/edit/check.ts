// What holds in every drawing, and how to make it so again. Commands keep to it; what several people did at once may not
// add up to it, nor do all files.
import type { Op, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { edited, textProblems, textsIn } from '../../core/text/edit/index.ts';
import { newPage } from '../blank.ts';
import type { Contents, DrawingComment, VisioDocument, VisioShape } from '../model.ts';
import { pagesBehind } from '../resolve/pages.ts';
import { freeName } from './carry.ts';
import { placeIn } from './context.ts';
import { dropComments, everyShape, letGo, renumbered } from './refs.ts';

const twice = (ids: readonly string[]): string[] => ids.filter((id, i) => ids.indexOf(id) !== i);
const isRound = (drawing: VisioDocument, index: number): boolean => { const page = drawing.pages[index]!; return pagesBehind(drawing, page).some(({ behind }) => behind === page.id) || page.behind === page.id; };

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
  for (const [i, { name, behind }] of pages.entries()) {
    if (behind !== undefined && !pages.some(({ id, background }) => id === behind && background)) yield `${name} has the page ${behind} behind it, which is no background`;
    if (isRound(drawing, i)) yield `${name} lies behind itself`;
  }
  for (const { path, contents } of contentsOf(drawing)) for (const fault of faultsIn(contents)) yield `${path.join('/')}: ${fault}`;
  for (const id of twice(comments.map((one) => one.id))) yield `two comments have the id ${id}`;
  for (const one of comments) { const fault = faultOf(drawing, one); if (fault) yield `the comment ${one.id} ${fault}`; }
  for (const { path, text } of textsIn({ pages, masters })) for (const { message } of textProblems(text)) yield `${path.join('/')}: ${message}`;
}

function faultOf({ pages, comments = [] }: VisioDocument, { page, shape, parent }: DrawingComment): string | undefined {
  const contents = pages.find(({ id }) => id === page);
  if (!contents || (shape !== undefined && !placeIn(contents, shape))) return 'is about something that is not there';
  return parent !== undefined && comments.find(({ id }) => id === parent)?.parent !== undefined || (parent !== undefined && !comments.some(({ id }) => id === parent)) ? 'answers none' : undefined;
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
  for (const list of ['pages', 'masters', 'styles'] as const) {
    const ids = draft.document[list].map(({ id }) => id);
    for (const [i, id] of ids.entries()) if (ids.indexOf(id) !== i) draft.set([list, i, 'id'], String(Math.max(...draft.document[list].map((one) => Number(one.id) || 0)) + 1));
  }
  if (needsPage(drawing, start)) {
    const { pages, comments } = draft.document, used = new Set([...pages, ...start?.pages ?? []].map(({ id }) => id));
    for (const comment of comments ?? []) used.add(comment.page);
    let id = 0;
    while (used.has(String(id))) id++;
    draft.insert(['pages'], 0, [newPage(String(id), freeName(pages, 'Page-1'))]);
  }
  for (const [i, { behind }] of draft.document.pages.entries()) if (behind !== undefined && (!draft.document.pages.some(({ id, background }) => id === behind && background) || isRound(draft.document, i))) draft.set(['pages', i, 'behind'], undefined);
  for (const { path } of [...contentsOf(draft.document)]) repairContents(draft, path);
  for (const { path, text } of textsIn({ pages: draft.document.pages, masters: draft.document.masters })) for (const op of edited(path, [...textProblems(text)].flatMap(({ fix }) => fix))) draft.add(op);
  repairComments(draft);
  return draft.ops;
}

// Those about what is gone go as well. An answer to one that is gone stands by itself.
function repairComments(draft: Draft<VisioDocument>): void {
  const about = ({ page, shape }: DrawingComment): boolean => faultOf(draft.document, { id: '', page, author: '', text: '', ...(shape !== undefined && { shape }) }) !== undefined;
  dropComments(draft, about);
  const ids = (draft.document.comments ?? []).map(({ id }) => id);
  for (const [i, id] of ids.entries()) if (ids.indexOf(id) !== i) draft.set(['comments', i, 'id'], String(Math.max(...(draft.document.comments ?? []).map((one) => Number(one.id) || 0)) + 1));
  for (const [i, one] of (draft.document.comments ?? []).entries()) if (faultOf(draft.document, one)) draft.set(['comments', i, 'parent'], undefined);
}

function repairContents(draft: Draft<VisioDocument>, path: Path): void {
  const read = (): Contents => draft.get<Contents>(path)!;
  if (!faultsIn(read()).length) return;
  // The first keeps its number, for it is that one that is found by it
  const seen = new Set<string>();
  let last = Math.max(0, ...Array.from(everyShape(read().shapes), ({ id }) => Number(id) || 0));
  const number = (shapes: readonly VisioShape[], list: Path): void => {
    for (const [i, shape] of shapes.entries()) {
      if (seen.has(shape.id) || !/^\d+$/.test(shape.id)) { const ids = new Map(Array.from(everyShape([shape]), ({ id }) => [id, String(++last)])); draft.remove(list, i); draft.insert(list, i, [renumbered(shape, ids, true)]); for (const id of ids.values()) seen.add(id); continue; }
      seen.add(shape.id);
      if (shape.shapes) number(shape.shapes, [...list, i, 'shapes']);
    }
  };
  number(read().shapes, [...path, 'shapes']);
  for (;;) {
    const empty = [...everyShape(read().shapes)].find(({ type, shapes, master, masterShape, text }) => type === 'group' && !shapes?.length && master === undefined && masterShape === undefined && !text), place = empty && placeIn(read(), empty.id);
    if (!place) break;
    draft.remove([...path, ...place.slice(0, -1)], place.at(-1) as number);
  }
  for (const { id, type, shapes, master, masterShape } of [...everyShape(read().shapes)]) if (type === 'group' && !shapes?.length && master === undefined && masterShape === undefined) draft.set([...path, ...placeIn(read(), id)!, 'type'], 'shape');
  const there = new Set(Array.from(everyShape(read().shapes), ({ id }) => id)), gone = (read().connects ?? []).flatMap(({ from, to }) => [from, to]).filter((id) => !there.has(id));
  if (gone.length) letGo(draft, path, new Set(gone));
}
