// The style of the Modern Language Association, seventh edition.
//   (Kramer and Chen)
//   Kramer, James D and Jackey Chen. How to Write Bibliographies. Chicago: Adventure Works Press, 2006. Print.
import type { Role, Source, SourceType } from '../../model.ts';
import { accessed, british, edition, ended, imprint, isSeveral, italic, lastNames, leadOf, list, NAMES, namesOf, othersIn, placeOf, quoted, words } from './parts.ts';
import { titleOf, type CitationStyle } from './style.ts';

const AND = ' and ', MANY = 4;
const ROLES: Readonly<Partial<Record<Role, readonly [one: string, several: string, before: string]>>> = { // behind the names that an entry begins with, and before others
  editor: ['ed.', 'eds.', 'Ed.'], translator: ['trans.', 'trans.', 'Trans.'], compiler: ['comp.', 'comps.', 'Comp.'], director: ['dir.', 'dirs.', 'Dir.'], producer: ['prod.', 'prods.', 'Prod.'],
  performer: ['perf.', 'perfs.', 'Perf.'], interviewer: ['int.', 'ints.', 'Interview by'], bookAuthor: ['', '', 'By'],
};
const helpers = (source: Source, ...roles: readonly Role[]): string => words(...roles.map((role) => {
  const names = namesOf(othersIn(source, role), NAMES.full, NAMES.full, AND);
  return names && ended(`${ROLES[role]![2]} ${names}`);
}));
const version = ({ edition: number, volume }: Source): string => words(ended(edition(number)), volume && `Vol. ${volume}.`);
const published = (source: Source, date = source.year): string => ended(list(', ', imprint(source), date));
const inJournal = (source: Source, journal: string | undefined, issue: string, date: string): string =>
  words(quoted(source.title), helpers(source, 'editor', 'translator'), ended(`${words(italic(journal), issue, date)}${source.pages ? `: ${source.pages}` : ''}`));
const online = (source: Source): string => words(
  source.title && source.internetSiteTitle ? words(quoted(source.title), ended(italic(source.internetSiteTitle))) : ended(italic(source.title || source.internetSiteTitle)),
  ended(british(source)), 'Web.', ended(british(accessed(source))), source.url && `<${source.url}>.`,
);

const print = ({ medium = 'Print' }: Source): string => ended(medium);
const other = (source: Source): string => words(ended(italic(source.title)), helpers(source, 'editor', 'translator'), version(source), ended(source.publicationTitle), published(source, british(source)), source.medium && print(source));
const ENTRIES: Readonly<Partial<Record<SourceType, (source: Source) => string>>> = {
  Book: (source) => words(ended(italic(source.title)), helpers(source, 'editor', 'translator'), version(source), published(source), print(source)),
  BookSection: (source) => words(quoted(source.title), ended(italic(source.bookTitle)), helpers(source, 'bookAuthor', 'editor', 'translator'), version(source), published(source), ended(source.pages), print(source)),
  JournalArticle: (source) => words(inJournal(source, source.journalName, list('.', source.volume, source.issue), source.year ? `(${source.year})` : ''), print(source)),
  ArticleInAPeriodical: (source) => words(inJournal(source, source.periodicalTitle, '', british(source)), print(source)),
  ConferenceProceedings: (source) => words(quoted(source.title), ended(italic(source.conferenceName || source.bookTitle)), helpers(source, 'editor'), published(source), ended(source.pages), print(source)),
  Report: (source) => words(ended(italic(source.title)), ended(list(', ', source.thesisType, source.department, source.publisher && source.institution)), published(source, british(source)), print(source)),
  InternetSite: online,
  DocumentFromInternetSite: online,
  Art: (source) => words(ended(italic(source.title)), ended(source.year), ended(list(', ', source.institution, placeOf(source))), ended(source.medium)),
  SoundRecording: (source) => words(quoted(source.title), ended(italic(source.albumTitle)), helpers(source, 'conductor', 'performer'), published(source), ended(source.medium)),
  Performance: (source) => words(ended(italic(source.title)), helpers(source, 'director', 'performer'), ended(list(', ', source.theater, placeOf(source))), ended(british(source)), 'Performance.'),
  Film: (source) => words(ended(italic(source.title)), helpers(source, 'writer', 'performer', 'producer'), published(source), ended(source.medium || 'Film')),
  Interview: (source) => words(ended(source.title), helpers(source, 'interviewer'), ended(british(source))),
  Patent: (source) => words(ended(source.title), source.patentNumber && `${words(source.countryRegion, 'Patent')} ${source.patentNumber}.`, ended(british(source)), print(source)),
  Case: (source) => words(ended(source.title), source.caseNumber && `No. ${ended(source.caseNumber)}`, ended(words(source.volume, source.reporter, source.pages)), ended(source.court), ended(british(source)), print(source)),
};

export const mla: CitationStyle = {
  sameAuthor: '\u2014',
  brackets: ['(', '; ', ')'],
  cite: ({ source, title, without, pages, volume }) => {
    const names = without.has('author') ? '' : lastNames(leadOf(source).people, { and: AND, many: MANY, others: ' et al.' });
    return words(list(', ', names, (title || !names) && !without.has('title') && titleOf(source)), list(': ', volume, pages));
  },
  who: (source) => {
    const { role, people } = leadOf(source), after = ROLES[role!]?.[isSeveral(people) ? 1 : 0];
    const names = Array.isArray(people) && people.length >= MANY ? `${NAMES.fullTurned(people[0])}, et al.` : namesOf(people, NAMES.fullTurned, NAMES.full, AND);
    return list(', ', names, after);
  },
  entry: (source, who) => words(ended(who), (ENTRIES[source.type] ?? other)(source)),
};
