// The style of the American Psychological Association, sixth edition, as Word writes it.
//   (Kramer & Chen, 2006)
//   Kramer, J. D., & Chen, J. (2006). How to Write Bibliographies. Chicago: Adventure Works Press.
import type { Role, Source, SourceType } from '../../model.ts';
import {
  accessed, american, edition, ended, imprint, inBrackets, isSeveral, italic, lastNames, leadOf, list, monthAndDay, NAMES, namesOf, othersIn, paged, placeOf, words, type People,
} from './parts.ts';
import { titleOf, type CitationStyle } from './style.ts';

const NO_DATE = 'n.d.', AND = ', & ', MOST = 7;
const inText = (people: People | undefined): string => namesOf(people, NAMES.short, NAMES.short, AND);
const abbreviated = (one: string, several: string) => (people: People): string => (isSeveral(people) ? several : one);
const ROLES: Readonly<Partial<Record<Role, (people: People) => string>>> = {
  editor: abbreviated('Ed.', 'Eds.'), translator: () => 'Trans.', compiler: abbreviated('Comp.', 'Comps.'), director: abbreviated('Director', 'Directors'), producer: abbreviated('Producer', 'Producers'),
  interviewer: abbreviated('Interviewer', 'Interviewers'), performer: abbreviated('Performer', 'Performers'),
};
const helpers = (source: Source, ...roles: readonly Role[]): string => {
  const found = roles.flatMap((role) => { const people = othersIn(source, role); return people?.length ? [`${inText(people)}, ${ROLES[role]!(people)}`] : []; });
  return found.length ? `(${found.join('; ')})` : '';
};

// The title and what stands behind it. The date is between the two if there is no author.
type Parts = readonly [title: string, rest: string];
const work = ({ title, edition: number, volume }: Source, ...more: string[]): string => {
  const details = inBrackets(edition(number), volume && `Vol. ${volume}`, ...more);
  return details ? `${italic(title)} ${details}.` : italic(ended(title));
};
const inJournal = (source: Source, journal: string | undefined, pages: string | undefined): Parts => [ended(source.title), words(
  helpers(source, 'editor', 'translator'),
  ended(list(', ', italic(list(', ', journal, source.volume)) + (source.issue ? `(${source.issue})` : ''), pages)),
  source.doi ? `doi:${source.doi}` : source.url && `Retrieved from ${source.url}`,
)];
const online = (source: Source): Parts => {
  const { title, internetSiteTitle: site, url } = source, when = american(accessed(source)), from = list(': ', title && site, url);
  return [ended(italic(title || site)), when || from ? `Retrieved ${list(', ', when, from && `from ${from}`)}` : ''];
};
const other = (source: Source): Parts => [work(source), words(ended(source.publicationTitle), helpers(source, 'editor', 'translator'), ended(imprint(source)))];
const PARTS: Readonly<Partial<Record<SourceType, (source: Source) => Parts>>> = {
  BookSection: (source) => {
    const { bookAuthor } = source.people ?? {}, editor = othersIn(source, 'editor'), by = bookAuthor?.length ? inText(bookAuthor) : editor?.length ? `${inText(editor)} (${ROLES.editor!(editor)})` : '';
    return [ended(source.title), words(ended(`In ${list(', ', by, words(italic(source.bookTitle), inBrackets(edition(source.edition), source.volume && `Vol. ${source.volume}`, paged(source.pages))))}`), ended(imprint(source)))];
  },
  JournalArticle: (source) => inJournal(source, source.journalName, source.pages),
  ArticleInAPeriodical: (source) => inJournal(source, source.periodicalTitle, paged(source.pages)),
  ConferenceProceedings: (source) => [ended(source.title), words(ended(words(italic(source.conferenceName || source.bookTitle), inBrackets(paged(source.pages)))), ended(imprint(source)))],
  Report: (source) => [work(source), words(ended(list(', ', source.thesisType, source.department, source.publisher && source.institution)), ended(imprint(source)))],
  InternetSite: online,
  DocumentFromInternetSite: online,
  ElectronicSource: (source) => [ended(words(italic(source.title), source.medium && `[${source.medium}]`)), words(ended(source.publicationTitle), ended(imprint(source)))],
  Art: (source) => [work(source), ended(list(', ', source.institution, source.publicationTitle, placeOf(source)))],
  SoundRecording: (source) => {
    const performer = othersIn(source, 'performer');
    return [ended(words(source.title, !!performer?.length && `[Recorded by ${inText(performer)}]`)), words(source.albumTitle && ended(`On ${words(italic(source.albumTitle), source.medium && `[${source.medium}]`)}`), ended(imprint(source)))];
  },
  Performance: (source) => [work(source), words(helpers(source, 'director', 'performer', 'producer'), ended(list(', ', source.theater, placeOf(source))))],
  Film: (source) => [ended(`${italic(source.title)} [${source.medium || 'Motion Picture'}]`), ended(imprint(source))],
  Interview: (source) => [ended(source.title), helpers(source, 'interviewer')],
  Patent: (source) => [italic(source.patentNumber ? `Patent No. ${source.patentNumber}.` : ended(source.title)), ended(placeOf(source))],
  Case: (source) => [ended(list(', ', source.title, source.caseNumber || source.abbreviatedCaseNumber, words(source.volume, source.reporter, source.pages))), ended(source.court)],
};

export const apa: CitationStyle = {
  brackets: ['(', '; ', ')'],
  cite: ({ source, title, without, pages, volume }) => {
    const names = without.has('author') ? '' : lastNames(leadOf(source).people, { and: ' & ', last: AND, many: 6, others: ', et al.' });
    return list(', ', names, (title || !names) && !without.has('title') && titleOf(source), !without.has('year') && (source.year || NO_DATE), volume && `vol. ${volume}`, paged(pages));
  },
  who: (source) => {
    const { role, people } = leadOf(source);
    if (!people || !role) return '';
    const names = Array.isArray(people) && people.length > MOST ? `${people.slice(0, MOST - 1).map(NAMES.shortTurned).join(', ')}, . . . ${NAMES.shortTurned(people.at(-1)!)}` : namesOf(people, NAMES.shortTurned, NAMES.shortTurned, AND);
    return words(names, ROLES[role] && `(${ROLES[role](people)})`);
  },
  entry: (source, who) => {
    const [title, rest] = (PARTS[source.type] ?? other)(source), date = `(${list(', ', source.year || NO_DATE, source.year && monthAndDay(source))}).`;
    return who ? words(ended(who), date, title, rest) : words(title, date, rest);
  },
};
