// Glue from an edge of a 2-D shape to a ruler guide. Visio records
// the intersection in AlignRight etc., separately from the shape's pin.
import type { Edit, Path } from '../../core/document/op.ts';
import type { SnapLine } from '../../core/drawing/edit/snap.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { placeOf } from '../formula/parse.ts';
import type { Connect, VisioDocument } from '../model.ts';
import { fromCellOf } from '../resolve/connects.ts';
import { layerAllows, sizeOf } from '../resolve/pages.ts';
import { byId, pageSheets, type SheetView } from '../resolve/sheets.ts';
import { isGuarded, isLocked, putCell, rounded, viewAt, type ShapeSelection } from './context.ts';
import { frameOf, isLine, pointInDrawing } from './frames.ts';
import { guidesIn } from './guides.ts';
import { rulersOf } from './rulers.ts';
import { setByHand } from './redirect.ts';

const edges = new WeakMap<readonly Connect[], readonly Connect[]>();
function aligned(links: readonly Connect[]): readonly Connect[] {
  let saved = edges.get(links);
  if (!saved) edges.set(links, saved = links.filter((one) => fromCellOf(one)?.startsWith('Align')));
  return saved;
}

const X = ['AlignLeft', 'AlignCenter', 'AlignRight'], Y = ['AlignBottom', 'AlignMiddle', 'AlignTop'];
const EDGES = [...X, ...Y];
const marker = { value: 1, formula: '_MARKER(1)' };
const close = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

// Release only the attachment to this guide. A second guide can still
// hold the other axis, and a writer may have supplied its own formulas.
function release(draft: Draft<VisioDocument>, path: Path, link: Connect): void {
  const list = [...path.slice(0, 2), 'connects'], all = draft.get<readonly Connect[]>(list), index = all?.indexOf(link) ?? -1;
  if (index < 0) return;
  draft.remove(list, index);
  for (const edge of EDGES) {
    const formula = draft.get<string>([...path, 'cells', edge, 'formula']);
    if (formula?.toUpperCase().startsWith('INTERSECT') && formula.includes(`Sheet.${link.to}!`)) putCell(draft, path, placeOf(edge), marker);
  }
}

