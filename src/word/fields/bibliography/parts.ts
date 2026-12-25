// What the styles of bibliographies have in common: names, dates and pages, and how pieces come together to a line. Lines are
// strings in which two control characters stand around what is italic, so that nothing is said about looks in between.
import { insertion, type Insertion } from '../../../core/text/edit/pieces.ts';
import type { Person, Role, Source, SourceType } from '../../model.ts';

type Maybe = string | undefined | false;

// ---- lines ----

export const italic = (text: string | undefined): string => (text ? `\x01${text}\x02` : '');
export const list = (between: string, ...pieces: readonly Maybe[]): string => pieces.filter(Boolean).join(between);
export const words = (...pieces: readonly Maybe[]): string => list(' ', ...pieces);
export const inBrackets = (...pieces: readonly Maybe[]): string => { const text = list(', ', ...pieces); return text && `(${text})`; };
// With a period or a comma behind it, unless there is something of the kind.
export const ended = (text: string | undefined, mark = '.'): string => (!text || /[.?!]["\x02]*$/.test(text) || text.endsWith(mark) ? text ?? '' : text + mark);
// American: the mark goes inside.
export const quoted = (text: string | undefined, mark = '.'): string => (text ? `"${ended(text, mark)}"` : '');

export const toInsertions = (line: string): Insertion[] =>
  line.split(/(\x01[^\x01\x02]*\x02)/).filter(Boolean).map((piece) => (piece.startsWith('\x01') ? insertion(piece.slice(1, -1), { italic: true, italicComplex: true }) : insertion(piece, {})));

// ---- names ----

export type People = readonly Person[] | string;

const initial = (name: string): string => name.split('-').map((part) => `${part[0] ?? ''}.`).join('-');
const initials = ({ first = '', middle = '' }: Person): string => `${first} ${middle}`.split(/\s+/).filter(Boolean).map(initial).join(' ');
export const NAMES = {
  last: ({ last, first = '' }: Person): string => last || first,
  short: (person: Person): string => words(initials(person), person.last),                         // J. D. Kramer
  shortTurned: (person: Person): string => list(', ', person.last, initials(person)),              // Kramer, J. D.
  full: ({ last, first, middle }: Person): string => words(first, middle, last),                   // James D Kramer
  fullTurned: ({ last, first, middle }: Person): string => list(', ', last, words(first, middle)), // Kramer, James D
} as const;
type Name = (person: Person) => string;

// The names one after the other: `last` goes before the last of them, and before the only other one if there are two.
export function namesOf(people: People | undefined, first: Name, others: Name, last: string): string {
  if (people === undefined || typeof people === 'string') return people ?? '';
  const names = people.map((person, i) => (i ? others : first)(person)).filter(Boolean);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')}${last}${names.at(-1)!}` : names[0] ?? '';
}

// As citations name them. If they are as many as `many`, the first stands for all.
export function lastNames(people: People | undefined, { and, last = and, many, others }: { readonly and: string; readonly last?: string; readonly many: number; readonly others: string }): string {
  if (Array.isArray(people) && people.length >= many) return `${NAMES.last(people[0] as Person)}${others}`;
  return namesOf(people, NAMES.last, NAMES.last, people?.length === 2 ? and : last);
}

// Whose work it is, which is what an entry begins with. Failing those of its kind, whoever has put it together.
const LEADING: Readonly<Partial<Record<SourceType, readonly Role[]>>> = {
  Art: ['artist'], SoundRecording: ['composer', 'performer'], Performance: ['writer', 'performer'], Film: ['director', 'producer'], Interview: ['interviewee'], Patent: ['inventor'], Case: [],
};
const ANYBODY: readonly Role[] = ['author', 'editor', 'translator', 'compiler'];
export function leadOf({ type, people = {} }: Source): { readonly role?: Role; readonly people?: People } {
  const role = [...(LEADING[type] ?? []), ...ANYBODY].find((role) => people[role]?.length);
  return role ? { role, people: people[role]! } : {};
}
// The others: those in this role unless the entry has begun with them.
export const othersIn = (source: Source, role: Role): People | undefined => (leadOf(source).role === role ? undefined : source.people?.[role]);

export const isSeveral = (people: People | undefined): boolean => Array.isArray(people) && people.length > 1;

// ---- dates and pages ----

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthOf = (month: string | undefined): string | undefined => (/^\d+$/.test(month ?? '') ? MONTHS[Number(month) - 1] ?? month : month);

export interface PartsOfDate { readonly year?: string; readonly month?: string; readonly day?: string }
export const accessed = ({ yearAccessed, monthAccessed, dayAccessed }: Source): PartsOfDate =>
  ({ ...(yearAccessed && { year: yearAccessed }), ...(monthAccessed && { month: monthAccessed }), ...(dayAccessed && { day: dayAccessed }) });
export const monthAndDay = ({ month, day }: PartsOfDate): string => words(monthOf(month), day);
export const american = (date: PartsOfDate): string => list(', ', monthAndDay(date), date.year);  // June 23, 2006
export const british = ({ year, month, day }: PartsOfDate): string => words(day, monthOf(month), year); // 23 June 2006

// 'p. 5', 'pp. 5-7'
export const paged = (pages: string | undefined): string => (pages ? `${/[-\u2013,;]|\s\d/.test(pages) ? 'pp.' : 'p.'} ${pages}` : '');
export const edition = (text: string | undefined): string => (text ? (/\bed/i.test(text) ? text : `${text} ed.`) : '');

// ---- where it has come out ----

export const placeOf = ({ city, stateProvince, countryRegion }: Source): string => list(', ', city, stateProvince, countryRegion);
export const publisherOf = ({ publisher, productionCompany, distributor, broadcaster, institution }: Source): string => publisher || productionCompany || distributor || broadcaster || institution || '';
export const imprint = (source: Source): string => list(': ', placeOf(source), publisherOf(source)); // Chicago: Adventure Works Press
