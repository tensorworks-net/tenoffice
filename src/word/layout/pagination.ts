// Where things are, for the fields that say so: contents, page references, the number of pages.
//
//   updateFields(document, { paginate: paginate(fonts) })
//   updateFields(document, { paginate: (document) => paginationOf((layout = layout.update(document))) })
//
// The second is for a layout there is already.
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { Pagination } from '../fields/context.ts';
import type { WordDocument } from '../model.ts';
import { layoutDocument, type WordLayout } from './layout.ts';
import { numberForField, pageForField } from './positions.ts';

export const paginate = (fonts: Fonts) => (document: WordDocument): Pagination => paginationOf(layoutDocument(document, { fonts }));

// It is finished first if it is not yet.
export function paginationOf(layout: WordLayout): Pagination {
  const { pages, context } = layout.finish(), bySection = new Map<number, number>();
  for (const { section } of pages) bySection.set(section.index, (bySection.get(section.index) ?? 0) + 1);
  return {
    pages: pages.length,
    pageOf(path, offset) {
      const at = pageForField(layout, path, offset);
      if (at === undefined) return undefined;
      const page = pages[at]!, { index, section } = page, { value, text } = numberForField(layout, page, path, offset);
      return { index, value, text, section: section.index + 1, sectionPages: bySection.get(section.index)! };
    },
    noteNumber: (note) => context.source.numberOf(note),
  };
}
