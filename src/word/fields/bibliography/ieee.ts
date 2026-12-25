// The style of the Institute of Electrical and Electronics Engineers, as Word writes it: numbers in the order in which the
// sources are cited.
//   [1]
//   J. D. Kramer and J. Chen, How to Write Bibliographies, Chicago: Adventure Works Press, 2006.
import type { Role, Source, SourceType } from '../../model.ts';
import { accessed, british, edition, ended, imprint, isSeveral, italic, leadOf, list, monthAndDay, NAMES, namesOf, othersIn, paged, placeOf, publisherOf, quoted, words } from './parts.ts';
import type { CitationStyle } from './style.ts';

const AND = ' and ', MANY = 7;
const ROLES: Readonly<Partial<Record<Role, readonly [one: string, several: string]>>> = {
  editor: ['Ed.', 'Eds.'], translator: ['Trans.', 'Trans.'], compiler: ['Comp.', 'Comps.'], director: ['Director', 'Directors'], producer: ['Producer', 'Producers'], interviewer: ['Interviewer', 'Interviewers'],
  performer: ['Performer', 'Performers'],
};
const named = (source: Source, role: Role | undefined, people = role && othersIn(source, role)): string =>
  list(', ', Array.isArray(people) && people.length >= MANY ? `${NAMES.short(people[0])} et al.` : namesOf(people, NAMES.short, NAMES.short, AND), !!people?.length && ROLES[role!]?.[isSeveral(people) ? 1 : 0]);

const comma = (...pieces: readonly (string | undefined | false)[]): string => ended(list(', ', ...pieces));
// A title in quotes has the comma behind it within them.
const titled = (source: Source, ...rest: readonly (string | undefined | false)[]): string => { const more = comma(...rest); return words(quoted(source.title, more ? ',' : '.'), more); };
const volume = ({ volume: number }: Source): string => (number ? `vol. ${number}` : '');
const pagesOf = ({ pages }: Source): string => paged(pages);
const date = ({ year, month, day }: Source): string => list(' ', monthAndDay({ ...(month && { month }), ...(day && { day }) }), year);
const online = (source: Source): string => {
  const when = british(accessed(source));
  return words(titled(source, source.internetSiteTitle, british(source)), '[Online].', source.url && `Available: ${ended(source.url)}`, when && `[Accessed ${when}].`);
};

const other = (source: Source): string => comma(italic(source.title), named(source, 'editor'), named(source, 'translator'), edition(source.edition), volume(source), source.publicationTitle, imprint(source), source.year);
const ENTRIES: Readonly<Partial<Record<SourceType, (source: Source) => string>>> = {
  BookSection: (source) => titled(source, `in ${italic(source.bookTitle)}`, named(source, 'editor'), edition(source.edition), volume(source), placeOf(source), publisherOf(source), source.year, pagesOf(source)),
  JournalArticle: (source) => words(titled(source, italic(source.journalName), volume(source), source.issue && `no. ${source.issue}`, pagesOf(source), date(source)), source.doi && `doi: ${ended(source.doi)}`),
  ArticleInAPeriodical: (source) => titled(source, italic(source.periodicalTitle), pagesOf(source), british(source)),
  ConferenceProceedings: (source) => titled(source, `in ${italic(source.conferenceName || source.bookTitle)}`, placeOf(source), source.year, pagesOf(source)),
  Report: (source) => titled(source, source.thesisType, source.department, source.publisher && source.institution, publisherOf(source), placeOf(source), source.year),
  InternetSite: online,
  DocumentFromInternetSite: online,
  Art: (source) => comma(italic(source.title), source.institution, placeOf(source), source.year),
  SoundRecording: (source) => titled(source, named(source, 'performer'), italic(source.albumTitle), source.medium, imprint(source), source.year),
  Performance: (source) => comma(italic(source.title), named(source, 'director'), source.theater, placeOf(source), british(source)),
  Film: (source) => comma(italic(source.title), `[${source.medium || 'Film'}]`, imprint(source), source.year),
  Interview: (source) => comma(italic(source.title), `[Interview]`, british(source)),
  Patent: (source) => titled(source, source.patentNumber && `${words(source.countryRegion, 'Patent')} ${source.patentNumber}`, british(source)),
  Case: (source) => comma(italic(source.title), source.caseNumber || source.abbreviatedCaseNumber, words(source.volume, source.reporter, source.pages), source.court, source.year),
};

export const ieee: CitationStyle = {
  numbered: true,
  brackets: ['[', ', ', ']'],
  cite: ({ number, volume, pages }) => list(', ', String(number), volume && `vol. ${volume}`, paged(pages)),
  who: (source) => { const { role, people } = leadOf(source); return named(source, role, people); },
  entry: (source, who) => words(who && `${who},`, (ENTRIES[source.type] ?? other)(source)),
};
