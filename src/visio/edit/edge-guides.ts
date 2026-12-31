// Glue from an edge of a 2-D shape to a ruler guide. Visio records
// the intersection in AlignRight etc., separately from the shape's pin.
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { placeOf } from '../formula/parse.ts';
import type { Connect, VisioDocument } from '../model.ts';
import { fromCellOf } from '../resolve/connects.ts';
import { byId, pageSheets } from '../resolve/sheets.ts';
import { isGuarded, isLocked, rounded } from './context.ts';
import { setByHand } from './redirect.ts';

const edges = new WeakMap<readonly Connect[], readonly Connect[]>();
function aligned(links: readonly Connect[]): readonly Connect[] {
  let saved = edges.get(links);
  if (!saved) edges.set(links, saved = links.filter((one) => fromCellOf(one)?.startsWith('Align')));
  return saved;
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
      if (guide?.type !== 'guide' || from?.type !== 'guide' || guide.identity === from.identity) continue;
      const shape = now.get(link.from), old = past.get(link.from);
      if (!old || !shape || shape.index === undefined || shape.parent || shape.type === 'guide') continue;
      const edge = fromCellOf(link)!, axis = /^Align(?:Left|Center|Right)$/.test(edge) ? 'X' : 'Y', name = 'Pin' + axis;
      if (isLocked(shape, 'Move' + axis) || isGuarded(shape, name)) continue;
      // Formula-driven pins can already follow the intersection, or have
      // their own constraints. Preserve them and avoid applying a move twice.
      const pin = shape.find(placeOf(name))?.formula;
      if (pin && !/\b(?:SETATREF|BOUND)\s*\(/i.test(pin)) continue;
      const value = shape.number(name);
      if (value !== old.number(name)) continue;
      const delta = shape.find(placeOf(edge))?.formula ? shape.number(edge) - old.number(edge) : guide.number(name) - from.number(name);
      if (Math.abs(delta) > 1e-9) setByHand(draft, ['pages', index, 'shapes', shape.index], shape, name, { value: rounded(value + delta) });
    }
  }
  return draft.document !== document;
}
