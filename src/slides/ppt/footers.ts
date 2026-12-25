// Headers and footers (MS-PPT 2.4.15): which of the date, the number and the texts a slide shows, and what they say. The
// document says it for all slides and for all notes, a slide may say it for itself.
import type { TextField } from '../../core/drawing/model.ts';
import { findRecord, records, type OleRecord } from '../../core/ole/records.ts';
import { T } from './names.ts';
import { stringAt } from './tags.ts';
import type { Mark } from './text.ts';

export interface Footers {
  readonly date?: { readonly format: number } | { readonly text: string };
  readonly number: boolean;
  readonly header?: string;
  readonly footer?: string;
  readonly texts: { readonly date?: string; readonly header?: string; readonly footer?: string }; // also those that are not shown
  readonly format: number;
  readonly isToday: boolean;               // a date is the present one, whether the slides show any or not
}

const HAS = { date: 1, today: 2, user: 4, number: 8, header: 16, footer: 32 } as const;

export function readFooters(container: OleRecord | undefined): Footers | undefined {
  const parts = container && records(container), atom = parts && findRecord(parts, T.HeadersFootersAtom);
  if (!atom || atom.data.length < 4) return undefined;
  const format = atom.data[0]! | (atom.data[1]! << 8), flags = atom.data[2]!, date = stringAt(parts, 0), header = stringAt(parts, 1), footer = stringAt(parts, 2);
  return {
    number: (flags & HAS.number) !== 0, format, isToday: (flags & HAS.today) !== 0,
    ...(flags & HAS.date && { date: flags & HAS.today ? { format } : { text: date ?? '' } }),
    ...(flags & HAS.header && { header: header ?? '' }), ...(flags & HAS.footer && { footer: footer ?? '' }),
    texts: { ...(date !== undefined && { date }), ...(header !== undefined && { header }), ...(footer !== undefined && { footer }) },
  };
}

const field = (name: string, text: string): TextField => ({ type: 'field', field: name, text });
export const dateField = (format: number): TextField => field(`datetime${Math.min(format, 12) + 1}`, '');

const UNKNOWN = '‹#›';
export const numberField = (page?: number): TextField => field('slidenum', page === undefined ? UNKNOWN : String(page));

// What a mark is on a page with this number and these footers; masters have no number.
export function markText(mark: Mark, footers: Footers | undefined, page: number | undefined): string | TextField {
  switch (mark.type) {
    case 'slideNumber': return numberField(page);
    case 'dateTime': return dateField(mark.format);
    case 'dateFormat': return field('datetime', '');
    case 'date': return !footers || footers.isToday ? dateField(footers?.format ?? 0) : footers.texts.date ?? ''; // of one's own, but none was typed: nothing
    case 'header': return footers?.texts.header ?? '';
    case 'footer': return footers?.texts.footer ?? '';
  }
}
