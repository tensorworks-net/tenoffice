// The pages of a document for its fields, from the layout.
import type { Fonts } from '../../core/fonts/fonts.ts';
import { layoutDocument } from '../layout/index.ts';
import { caret } from '../layout/positions.ts';
import type { WordDocument } from '../model.ts';
import type { Pagination } from './context.ts';

export const paginate = (fonts: Fonts) => (document: WordDocument): Pagination => {
  const layout = layoutDocument(document, { fonts }).finish(), bySection = new Map<number, number>();
  for (const { section } of layout.pages) bySection.set(section.index, (bySection.get(section.index) ?? 0) + 1);
  return {
    pages: layout.pages.length,
    pageOf(path, offset) {
      const at = caret(layout, { path, offset })?.page, page = at === undefined ? undefined : layout.pages[at];
      return page && { index: page.index, value: page.number.value, text: page.number.text, section: page.section.index + 1, sectionPages: bySection.get(page.section.index) ?? 0 };
    },
  };
};
