// What holds in every presentation, and how to make it so again. Commands keep to it; what several people did at once may
// not add up to it, nor do all files.
import { faultsOfChart, repairChart } from '../../core/chart/edit/check.ts';
import { faultsOfDiagram, repairDiagram } from '../../core/drawing/edit/diagram/check.ts';
import { Draft, everyDrawing, faultsOf, repairTable } from '../../core/drawing/edit/index.ts';
import type { Chart } from '../../core/chart/model.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { withEditedCharts } from '../../core/drawing/object-charts.ts';
import type { Op, Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { edited, textProblems, textsIn } from '../../core/text/edit/index.ts';
import { blankPresentation } from '../blank.ts';
import type { Presentation, SlideBase, SlideComment } from '../model.ts';
import { isEmptyPlaceholder } from '../resolve/index.ts';
import { threadsOf } from '../resolve/threads.ts';
import { faultsOfTiming, idsIn, repairTiming } from './timing-check.ts';
import { mapUses } from './carry.ts';
import { follow } from './sections.ts';

type AnySheet = SlideBase & { readonly comments?: readonly SlideComment[] };

function* sheetsOf({ slides, layouts, masters, notesMaster, handoutMaster }: Presentation): Generator<{ readonly path: Path; readonly sheet: AnySheet }> {
  for (const [i, slide] of slides.entries()) {
    yield { path: ['slides', i], sheet: slide };
    if (slide.notes) yield { path: ['slides', i, 'notes'], sheet: slide.notes };
  }
  for (const [id, sheet] of Object.entries(layouts)) yield { path: ['layouts', id], sheet };
  for (const [id, sheet] of Object.entries(masters)) yield { path: ['masters', id], sheet };
  if (notesMaster) yield { path: ['notesMaster'], sheet: notesMaster };
  if (handoutMaster) yield { path: ['handoutMaster'], sheet: handoutMaster };
}

function twice<T>(items: Iterable<T>): T[] {
  const seen = new Set<T>(), found: T[] = [];
  for (const item of items) { if (seen.has(item)) found.push(item); seen.add(item); }
  return found;
}

// The chart that an embedded object shows is left as it is until somebody edits it: put right, it would no longer be what the object says.
const chartOf = (drawing: Drawing): Chart | undefined => (drawing.type === 'chart' || (drawing.type === 'object' && withEditedCharts(drawing) !== drawing) ? drawing.chart : undefined);

// Which place an empty placeholder keeps free.
const placeOf = (drawing: Drawing): string | undefined => (isEmptyPlaceholder(drawing) ? `${drawing.placeholder.type} ${drawing.placeholder.index ?? 0}` : undefined);

// ---- what is wrong ----

export function* validate(presentation: Presentation): Generator<string> {
  const { slides, layouts, masters, masterOrder, themes, sections, customShows = [], commentAuthors = {}, media } = presentation, ids = slides.map(({ id }) => id), known = new Set(ids);
  for (const id of twice(ids)) yield `two slides have the id ${id}`;
  for (const { id, layout } of slides) if (!entryOf(layouts, layout)) yield `slide ${id} stands on the layout ${layout}, which is not there`;
  const listed = new Map(Object.entries(masters).map(([id, master]) => [id, new Set(master.layouts)]));
  for (const [id, { master }] of Object.entries(layouts)) if (!listed.get(master)?.has(id)) yield `the layout ${id} is of the master ${master}, which does not have it`;
  for (const [id, master] of Object.entries(masters)) {
    if (!entryOf(themes, master.theme)) yield `the master ${id} has no theme`;
    if (listed.get(id)!.size !== master.layouts.length || master.layouts.some((layout) => entryOf(layouts, layout)?.master !== id)) yield `the master ${id} lists other layouts than it has`;
  }
  if (twice(masterOrder).length || masterOrder.length !== Object.keys(masters).length || masterOrder.some((id) => !entryOf(masters, id))) yield 'the order of the masters is not of those there are';
  if (sections?.length) {
    const order = sections.flatMap((section) => section.slides);
    if (order.length !== ids.length || order.some((id, i) => id !== ids[i])) yield 'the sections have other slides, or in another order';
  }
  for (const show of customShows) if (show.slides.some((id) => !known.has(id))) yield `the show ${show.name} has a slide that is not there`;
  for (const { path, sheet } of sheetsOf(presentation)) for (const fault of faultsOfSheet(sheet, commentAuthors)) yield `${path.join('/')}: ${fault}`;
  for (const { path, text } of textsIn({ ...presentation, media: {} })) for (const { message } of textProblems(text)) yield `${path.join('/')}: ${message}`;
  const missing = new Set<string>();
  mapUses({ ...presentation, media: {} }, { media: (id) => { if (!entryOf(media, id)) missing.add(id); return id; } });
  for (const id of missing) yield `the file ${id} is not there`;
}

function* faultsOfSheet({ shapes, timing, comments = [] }: AnySheet, authors: Presentation['commentAuthors'] = {}): Generator<string> {
  const ids = new Set<string>();
  for (const { id } of everyDrawing(shapes)) {
    if (ids.has(id)) yield `two shapes have the id ${id}`;
    ids.add(id);
  }
  if (twice(shapes.map(placeOf).filter((place) => place !== undefined)).length) yield 'two empty placeholders are for the same';
  for (const drawing of everyDrawing(shapes)) {
    const { id, frame } = drawing;
    if (frame && !([frame.x, frame.y, frame.width, frame.height, frame.rotation ?? 0].every(Number.isFinite) && frame.width >= 0 && frame.height >= 0)) yield `the shape ${id} has the frame ${JSON.stringify(frame)}`;
    if (drawing.type === 'group' && !drawing.children.length) yield `the group ${id} is empty`;
    if (drawing.type === 'table') for (const fault of faultsOf(drawing.table)) yield `the table ${id} ${fault}`;
    const chart = chartOf(drawing);
    if (chart) for (const fault of faultsOfChart(chart)) yield `the chart ${id} ${fault}`;
    if (drawing.type === 'diagram') for (const fault of faultsOfDiagram(drawing)) yield `the diagram ${id} ${fault}`;
    if (drawing.type === 'shape') for (const end of ends(drawing)) if (!ids.has(drawing.connector![end]!.shape)) yield `the connector ${id} joins a shape that is not there`;
  }
  if (timing) yield* faultsOfTiming(timing, ids);
  if (!comments.length) return;
  const { first, head } = threadsOf(comments);
  for (const id of twice(comments.map((comment) => comment.id))) yield `two comments have the id ${id}`;
  for (const [i, { id, author, parent, shape }] of comments.entries()) {
    if (!entryOf(authors, author)) yield `the comment ${id} has no author`;
    if (parent !== undefined && !first.has(parent)) yield `the comment ${id} answers one that is not there`;
    else if (parent !== undefined && first.get(id) === i && head.get(id) === id) yield `the comment ${id} answers itself in a loop`;
    if (shape !== undefined && !ids.has(shape)) yield `the comment ${id} is about a shape that is not there`;
  }
}
const ends = ({ connector }: Extract<Drawing, { type: 'shape' }>): ('start' | 'end')[] => (['start', 'end'] as const).filter((end) => connector?.[end]);

// ---- putting it right ----

// Operations that make a presentation keep to all of the above, but for files that are not there: nothing brings those back,
// and they are painted and written as missing. They follow from the presentation alone.
export function repair(presentation: Presentation): readonly Op[] {
  if (validate(presentation).next().done) return [];
  const draft = new Draft(presentation);
  repairDesign(draft);
  const seen = new Set<string>(), duplicates: number[] = [];
  for (const [i, { id }] of presentation.slides.entries()) {
    if (seen.has(id)) duplicates.push(i);
    seen.add(id);
  }
  if (duplicates.length) {
    const next = numbers(seen, 256);
    for (const i of duplicates.reverse()) draft.set(['slides', i, 'id'], next());
  }
  for (const { path } of [...sheetsOf(draft.document)]) repairSheet(draft, path);
  for (const { path, text } of textsIn({ ...draft.document, media: {} })) for (const op of edited(path, [...textProblems(text)].flatMap(({ fix }) => fix))) draft.add(op);
  follow(draft);
  return draft.ops;
}

// Count on from the largest number in the file. An imported id need not be a number, or even fit in one.
function numbers(ids: ReadonlySet<string>, from = 2): () => string {
  const limit = 2 ** 31;
  let last = from - 1;
  for (const id of ids) {
    const value = Number(id);
    if (Number.isInteger(value) && value < limit && value > last) last = value;
  }
  return () => {
    do { if (++last === limit) last = from; } while (ids.has(String(last)));
    return String(last);
  };
}

// Slides that have nothing left to stand on, for the last layout is gone, layouts without any master, or masters that have no
// theme get what is in a new presentation.
function supplyDesign(draft: Draft<Presentation>): void {
  const { slides, layouts, masters, themes, width, height } = draft.document;
  const [own] = Object.keys(masters), needsLayouts = slides.length > 0 && !Object.keys(layouts).length, needsMasters = own === undefined && (slides.length > 0 || Object.keys(layouts).length > 0), needsTheme = !Object.keys(themes).length;
  if (!needsLayouts && !needsMasters && !needsTheme) return;
  const blank = blankPresentation({ width, height });
  if (needsTheme) draft.patch(['themes'], blank.themes);
  if (needsMasters) draft.patch(['masters'], blank.masters);
  if (needsLayouts) for (const [id, layout] of Object.entries(blank.layouts)) draft.set(['layouts', id], own === undefined ? layout : { ...layout, master: own });
}

function repairDesign(draft: Draft<Presentation>): void {
  supplyDesign(draft);
  const { masters, themes } = draft.document, theme = Object.keys(themes)[0];
  const place = (list: Path, wanted: (id: string) => boolean): Set<string> => {
    const all = draft.get<readonly string[]>(list)!, seen = new Set<string>(), gone: number[] = [];
    for (const [i, id] of all.entries()) {
      if (!wanted(id) || seen.has(id)) gone.push(i);
      else seen.add(id);
    }
    for (const i of gone.reverse()) draft.remove(list, i);
    return seen;
  };
  const order = place(['masterOrder'], (id) => entryOf(masters, id) !== undefined), listed = new Map<string, Set<string>>();
  for (const id of Object.keys(masters)) if (!order.has(id)) draft.insert(['masterOrder'], draft.document.masterOrder.length, [id]);
  const [first] = draft.document.masterOrder;
  for (const [id, master] of Object.entries(masters)) {
    if (!entryOf(themes, master.theme) && theme !== undefined) draft.set(['masters', id, 'theme'], theme);
    listed.set(id, place(['masters', id, 'layouts'], (layout) => entryOf(draft.document.layouts, layout)?.master === id));
  }
  // A layout whose master has gone goes to another, for there may be slides on it.
  for (const [id, { master }] of Object.entries(draft.document.layouts)) {
    const home = entryOf(masters, master) ? master : first;
    if (home === undefined) continue;
    draft.set(['layouts', id, 'master'], home);
    const list = entryOf(draft.document.masters, home)!.layouts;
    if (!listed.get(home)!.has(id)) draft.insert(['masters', home, 'layouts'], list.length, [id]);
  }
  const { layouts, slides } = draft.document, all = first === undefined ? [] : entryOf(draft.document.masters, first)!.layouts, usual = all.find((id) => entryOf(layouts, id)?.type === 'obj') ?? all[0] ?? Object.keys(layouts)[0];
  if (usual !== undefined) for (const [i, { layout }] of slides.entries()) if (!entryOf(layouts, layout)) draft.set(['slides', i, 'layout'], usual);
}

function repairSheet(draft: Draft<Presentation>, path: Path): void {
  const read = (): AnySheet => draft.get<AnySheet>(path)!, list = [...path, 'shapes'];
  if (faultsOfSheet(read(), draft.document.commentAuthors).next().done) return;
  const places = new Set<string>(), gone: number[] = [];
  for (const [i, shape] of read().shapes.entries()) {
    const place = placeOf(shape);
    if (place === undefined) continue;
    if (places.has(place)) gone.push(i);
    places.add(place);
  }
  for (const i of gone.reverse()) draft.remove(list, i);
  removeEmpty(draft, list);

  let next: (() => string) | undefined;
  const seen = new Set<string>(), mend = (at: Path): void => {
    for (const [i, drawing] of draft.get<readonly Drawing[]>(at)!.entries()) {
      const own = [...at, i];
      if (seen.has(drawing.id)) {
        next ??= numbers(idsIn(read().shapes));
        draft.set([...own, 'id'], next());
      }
      seen.add(drawing.id);
      if (drawing.frame) for (const key of ['x', 'y', 'width', 'height'] as const) { const value = drawing.frame[key]; if (!Number.isFinite(value) || (value < 0 && (key === 'width' || key === 'height'))) draft.set([...own, 'frame', key], 0); }
      if (drawing.frame?.rotation !== undefined && !Number.isFinite(drawing.frame.rotation)) draft.set([...own, 'frame', 'rotation'], undefined);
      if (drawing.type === 'group') mend([...own, 'children']);
      if (drawing.type === 'table') repairTable(draft, own);
      if (chartOf(drawing)) repairChart(draft, [...own, 'chart']);
      if (drawing.type === 'diagram') repairDiagram(draft, own);
    }
  };
  mend(list);
  const ids = idsIn(read().shapes), join = (at: Path): void => {
    for (const [i, drawing] of draft.get<readonly Drawing[]>(at)!.entries()) {
      if (drawing.type === 'group') join([...at, i, 'children']);
      if (drawing.type === 'shape') for (const end of ends(drawing)) if (!ids.has(drawing.connector![end]!.shape)) draft.set([...at, i, 'connector', end], undefined);
    }
  };
  join(list);
  repairTiming(draft, path, ids);
  repairComments(draft, [...path, 'comments'], ids);
}

// Groups with nothing in them, and tables of which two people have deleted all rows or columns between them.
function removeEmpty(draft: Draft<Presentation>, list: Path): void {
  for (const [i, drawing] of [...draft.get<readonly Drawing[]>(list)!.entries()].reverse()) {
    if (drawing.type === 'table' && !(drawing.table.rows.length && drawing.table.columns.length)) draft.remove(list, i);
    if (drawing.type !== 'group') continue;
    removeEmpty(draft, [...list, i, 'children']);
    if (!draft.get<readonly Drawing[]>([...list, i, 'children'])!.length) draft.remove(list, i);
  }
}

function repairComments(draft: Draft<Presentation>, at: Path, shapes: ReadonlySet<string>): void {
  const authors = draft.document.commentAuthors ?? {}, read = (): readonly SlideComment[] => draft.get(at) ?? [];
  const all = read();
  if (!all.length) return;
  const { first, head } = threadsOf(all);
  // A thread goes with its missing parent, also the answers to answers. Keep a loop by freeing its head.
  let end = all.length;
  for (let i = all.length - 1; i >= 0; i--) {
    const { id, parent } = all[i]!, root = head.get(id)!, above = all[first.get(root)!]!.parent;
    if (first.get(id) !== i || (above !== undefined && !first.has(above))) continue;
    draft.remove(at, i + 1, end - i - 1);
    end = i;
    if (root === id && parent !== undefined) draft.set([...at, i, 'parent'], undefined);
  }
  draft.remove(at, 0, end);
  for (const [i, { shape, author }] of read().entries()) {
    if (shape !== undefined && !shapes.has(shape)) draft.patch([...at, i], { shape: undefined, characters: undefined });
    if (!entryOf(authors, author)) draft.set(['commentAuthors', author], { name: 'Author' });
  }
}
