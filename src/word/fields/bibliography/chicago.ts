// The style of the Chicago Manual, sixteenth edition, with authors and dates.
//   (Kramer and Chen 2006)
//   Kramer, James D, and Jackey Chen. 2006. How to Write Bibliographies. Chicago: Adventure Works Press.
import type { Role, Source, SourceType } from '../../model.ts';
import { accessed, american, edition, ended, imprint, isSeveral, italic, lastNames, leadOf, list, monthAndDay, NAMES, namesOf, othersIn, placeOf, quoted, words } from './parts.ts';
import { titleOf, type CitationStyle } from './style.ts';

const NO_DATE = 'n.d.', AND = ', and ', MOST = 10, FIRST = 7;
const ROLES: Readonly<Partial<Record<Role, readonly [one: string, several: string, before: string]>>> = { // behind the names that an entry begins with, and before others
  editor: ['ed.', 'eds.', 'Edited by'], translator: ['trans.', 'trans.', 'Translated by'], compiler: ['comp.', 'comps.', 'Compiled by'], director: ['dir.', 'dirs.', 'Directed by'],
  producer: ['prod.', 'prods.', 'Produced by'], performer: ['perf.', 'perfs.', 'Performed by'], interviewer: ['', '', 'Interview by'], conductor: ['', '', 'Conducted by'], bookAuthor: ['', '', 'By'],
};
const others = (source: Source, role: Role): string => {
  const people = othersIn(source, role), names = namesOf(people, NAMES.full, NAMES.full, people?.length === 2 ? ' and ' : AND);
  return names && `${ROLES[role]![2]} ${names}`;
};
const helpers = (source: Source, ...roles: readonly Role[]): string => words(...roles.map((role) => ended(others(source, role))));
const small = (text: string): string => text && text[0]!.toLowerCase() + text.slice(1);
const version = ({ edition: number, volume }: Source): string => words(ended(edition(number)), volume && `Vol. ${volume}.`);
const title = (text: string | undefined): string => italic(ended(text));
const online = (source: Source): string => {
  const { url, internetSiteTitle: site } = source, when = american(accessed(source));
  return words(title(source.title || site), source.title && ended(site), ended(monthAndDay(source)), when && `Accessed ${when}.`, ended(url));
};

const other = (source: Source): string => words(title(source.title), ended(monthAndDay(source)), helpers(source, 'editor', 'translator'), version(source), ended(source.publicationTitle), ended(imprint(source)));
const ENTRIES: Readonly<Partial<Record<SourceType, (source: Source) => string>>> = {
  BookSection: (source) => words(quoted(source.title), ended(list(', ', `In ${italic(source.bookTitle)}`, small(others(source, 'bookAuthor')), small(others(source, 'editor')), source.pages)), version(source), ended(imprint(source))),
  JournalArticle: (source) => words(
    quoted(source.title), helpers(source, 'editor', 'translator'), ended(list(': ', words(italic(source.journalName), source.volume, source.issue && `(${source.issue})`), source.pages)),
    source.doi ? `doi:${ended(source.doi)}` : ended(source.url),
  ),
  ArticleInAPeriodical: (source) => words(quoted(source.title), ended(list(': ', list(', ', italic(source.periodicalTitle), monthAndDay(source)), source.pages))),
  ConferenceProceedings: (source) => words(quoted(source.title), title(source.conferenceName || source.bookTitle), helpers(source, 'editor'), ended(imprint(source)), ended(source.pages)),
  Report: (source) => words(title(source.title), ended(list(', ', source.thesisType, source.department, source.publisher && source.institution)), ended(imprint(source))),
  InternetSite: online,
  DocumentFromInternetSite: online,
  Art: (source) => words(title(source.title), ended(source.medium), ended(list(', ', source.institution, placeOf(source)))),
  SoundRecording: (source) => words(quoted(source.title), title(source.albumTitle), helpers(source, 'conductor', 'performer'), ended(imprint(source)), ended(source.medium)),
  Performance: (source) => words(title(source.title), helpers(source, 'director', 'performer', 'producer'), ended(list(', ', source.theater, placeOf(source))), ended(monthAndDay(source))),
  Film: (source) => words(title(source.title), helpers(source, 'director', 'writer', 'producer', 'performer'), ended(imprint(source))),
  Interview: (source) => words(ended(source.title), helpers(source, 'interviewer'), ended(monthAndDay(source))),
  Patent: (source) => words(ended(source.title), source.patentNumber && `${words(source.countryRegion, 'Patent')} ${source.patentNumber}`, ended(monthAndDay(source))),
  Case: (source) => words(ended(list(', ', source.title, source.caseNumber || source.abbreviatedCaseNumber, words(source.volume, source.reporter, source.pages))), ended(list(', ', source.court, monthAndDay(source)))),
};

export const chicago: CitationStyle = {
  sameAuthor: '\u2014',
  brackets: ['(', '; ', ')'],
  cite: ({ source, title, without, pages, volume }) => {
    const names = without.has('author') ? '' : lastNames(leadOf(source).people, { and: ' and ', last: AND, many: 4, others: ' et al.' });
    const work = list(', ', names, (title || !names) && !without.has('title') && titleOf(source));
    return list(', ', words(work, !without.has('year') && (source.year || NO_DATE)), volume && `vol. ${volume}`, pages);
  },
  who: (source) => {
    const { role, people } = leadOf(source), after = ROLES[role!]?.[isSeveral(people) ? 1 : 0];
    const isMany = Array.isArray(people) && people.length > MOST, names = namesOf(isMany ? people.slice(0, FIRST) : people, NAMES.fullTurned, NAMES.full, isMany ? ', ' : AND);
    return list(', ', names, isMany && 'et al.', after);
  },
  entry: (source, who) => {
    const date = `${source.year || NO_DATE}`, rest = (ENTRIES[source.type] ?? other)(source);
    return who ? words(ended(who), ended(date), rest) : words(title(source.title), ended(date), (ENTRIES[source.type] ?? other)({ ...source, title: '' }));
  },
};
