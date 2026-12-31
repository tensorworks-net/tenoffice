// Default identifies the link to follow. Invisible and SortKey apply to the
// shortcut menu, independently of which link is the default.
import { safeLink } from '../../core/links.ts';
import { placeOf } from '../formula/parse.ts';
import type { VisioPage } from '../model.ts';
import type { SheetView } from './sheets.ts';

export interface ShapeLink { readonly url?: string; readonly page?: string; readonly description?: string; readonly extraInfo?: string }

const at = (row: string, name: string) => placeOf(name, 'Hyperlink', row);

export function defaultLinkRow(view: SheetView): string | undefined {
  const rows = view.rows('Hyperlink');
  return rows.length > 1 ? rows.find((row) => view.is(at(row, 'Default'))) ?? rows[0] : rows[0];
}

function linkAt(view: SheetView, row: string): ShapeLink {
  const url = safeLink(view.string(at(row, 'Address'))), description = view.string(at(row, 'Description'));
  // Never turn a blocked external address into a jump within this drawing.
  const page = url !== undefined && view.string(at(row, 'SubAddress')), extraInfo = url && view.string(at(row, 'ExtraInfo'));
  return { ...(url && { url }), ...(page && { page }), ...(description && { description }), ...(extraInfo && { extraInfo }) };
}

// For web links Visio keeps the query (ExtraInfo) and the named anchor
// (SubAddress) separately. Keep the editable Address cell as supplied.
export function externalTarget({ url, page, extraInfo }: ShapeLink): string | undefined {
  if (!url || (!page && !extraInfo) || !/^https?:\/\//i.test(url)) return url;
  try {
    const target = new URL(url);
    if (extraInfo) {
      const query = extraInfo.replace(/^[?&]/, '');
      if (query) target.search = target.search ? `${target.search}&${query}` : query;
    }
    if (page) target.hash = page;
    return target.href;
  } catch { return url; }
}

// Physical order, including links hidden from the shortcut menu.
export const linksOf = (view: SheetView): ShapeLink[] => view.rows('Hyperlink').map((row) => linkAt(view, row));

export function defaultLink(view: SheetView): ShapeLink | undefined {
  const row = defaultLinkRow(view);
  return row === undefined ? undefined : linkAt(view, row);
}

export function shortcutLinks(view: SheetView): ShapeLink[] {
  return view.rows('Hyperlink').filter((row) => !view.is(at(row, 'Invisible')))
    .map((row) => ({ link: linkAt(view, row), order: view.number(at(row, 'SortKey')) }))
    .filter(({ link }) => link.url || link.page)
    .sort((a, b) => a.order - b.order).map(({ link }) => link);
}

const namesOf = new WeakMap<readonly VisioPage[], ReadonlyMap<string, number>>();

// A Visio SubAddress may name a page, or a shape on a page after a slash.
// Prefer the displayed page name and accept its original name after a rename.
export function localTarget(pages: readonly VisioPage[], subAddress: string): { page: number; shape?: string } | undefined {
  let names = namesOf.get(pages);
  if (!names) {
    const index = new Map<string, number>();
    for (const key of ['name', 'universalName'] as const) for (const [i, page] of pages.entries()) {
      const name = page[key]?.toLowerCase();
      if (name && !index.has(name)) index.set(name, i);
    }
    namesOf.set(pages, names = index);
  }
  const exact = names.get(subAddress.toLowerCase());
  if (exact !== undefined) return { page: exact };
  const slash = subAddress.indexOf('/');
  if (slash < 0) return undefined;
  const page = names.get(subAddress.slice(0, slash).toLowerCase()), shape = subAddress.slice(slash + 1);
  return page === undefined ? undefined : { page, ...(shape && { shape }) };
}
