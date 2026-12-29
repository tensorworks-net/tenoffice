// Comments of old drawings are rows of the sheet of their page, and who made them stands in rows of the document's.
import { entryOf } from '../../core/entries.ts';
import { serialize, xml } from '../../core/package/xml.ts';
import type { DrawingComment, Sheet, VisioDocument, VisioPage } from '../model.ts';

export function commentsIn(drawing: VisioDocument): { drawing: VisioDocument; comments: DrawingComment[] } {
  const comments: DrawingComment[] = [], people = new Map(Object.values(entryOf(drawing.sheet?.sections, 'Reviewer')?.rows ?? {}).map(({ cells }) => [String(entryOf(cells, 'ReviewerID')?.value), cells]));
  const without = ({ sections: { Annotation: _, Reviewer: __, ...sections }, ...sheet }: Sheet): Sheet => ({ ...sheet, sections });
  const pages = drawing.pages.map((page): VisioPage => {
    const rows = Object.values(entryOf(page.sheet.sections, 'Annotation')?.rows ?? {}).filter(({ deleted }) => !deleted);
    for (const { cells } of rows) {
      const value = (name: string): string => String(entryOf(cells, name)?.value ?? ''), person = people.get(value('ReviewerID'));
      const author = String(entryOf(person, 'Name')?.value ?? ''), initials = String(entryOf(person, 'Initials')?.value ?? ''), date = value('Date');
      const place = xml('vdx:Annotation', null, xml('vdx:X', null, value('X')), xml('vdx:Y', null, value('Y')));
      comments.push({ id: String(comments.length + 1), page: page.id, author, ...(initials && { initials }), ...(date && { date }), text: value('Comment'), extra: serialize(place) });
    }
    return rows.length ? { ...page, sheet: without(page.sheet) } : page;
  });
  return { drawing: comments.length ? { ...drawing, pages, ...(drawing.sheet && { sheet: without(drawing.sheet) }) } : drawing, comments };
}