function writable(view: SheetView, axis: 'X' | 'Y'): boolean {
  const pin = 'Pin' + axis, formula = view.find(placeOf(pin))?.formula;
  return !isLocked(view, 'Move' + axis) && !isGuarded(view, pin) && (!formula || /\b(?:SETATREF|BOUND)\s*\(/i.test(formula));
}

// Dragging an upright shape by itself onto a snapping guide can glue one
// edge per axis. Keep Visio's paired intersection formulas and part codes.
export function onGuides(drawing: VisioDocument, edit: Edit<ShapeSelection>, lines: readonly SnapLine[]): Edit<ShapeSelection> {
  const shape = edit.selection.shapes[0]?.path;
  if (!edit.ops.length || !lines.length || edit.selection.shapes.length !== 1 || shape?.length !== 4 || shape[0] !== 'pages') return edit;
  const page = shape.slice(0, 2), index = page[1] as number, rulers = rulersOf(drawing, index);
  if (!rulers?.glueGuides || !rulers.snapGuides) return edit;
  const eligible = guidesIn(drawing, page).filter(({ direction, snap, at, path }) => {
    if (!snap || (direction !== 'vertical' && direction !== 'horizontal')) return false;
    const axis = direction === 'vertical' ? 'x' : 'y', position = at[axis === 'x' ? 0 : 1];
    return lines.some((line) => line.axis === axis && close(line.at, position)) && layerAllows(viewAt(drawing, path)!, 'Glue');
  });
  if (!eligible.length) return edit;
  const draft = new Draft(drawing);
  draft.add(edit.ops);
  const view = viewAt(draft.document, shape);
  if (!view?.shape || view.type === 'guide' || isLine(view)) return edit;
  const size = sizeOf(drawing, view.page.contents), box = frameOf(view, size);
  if (box.rotation || box.width <= 0 || box.height <= 0) return edit;
  const { x, y } = pointInDrawing([box.x + box.width / 2, box.y + box.height / 2], size), list = [...page, 'connects'];
  const already = new Set<string>();
  for (const { id, direction, at } of eligible) {
    const vertical = direction === 'vertical', axis = vertical ? 'X' : 'Y';
    if (already.has(axis) || !/^\d+$/.test(id) || !writable(view, axis)) continue;
    const choices = vertical ? X : Y;
    const i = [0, 0.5, 1].findIndex((part) => vertical ? close(at[0], box.x + part * box.width) : close(at[1], box.y + (1 - part) * box.height));
    const edge = choices[i];
    if (!edge || isGuarded(view, edge)) continue;
    const own = aligned(draft.get<readonly Connect[]>(list) ?? []).filter((link) => link.from === view.id);
    const old = own.find((link) => choices.includes(fromCellOf(link)!));
    if (old?.to === id && fromCellOf(old) === edge) { already.add(axis); continue; }
    if (old && view.page.get(old.to)?.type !== 'guide') continue;
    const available = (name: string): boolean => {
      const formula = view.find(placeOf(name))?.formula;
      return !formula || /^_MARKER\(/i.test(formula) || (/^INTERSECT[XY]\(/i.test(formula) && own.some((link) => formula.includes(`Sheet.${link.to}!`)));
    };
    if (!available(edge)) continue;
    if (old) release(draft, shape, old);
    const target = 'Sheet.' + id + '!', args = `${target}PinX,${target}PinY,${target}Angle,${rounded(x)}DL,${rounded(y)}DL,${target}Angle+90DEG`;
    const guide = pointInDrawing(at, size);
    const other = own.find((link) => !choices.includes(fromCellOf(link)!));
    const pair = vertical ? 'AlignMiddle' : 'AlignCenter';
    for (const name of EDGES) {
      const place = placeOf(name), existing = draft.get<string>([...shape, 'cells', name, 'formula']);
      if (name === edge) putCell(draft, shape, place, { value: rounded(vertical ? guide.x : guide.y), formula: `INTERSECT${axis}(${args})` });
      else if (name === pair && !other && available(name)) putCell(draft, shape, place, { value: rounded(vertical ? y : x), formula: `INTERSECT${vertical ? 'Y' : 'X'}(${args})` });
      else if (other && name === choices[1] && existing?.startsWith('INTERSECT') && existing.includes(`Sheet.${other.to}!`)) putCell(draft, shape, place, marker);
      else if (draft.get([...shape, 'cells', name]) === undefined && !view.find(place)?.formula) putCell(draft, shape, place, marker);
    }
    const connect = { from: view.id, fromCell: edge, fromPart: EDGES.indexOf(edge) + 1, to: id, toCell: 'Angle', toPart: 4 };
    const all = draft.get<readonly Connect[]>(list);
    if (all) draft.insert(list, all.length, [connect]);
    else draft.set(list, [connect]);
    already.add(axis);
  }
  return { selection: edit.selection, ops: draft.ops };
}

export function followGuides(draft: Draft<VisioDocument>, before: VisioDocument): boolean {
  const { document } = draft;
  for (const [index, page] of document.pages.entries()) {
    if (!page.connects?.length) continue;
    const was = byId(before.pages).get(page.id);
    if (!was || was === page) continue;
    const links = aligned(page.connects);
    if (!links.length) continue;
    const now = pageSheets(document, page), past = pageSheets(before, was);
    for (const link of links) {
      const guide = now.get(link.to), from = past.get(link.to);
      if (guide?.type !== 'guide' || from?.type !== 'guide') continue;
      const shape = now.get(link.from), old = past.get(link.from);
      if (!old || !shape || shape.index === undefined || shape.parent || shape.type === 'guide') continue;
      const edge = fromCellOf(link)!, axis = /^Align(?:Left|Center|Right)$/.test(edge) ? 'X' : 'Y', name = 'Pin' + axis;
      if (!writable(shape, axis)) continue;
      const value = shape.number(name), path = ['pages', index, 'shapes', shape.index];
      // A shape manually dragged away loses just that axis of glue. Do
      // not apply a move twice to pins already updated by their formulas.
      if (!close(value, old.number(name))) {
        if (guide.identity === from.identity && was.connects?.includes(link) && !shape.find(placeOf(name))?.formula) release(draft, path, link);
        continue;
      }
      if (guide.identity === from.identity) continue;
      const delta = shape.find(placeOf(edge))?.formula ? shape.number(edge) - old.number(edge) : guide.number(name) - from.number(name);
      if (Math.abs(delta) > 1e-9) setByHand(draft, path, shape, name, { value: rounded(value + delta) });
    }
  }
  return draft.document !== document;
}
