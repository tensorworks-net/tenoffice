// What is asked of a source, by what it is: a table of the fields that the styles of citations make something of.
import type { Role, SourceText, SourceType } from '../../../word/model.ts';

// `when` and `visited` are several of them in one field.
export type Asked = SourceText | 'when' | 'visited';
export interface SourceKind {
  readonly label: string;
  readonly by?: Role;                      // whose work it is
  readonly others?: readonly Role[];
  readonly asks: readonly Asked[];
}

const OUT = ['year', 'publisher', 'city'] as const;

// Those that are cited most are first.
export const KINDS: Readonly<Record<SourceType, SourceKind>> = {
  Book: { label: 'Book', by: 'author', asks: ['title', ...OUT, 'edition', 'volume'] },
  BookSection: { label: 'Chapter of a book', by: 'author', others: ['editor'], asks: ['title', 'bookTitle', ...OUT, 'pages'] },
  JournalArticle: { label: 'Journal article', by: 'author', asks: ['title', 'journalName', 'year', 'volume', 'issue', 'pages', 'doi'] },
  ArticleInAPeriodical: { label: 'Newspaper or magazine article', by: 'author', asks: ['title', 'periodicalTitle', 'year', 'when', 'pages', 'url'] },
  InternetSite: { label: 'Website', by: 'author', asks: ['title', 'internetSiteTitle', 'url', 'year', 'when', 'visited'] },
  DocumentFromInternetSite: { label: 'Document on a website', by: 'author', asks: ['title', 'internetSiteTitle', 'url', 'year', 'when', 'visited'] },
  Report: { label: 'Report', by: 'author', asks: ['title', ...OUT, 'institution', 'department', 'thesisType'] },
  ConferenceProceedings: { label: 'Conference paper', by: 'author', asks: ['title', 'conferenceName', ...OUT, 'pages'] },
  Film: { label: 'Film', by: 'director', asks: ['title', 'year', 'productionCompany', 'medium'] },
  Interview: { label: 'Interview', by: 'interviewee', others: ['interviewer'], asks: ['title', 'year', 'when'] },
  SoundRecording: { label: 'Sound recording', by: 'composer', others: ['performer'], asks: ['title', 'albumTitle', 'year', 'productionCompany', 'medium'] },
  Performance: { label: 'Performance', by: 'writer', others: ['director'], asks: ['title', 'theater', 'city', 'year', 'when'] },
  Art: { label: 'Work of art', by: 'artist', asks: ['title', 'institution', 'city', 'year', 'medium'] },
  ElectronicSource: { label: 'Electronic source', by: 'author', asks: ['title', 'publicationTitle', ...OUT, 'medium'] },
  Patent: { label: 'Patent', by: 'inventor', asks: ['title', 'patentNumber', 'countryRegion', 'year', 'when'] },
  Case: { label: 'Court case', asks: ['title', 'caseNumber', 'court', 'reporter', 'year', 'when'] },
  Misc: { label: 'Other', by: 'author', asks: ['title', 'publicationTitle', ...OUT, 'when', 'url'] },
};

export const PEOPLE: Readonly<Partial<Record<Role, string>>> = {
  author: 'Authors', editor: 'Editors', director: 'Directors', interviewee: 'Who was interviewed', interviewer: 'Interviewers', composer: 'Composers', performer: 'Performers', writer: 'Writers', artist: 'Artists', inventor: 'Inventors',
};

type Said = readonly [label: string, half?: true];
export const ASKED: Readonly<Partial<Record<Asked, Said>>> = {
  title: ['Title'], bookTitle: ['Book'], journalName: ['Journal'], periodicalTitle: ['Newspaper or magazine'], internetSiteTitle: ['Website'], conferenceName: ['Conference'], publicationTitle: ['Published in'], albumTitle: ['Album'],
  year: ['Year', true], when: ['Month and day', true], visited: ['Visited on', true], publisher: ['Publisher', true], city: ['City', true], edition: ['Edition', true], volume: ['Volume', true], issue: ['Issue', true], pages: ['Pages', true],
  institution: ['Institution', true], department: ['Department', true], thesisType: ['Kind of report', true], productionCompany: ['Company', true], medium: ['Medium', true], theater: ['Theater', true],
  patentNumber: ['Number', true], countryRegion: ['Country', true], caseNumber: ['Number', true], court: ['Court', true], reporter: ['Reporter', true], doi: ['DOI'], url: ['Web address'],
};
