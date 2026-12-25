// Which documents of the corpus are looked at when not all of them are. Always the same ones, so that two runs can be
// compared, and of every kind there is.
import { corpus, type App } from '../documents.ts';
import type { CorpusDocument } from '../corpus/index.ts';

// Not in a sample unless asked for: they say nothing about their looks, so all there is to compare are the defaults of
// two applications, and the references of tsv are wrong, for LibreOffice did not take the tabs for separators.
const BARE = ['csv', 'tsv'];
// LibreOffice takes these for plain XML and shows their markup.
const UNKNOWN = ['flat-docx', 'flat-pptx'];
// It leaves out how their sheets are to be printed.
const UNPAGED = ['xml-excel2003', 'slk'];
const UNSOUND = ['corrupt', 'encrypted', 'expected-fail'];

export async function sample(app: App, size: number, formats?: readonly string[]): Promise<CorpusDocument[]> {
  return varied((await corpus()).filter((document) => document.app === app && !document.flags.some((flag) => UNSOUND.includes(flag))
    && (formats ? formats.includes(document.format) : ![...BARE, ...UNKNOWN, ...UNPAGED].includes(document.format)))).slice(0, size);
}

// In an order in which any number of the first ones is a good sample. A format has the more places the more documents
// it has, but only by the square root of their number, so that the rare ones are there too. Those of a format come
// from each source in turn, for one with thousands of files has mostly similar ones.
export function varied(documents: readonly CorpusDocument[]): CorpusDocument[] {
  const byHash = documents.toSorted((a, b) => (a.sha256 < b.sha256 ? -1 : 1)); // as good as random
  const placed = [...Map.groupBy(byHash, ({ format }) => format).values()].flatMap((some) => {
    const sources = Map.groupBy(some, ({ source }) => source), turns = new Map<CorpusDocument, number>();
    for (const list of sources.values()) for (const [turn, document] of list.entries()) turns.set(document, turn);
    return some.toSorted((a, b) => turns.get(a)! - turns.get(b)!).map((document, i) => ({ document, place: (i + 0.5) / Math.sqrt(some.length) }));
  });
  return placed.sort((a, b) => a.place - b.place).map(({ document }) => document);
}
