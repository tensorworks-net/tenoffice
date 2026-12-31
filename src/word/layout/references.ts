// A page reference is printed with the number of the page that holds its bookmark.
// As with NUMPAGES, the first pass can show the stored result. Once all pages are
// known the field may change width and move its own target to another page.
import { localeOf, pageReference, pageValue } from '../fields/context.ts';
import { fieldName, parseInstruction } from '../fields/instruction.ts';
import { format } from '../fields/pictures.ts';
import { surveyOf, type BookmarkPlace } from '../fields/survey.ts';
import type { FieldStart } from '../model.ts';
import type { WordLayout } from './layout.ts';
import { numberForField, pageForField } from './positions.ts';

export class PageReferences {
  readonly #answers = new Map<FieldStart, string>();

  constructor(layout: WordLayout, sections: readonly number[]) {
    const { document, pages } = layout, { fields, bookmarks } = surveyOf(document);
    const targets = new Map<BookmarkPlace, number | undefined>();
    for (const place of fields) {
      const { field, start, at, props } = place;
      if (field.locked) continue;
      const kind = fieldName(field.instruction);
      if (at.part === 'note' && (kind === 'PAGE' || kind === 'SECTION' || kind === 'SECTIONPAGES')) {
        const index = pageForField(layout, at.path, start);
        if (index === undefined) continue;
        const page = pages[index]!, code = parseInstruction(field.instruction);
        const value = kind === 'PAGE' ? pageValue(code, numberForField(layout, page, at.path, start)) : kind === 'SECTION' ? page.section.index + 1
          : sections[page.section.index]!;
        this.#answers.set(field, format(value, code, localeOf(document, props)));
        continue;
      }
      if (kind !== 'PAGEREF') continue;
      const code = parseInstruction(field.instruction), name = code.arguments[0], mark = name && bookmarks.get(name.toLowerCase());
      if (!mark) continue;
      if (!targets.has(mark)) targets.set(mark, pageForField(layout, mark.at.path, mark.from));
      const index = targets.get(mark);
      if (index === undefined) continue;
      const own = code.switches.has('p') ? pageForField(layout, at.path, start) : undefined;
      const value = pageReference(code, mark, place, { index, ...numberForField(layout, pages[index]!, mark.at.path, mark.from) }, own);
      this.#answers.set(field, format(value, code, localeOf(document, props)));
    }
  }

  get(field: FieldStart): string | undefined { return this.#answers.get(field); }

  equals(other: unknown): boolean {
    if (!(other instanceof PageReferences) || other.#answers.size !== this.#answers.size) return false;
    for (const [field, text] of this.#answers) if (other.get(field) !== text) return false;
    return true;
  }
}
