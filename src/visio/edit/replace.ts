// Another shape in place of one: a decision that was a process, or a copy of another master. It stands where the old one did
// and is as large, with the same number, text and data, on the same layers and in the same containers; lines that held on to
// it go on doing so.
import { applyAll, type Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import type { Frame } from '../../core/drawing/model.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { placeOf } from '../formula/parse.ts';
import type { Cell, Section, VisioDocument, VisioShape } from '../model.ts';
import { fromCellOf } from '../resolve/connects.ts';
import { sizeOf } from '../resolve/pages.ts';
import { isContainer } from '../resolve/relations.ts';
import { contentsAt, isLocked, pathTo, pickedIn, putCell, selectShapes, viewAt, type Command, type Picked } from './context.ts';
import { standalone } from './detach.ts';
import { frameOf, isLine, setFrames } from './frames.ts';
import { hold, holdOf, reroute, sitesOf, type End } from './glue.ts';
import { applyLook, copyLook } from './painter.ts';
import { idsOf, letGo, mapSheetCells, renumbered } from './refs.ts';
import { dropMasters, insertShapes } from './shapes.ts';

export type OtherShape =
  | { readonly master: string; readonly in?: VisioDocument } // its id, and the stencil that it is in: absent, the drawing itself
  | { readonly outline: string; readonly presets?: Presets }; // as `insertShapes` has them

const LOOKS = /^(?:Line|Fill|Shdw|ShapeShdw|Glow|Reflection|SoftEdges|BeginArrow|EndArrow|Compound|RotateGradient|QuickStyle|Bevel|Rotation|Perspective|DistanceFromGround|KeepTextFlat|Sketch|LeftMargin|RightMargin|TopMargin|BottomMargin|VerticalAlign)/;
const KEPT = /^(?:LayerMember|Relationships|Comment|NonPrinting|Lock\w+|ShapeKeywords)$/, ENDS = /^(?:(?:Begin|End)[XY]|(?:Beg|End)Trigger|ConFixedCode|ShapeRouteStyle|ConLineRouteExt|ConLineJump\w+)$/;
const OF_PARTS = /\bSheet\.\d+\.\d/;       // what asks for a part that only the master had
const NUMBERED = /\.\d+$/; // the name of a copy: what it is a copy of, and its number

const cellsLike = (cells: VisioShape['cells'], wanted: (name: string) => boolean): Record<string, Cell> => Object.fromEntries(Object.entries(cells).filter(([name]) => wanted(name)));

// The old shape in the guise of the new one.
function guised(made: VisioShape, old: VisioShape, whole: VisioShape, line: boolean): VisioShape {
  whole = mapSheetCells(whole, (cell) => { const { formula, ...rest } = cell; return formula !== undefined && OF_PARTS.test(formula) ? rest : cell; });
  const { name, universalName, uniqueId } = old, called = old.master !== undefined && NUMBERED.test(universalName ?? name ?? '') ? {} : { ...(name !== undefined && { name }), ...(universalName !== undefined && { universalName }) };
  const { text = made.text } = whole, sections: Record<string, Section> = { ...made.sections };
  const { Property: data } = whole.sections;
  if (data) sections['Property'] = { rows: { ...sections['Property']?.rows, ...data.rows } };
  for (const kind of ['Hyperlink', 'Field'] as const) if (whole.sections[kind]) sections[kind] = whole.sections[kind];
  // Letters that look different from the first ones name the row that says so
  for (const kind of ['Character', 'Paragraph', 'Tabs']) {
    const own = entryOf(old.sections, kind)?.rows ?? {}, rest = Object.entries(entryOf(whole.sections, kind)?.rows ?? {}).filter(([key]) => key !== '0');
    if (Object.keys(own).length || rest.length) setEntry(sections, kind, { ...entryOf(sections, kind), rows: { ...entryOf(sections, kind)?.rows, ...Object.fromEntries(rest), ...own } });
  }
  for (const [kind, section] of Object.entries(old.sections)) if (/^(?:Fill|Line)Gradient$/.test(kind) || (line && kind.startsWith('Geometry'))) setEntry(sections, kind, section);
  return {
    ...made, ...called, ...(uniqueId !== undefined && { uniqueId }), ...(text && { text }), sections,
    cells: { ...made.cells, ...cellsLike(old.cells, (key) => LOOKS.test(key) || KEPT.test(key) || (line && ENDS.test(key))) },
  };
}

const nearest = <T extends { readonly at: readonly [number, number] }>(all: readonly T[], [x, y]: readonly [number, number]): T | undefined => all.reduce<T | undefined>((best, one) => (best && Math.hypot(best.at[0] - x, best.at[1] - y) <= Math.hypot(one.at[0] - x, one.at[1] - y) ? best : one), undefined);

// Lines give way to lines only, and other shapes to others. Containers stay, for what is in them holds on to them.
export const replaceShapes: Command<[by: OtherShape]> = (drawing, selection, by) => {
  const draft = new Draft(drawing), picked = pickedIn(drawing, selection);
  const able = picked.filter(({ shape, view }) => !isLocked(view, 'Replace') && !isContainer(view) && view.type !== 'picture' && shape.masterShape === undefined);
  for (const own of Map.groupBy(able, ({ path }) => path[1]).values()) replaceOn(draft, own[0]!.path.slice(0, 2), own, by);
  return { ops: draft.ops, selection: selectShapes(...picked.map(({ path }) => path)) };
};

// All of a page at once, so that it is looked at only a few times, however many they are.
function replaceOn(draft: Draft<VisioDocument>, page: Path, picked: readonly Picked[], by: OtherShape): void {
  const { document } = draft, { connects = [] } = contentsAt(document, page)!, size = sizeOf(document, contentsAt(document, page)!), frames = picked.map(({ view }) => frameOf(view, size));
  // They are made at the end of the page, as any new ones, and taken from there
  const made = 'master' in by ? dropMasters(document, page, frames.map(({ x, y, width, height }) => ({ ...by, at: [x + width / 2, y + height / 2] as const }))) : insertShapes(document, page, frames.map(({ x, y, width, height }) => ({ outline: by.outline, x, y, width, height })), by);
  const trial = applyAll(document, made.ops), done = picked.flatMap(({ path, shape, view }, i) => { const from = viewAt(trial, made.selection.shapes[i]!.path), line = isLine(view); return from?.shape && isLine(from) === line ? [{ path, shape, view, line, frame: frames[i]!, from, own: from.shape, id: made.ids[i]! }] : []; });
  if (!done.length) return;
  draft.add(made.ops.filter(({ path: [list] }) => list !== 'pages'));
  const gone = new Set<string>(), next: { readonly path: Path; readonly frame: Frame }[] = [];
  for (const { path, shape, view, line, frame, from, own, id } of done) {
    const anew = renumbered(own, new Map(idsOf([own]).map((one) => [one, one === id ? shape.id : one])), true), now = new Set(idsOf([anew]));
    draft.set(path, guised(anew, shape, standalone(view, (one) => one.id), line));
    for (const one of idsOf([shape])) if (!now.has(one)) gone.add(one);
    if (line) continue;
    // What keeps its proportions is as large as fits
    const natural = frameOf(from, size), share = from.is('LockAspect') && natural.width && natural.height ? Math.min(frame.width / natural.width, frame.height / natural.height) : undefined, [width, height] = share === undefined ? [frame.width, frame.height] : [natural.width * share, natural.height * share];
    next.push({ path, frame: { ...frame, width, height, x: frame.x + (frame.width - width) / 2, y: frame.y + (frame.height - height) / 2 } });
  }
  if (gone.size) letGo(draft, page, gone);
  setFrames(draft, next);
  if (!('master' in by)) {
    const placed = draft.document;
    for (const { path, view, own, line } of done) if (!line) { draft.add(applyLook(placed, selectShapes(path), copyLook(view)).ops); putCell(draft, path, placeOf('Rounding'), own.cells['Rounding']); } // that belongs to the outline
  }
  reroute(draft, done.flatMap(({ path, line }) => (line ? [path] : [])));
  // Lines that were held at a point go to the nearest one that there is now
  const after = draft.document, held = new Map(done.flatMap(({ shape, view, path, line }) => (line ? [] : [[shape.id, { view, path }] as const])));
  for (const connect of connects) {
    const { from, to } = connect, cell = fromCellOf(connect);
    if (cell !== 'BeginX' && cell !== 'EndX') continue;
    const end: End = cell === 'BeginX' ? 'Begin' : 'End', other = held.get(to), at = other && pathTo(after, page, from), line = at && viewAt(after, at), was = line && holdOf(line, end);
    if (!other || !at || !was?.site || was.shape !== to) continue;
    const place = sitesOf(other.view, size).find(({ key }) => key === was.site)?.at, site = place && nearest(sitesOf(viewAt(after, other.path)!, size), place);
    hold(draft, at, end, { shape: to, ...(site && { site: site.key }) });
  }
}
