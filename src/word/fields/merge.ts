// A mail merge: a document for every row of a table.
//
//   const letters = mailMerge(template, [{ Name: 'Ann', City: 'Oslo' }, { Name: 'Bob', City: 'Bergen' }]);
//
// As in Word, what depends on the row is plain text in them, a line in which nothing is left goes, and pages count from 1.
// Other fields are brought up to date and stay what they are. NEXT goes on to another row within a letter, as for labels.
import { applyAll } from '../../core/document/op.ts';
import { omit, Splices } from '../../core/text/edit/pieces.ts';
import { inlineLength, isParagraph, locate, type RichText } from '../../core/text/text.ts';
import { sectionOf, type WordDocument } from '../model.ts';
import { withFirstSection } from '../sections.ts';
import type { FieldFacts, Row } from './context.ts';
import { namesIn } from './instruction.ts';
import { surveyOf, type FieldPlace } from './survey.ts';
import { runFields } from './update.ts';

// `ask` is for ASK and FILLIN. Without it the answer is what they suggest.
export function mailMerge(template: WordDocument, rows: readonly Row[], { ask = (_, suggested = '') => suggested, ...facts }: Omit<FieldFacts, 'merge'> = {}): WordDocument[] {
  const letters: WordDocument[] = [], known = new Map<string, string | undefined>();
  const askOnce: FieldFacts['ask'] = (prompt, suggested, once) => {
    if (once && known.has(prompt)) return known.get(prompt);
    const answer = ask(prompt, suggested, once);
    if (once) known.set(prompt, answer);
    return answer;
  };
  for (let at = 0; at < rows.length;) {
    const { document, memory } = runFields(template, { ...facts, ask: askOnce, merge: { rows, at, letter: letters.length + 1 } });
    if (!memory.skipped) letters.push(asLetter(document, new Set(memory.variables.keys())));
    at += memory.passed + 1;
  }
  return letters;
}

const FROM_ROW: ReadonlySet<string> = new Set(['MERGEFIELD', 'MERGEREC', 'MERGESEQ', 'ADDRESSBLOCK', 'GREETINGLINE', 'FILLIN']);
const SILENT: ReadonlySet<string> = new Set(['NEXT', 'NEXTIF', 'SKIPIF', 'SET', 'ASK']); // whose results are not to be seen

function asLetter(document: WordDocument, variables: ReadonlySet<string>): WordDocument {
  const { extra = '' } = document.settings, left = extra.replace(/<w:mailMerge>(?:(?!<w:mailMerge>).)*?<\/w:mailMerge>/s, ''); // or it would ask for the rows again
  const settled = withFirstSection({ ...document, settings: { ...omit(document.settings, 'extra'), ...(left && { extra: left }) } }, (section) => ({ ...section, pageNumbers: { start: 1, ...section.pageNumbers } }));
  return applyAll(settled, splicesFor(document, variables, /<w:doNotSuppressBlankLines(?:\/>| w:val="(?:1|true|on)")/.test(extra)).ops);
}

function splicesFor(document: WordDocument, variables: ReadonlySet<string>, keepBlank: boolean): Splices {
  const { fields, paragraphs } = surveyOf(document), splices = new Splices(), cut = new Map<RichText, Set<number>>(), silent = new Set<FieldPlace>();
  for (const place of fields) {
    const { field: { instruction, locked }, at: { path, text }, start, end, within } = place, names = namesIn(instruction);
    if (within && silent.has(within)) silent.add(place);
    else if (!locked && (names.some((name) => FROM_ROW.has(name) || SILENT.has(name)) || wordsIn(instruction).some((word) => variables.has(word)))) {
      const isSilent = SILENT.has(names[0]!), offsets = isSilent ? Array.from({ length: end + 1 - start }, (_, i) => start + i) : [start, end];
      if (isSilent) silent.add(place);
      splices.add(path, ...offsets.map((at) => ({ at, delete: 1 })));
      cut.set(text, new Set([...(cut.get(text) ?? []), ...offsets]));
    }
  }
  if (keepBlank) return splices;
  for (const place of paragraphs) {
    const { path, text, paragraph: { content, props }, start } = place, offsets = cut.get(text);
    if (!offsets || !content.length || sectionOf(props) || !isParagraph(text.blocks[locate(text, start).index + 1])) continue;
    let at = start;
    if (content.every((inline) => { const isCut = offsets.has(at); at += inlineLength(inline); return isCut; })) splices.add(path, { at: start, delete: place.end + 1 - start });
  }
  return splices;
}

const wordsIn = (instruction: string): string[] => instruction.toLowerCase().split(/[^\p{L}\p{N}_]+/u);
