// What each kind of field says (§17.16.5). A field that is not in the table below says nothing new: those that are only
// marks (XE, TC), that show something from elsewhere (INCLUDEPICTURE, LINK) or that somebody clicks on (HYPERLINK).
import type { Path } from '../../core/document/op.ts';
import { insertion, newMark, newParagraph, type Insertion } from '../../core/text/edit/pieces.ts';
import { blockStarts, isParagraph } from '../../core/text/text.ts';
import type { Note, Table } from '../model.ts';
import { formatNumber, resolveParagraph } from '../resolve/index.ts';
import { authoritiesOf } from './authorities.ts';
import { bibliographyOf, citationOf } from './bibliography/index.ts';
import { contentsOf, indexOf } from './contents.ts';
import { isSequence, pageNumber, styleNamed, type Here, type PageOfField } from './context.ts';
import { evaluate as evaluateFormula, FormulaError, type FormulaContext, type Outcome } from './formula.ts';
import { parseInstruction, type Comparison, type Instruction, type Operand } from './instruction.ts';
import { CONTEXTS, paragraphNumber } from './numbers.ts';
import { addressOf, greetingOf, rowOf, valueOf } from './rows.ts';
import { dateIn, format, parseNumber, plain, shortDate, type Locale, type Moment, type Value } from './pictures.ts';
import { copyOf, isBefore, length, textBetween, type BookmarkPlace, type ParagraphPlace, type Survey } from './survey.ts';

export type Result = string | readonly Insertion[];
type Answer = Value | readonly Insertion[] | undefined;
type Handler = (field: Instruction, here: Here) => Answer;

const DEEPEST = 20;

// Undefined if the field has nothing new to say.
export function evaluate(instruction: string, here: Here): Result | undefined {
  if (here.depth > DEEPEST) return undefined;
  const field = parseInstruction(instruction, (inner, result) => textOf(evaluate(inner, { ...here, depth: here.depth + 1 })) ?? result);
  // The name of a bookmark alone stands for a reference to it.
  const handler = Object.hasOwn(HANDLERS, field.name) ? HANDLERS[field.name]!
    : !OTHERS.has(field.name) && isMarked(field.name, here) ? (own: Instruction) => HANDLERS['REF']!({ ...own, arguments: [field.name] }, here) : undefined;
  const answer = handler?.(field, here);
  if (answer === undefined || isRich(answer)) return answer;
  const text = format(answer, field, here.locale);
  return text && field.name === 'MERGEFIELD' ? `${field.switches.get('b') ?? ''}${text}${field.switches.get('f') ?? ''}` : text;
}

const isRich = (answer: Exclude<Answer, undefined>): answer is readonly Insertion[] => Array.isArray(answer);
export const textOf = (result: Result | undefined): string | undefined =>
  (typeof result === 'string' || !result ? result : result.map(({ insert }) => (typeof insert === 'string' ? insert : '')).join(''));

// Kinds of fields that have no handler, and so are no names of bookmarks.
const OTHERS: ReadonlySet<string> = new Set([
  '', 'ADDIN', 'ADVANCE', 'AUTOTEXT', 'AUTOTEXTLIST', 'BARCODE', 'CONTROL', 'DATA', 'DATABASE', 'DDE', 'DDEAUTO', 'DISPLAYBARCODE', 'DISPLAYNFC', 'EDITTIME', 'EMBED',
  'FORMCHECKBOX', 'FORMDROPDOWN', 'FORMTEXT', 'FTNREF', 'GLOSSARY', 'GOTOBUTTON', 'HTMLCONTROL', 'HYPERLINK', 'IMPORT', 'INCLUDE', 'INCLUDEPICTURE', 'INCLUDETEXT', 'INFO', 'LINK', 'LISTNUM',
  'MACROBUTTON', 'MERGEBARCODE', 'PRINT', 'PRIVATE', 'RD', 'SHAPE', 'SUBSCRIBER', 'TA', 'TC', 'XE',
]);

const HANDLERS: Readonly<Record<string, Handler>> = {
  // Dates
  DATE: (field, { facts, locale }) => moment(facts.now, 'day', field.switches, locale),
  TIME: (field, { facts, locale }) => moment(facts.now, 'time', field.switches, locale),
  CREATEDATE: (field, { document, locale }) => moment(document.properties.created, 'both', field.switches, locale),
  SAVEDATE: (field, { document, locale }) => moment(document.properties.modified, 'both', field.switches, locale),
  PRINTDATE: (field, { document, locale }) => moment(document.properties.printed, 'both', field.switches, locale),

  // The document
  AUTHOR: ({ arguments: [given] }, { document }) => given ?? document.properties.author,
  TITLE: ({ arguments: [given] }, { document }) => given ?? document.properties.title ?? '',
  SUBJECT: ({ arguments: [given] }, { document }) => given ?? document.properties.subject ?? '',
  KEYWORDS: ({ arguments: [given] }, { document }) => given ?? document.properties.keywords ?? '',
  COMMENTS: ({ arguments: [given] }, { document }) => given ?? document.properties.description ?? '',
  LASTSAVEDBY: (_, { document }) => document.properties.lastAuthor,
  REVNUM: (_, { document }) => document.properties.revision,
  TEMPLATE: ({ switches }, { document }) => (switches.has('p') ? undefined : document.properties.template), // where it is, nobody knows
  NUMPAGES: (_, { pagination }) => pagination?.pages,
  NUMWORDS: (_, here) => countWords(here).words,
  NUMCHARS: (_, here) => countWords(here).characters,
  FILENAME: ({ switches }, { facts: { file } }) => (switches.has('p') ? file?.path : undefined) ?? file?.name,
  FILESIZE: ({ switches }, { facts: { file } }) => file?.size && (switches.has('k') ? Math.round(file.size / 1024) : switches.has('m') ? Math.round(file.size / 1024 ** 2) : file.size),
  DOCPROPERTY: ({ arguments: [name = ''] }, here) => property(name, here),
  DOCVARIABLE: ({ arguments: [name] }, { document }) =>
    (name ? valueIn(document.settings.variables, name) ?? 'Error! No document variable supplied.' : 'Error! Document Variable not defined.'),

  // The user
  USERNAME: ({ arguments: [given] }, { facts: { user } }) => given ?? user?.name,
  USERINITIALS: ({ arguments: [given] }, { facts: { user } }) => given ?? user?.initials,
  USERADDRESS: ({ arguments: [given] }, { facts: { user } }) => given ?? user?.address,

  // Where it is. In headers that is up to the page they are shown on.
  PAGE: (field, here) => pageNumber(field, pageAt(here, here.place.at.path, here.place.start), here),
  SECTION: (_, { place: { at } }) => (at.part === 'body' ? at.section : undefined),
  SECTIONPAGES: (_, here) => pageAt(here, here.place.at.path, here.place.start)?.sectionPages,

  // References
  REF: reference,
  PAGEREF: (field, here) => {
    const mark = here.survey.bookmarks.get((field.arguments[0] ?? '').toLowerCase());
    if (!mark) return 'Error! Bookmark not defined.';
    const page = pageAt(here, mark.at.path, mark.from), own = field.switches.has('p') ? pageAt(here, here.place.at.path, here.place.start) : undefined;
    if (!page) return undefined;
    return own && own.index === page.index ? direction(mark, here) : own ? `on page ${pageNumber(field, page, here)}` : pageNumber(field, page, here);
  },
  NOTEREF: ({ arguments: [name = ''], switches }, here) => {
    const mark = here.survey.bookmarks.get(name.toLowerCase());
    const found = mark && here.survey.notes.find(({ at, offset }) => at.text === mark.at.text && offset >= mark.from - 1 && offset < Math.max(mark.to, mark.from + 1));
    if (!found) return 'Error! Bookmark not defined.';
    const number = found.note.mark || (here.pagination?.noteNumber?.(found.note) ?? noteNumber(found.note, here));
    return [insertion(switches.has('p') ? `${number} ${direction(mark, here)}` : number, switches.has('f') ? { ...here.place.props, script: 'super' } : here.place.props)];
  },
  STYLEREF: styleReference,
  SEQ: sequence,
  TOC: (field, here) => contentsOf(field, here),
  INDEX: (field, here) => indexOf(field, here),
  TOA: (field, here) => authoritiesOf(field, here),
  CITATION: (field, here) => citationOf(field, here),
  BIBLIOGRAPHY: (field, here) => bibliographyOf(field, here),

  // Conditions and formulas
  '=': ({ formula = '', switches }, here) => {
    const outcome = attempt(formula, here);
    return typeof outcome === 'string' ? outcome : switches.has('#') ? outcome.value : plain(outcome.value, here.locale, outcome.decimals, outcome.grouped);
  },
  IF: ({ comparison, arguments: [yes = '', no = ''] }, here) => (comparison ? (compare(comparison, here) ? yes : no) : NO_OPERATOR),
  COMPARE: ({ comparison }, here) => (comparison ? Number(compare(comparison, here)) : NO_OPERATOR),
  QUOTE: ({ arguments: own }) => own.map((text) => (/^(?:0x[\da-f]{1,4}|\d{1,3})$/i.test(text) ? String.fromCharCode(Number(text)) : text)).join(' '),
  SET: ({ arguments: [name = '', value = ''] }, here) => remember(name, value, here),

  // Mail merge and questions
  MERGEFIELD: ({ arguments: [name = ''], switches }, here) => {
    const row = rowOf(here), value = row && (valueOf(row, name) ?? ''), date = typeof value === 'string' && switches.has('@') ? dateIn(value, here.locale) : value;
    return date instanceof Date ? moment(date, 'day', switches, here.locale) : value;
  },
  MERGEREC: (_, { facts: { merge }, memory }) => merge && (merge.at ?? 0) + memory.passed + 1,
  MERGESEQ: (_, { facts: { merge } }) => merge && (merge.letter ?? 1),
  NEXT: (_, here) => goOn(true, here),
  NEXTIF: ({ comparison }, here) => goOn(!!comparison && compare(comparison, here), here),
  SKIPIF: ({ comparison }, here) => {
    if (here.facts.merge && comparison && compare(comparison, here)) here.memory.skipped = true;
    return here.facts.merge && '';
  },
  ADDRESSBLOCK: (field, here) => { const row = rowOf(here); return row && linesOf(addressOf(field, row, here.document), here); },
  GREETINGLINE: (field, here) => { const row = rowOf(here); return row && greetingOf(field, row, here.document); },
  FILLIN: ({ arguments: [prompt = ''], switches }, { facts }) => facts.ask?.(prompt, switches.get('d'), switches.has('o')),
  ASK: ({ arguments: [name = '', prompt = ''], switches }, here) => {
    const answer = here.facts.ask?.(prompt, switches.get('d'), switches.has('o'));
    return answer === undefined ? undefined : remember(name, answer, here);
  },

  SYMBOL: ({ arguments: [code = ''], switches }, { place: { props } }) => {
    const number = Number(code), font = switches.get('f'), size = Number(switches.get('s')) || undefined;
    if (!(number > 0 && number < 0x10000)) return undefined;
    const text = String.fromCharCode(font && !switches.has('u') && number < 256 ? 0xf000 + number : number);
    return [insertion(text, { ...props, ...(font && (switches.has('u') ? { font: { latin: font, other: font } } : { font: { symbol: font } })), ...(size && { size }) })];
  },
};

// ---- dates ----

function moment(when: Date | string | undefined, usual: Moment, switches: Instruction['switches'], locale: Locale): Date | string | undefined {
  const date = typeof when === 'string' ? new Date(when) : when;
  if (!date || Number.isNaN(date.getTime())) return undefined;
  return switches.get('@') || ['h', 's', 'u'].some((calendar) => switches.has(calendar)) ? date : shortDate(date, locale, usual);
}

// ---- mail merge ----

function goOn(isMet: boolean, { facts: { merge }, memory, place }: Here): string | undefined {
  if (merge && isMet && place.at.part === 'body') memory.passed++;
  return merge && '';
}

// Lines as paragraphs, all like the one that the field is in.
function linesOf(text: string, { place: { at, props } }: Here): string | readonly Insertion[] {
  const [first = '', ...others] = text.split('\n');
  return others.length ? [insertion(first, props), ...others.flatMap((line) => [newMark(newParagraph(at.paragraph.props), at.paragraph.mark), insertion(line, props)])] : text;
}

// ---- the document ----

const valueIn = <T>(record: Readonly<Record<string, T>> | undefined, name: string): T | undefined => {
  if (!record) return undefined;
  return Object.hasOwn(record, name) ? record[name] : Object.entries(record).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
};

const PROPERTIES: Readonly<Record<string, (here: Here) => Value | undefined>> = {
  AUTHOR: ({ document }) => document.properties.author, TITLE: ({ document }) => document.properties.title, SUBJECT: ({ document }) => document.properties.subject,
  KEYWORDS: ({ document }) => document.properties.keywords, COMMENTS: ({ document }) => document.properties.description, CATEGORY: ({ document }) => document.properties.category,
  COMPANY: ({ document }) => document.properties.company, MANAGER: ({ document }) => document.properties.manager, TEMPLATE: ({ document }) => document.properties.template,
  LASTSAVEDBY: ({ document }) => document.properties.lastAuthor, REVISIONNUMBER: ({ document }) => document.properties.revision, NAMEOFAPPLICATION: ({ document }) => document.properties.application,
  CREATETIME: ({ document }) => dateOf(document.properties.created), LASTSAVEDTIME: ({ document }) => dateOf(document.properties.modified), LASTPRINTED: ({ document }) => dateOf(document.properties.printed),
  PAGES: ({ pagination }) => pagination?.pages, WORDS: (here) => countWords(here).words, CHARACTERS: (here) => countWords(here).characters, CHARACTERSWITHSPACES: (here) => countWords(here).withSpaces,
  PARAGRAPHS: ({ survey }) => survey.paragraphs.filter(({ part, paragraph }) => part === 'body' && paragraph.content.length).length, BYTES: ({ facts }) => facts.file?.size,
};
const dateOf = (text: string | undefined): Date | undefined => (text ? new Date(text) : undefined);

function property(name: string, here: Here): Value | undefined {
  const { properties } = here.document, own = PROPERTIES[name.toUpperCase()];
  if (own) return own(here);
  const custom = valueIn(properties.custom, name);
  if (custom === undefined) return 'Error! Unknown document property name.';
  if (typeof custom === 'boolean') return custom ? 'Y' : 'N';
  return typeof custom === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(custom) ? new Date(custom) : custom;
}

const counted = new WeakMap<Survey, { readonly words: number; readonly characters: number; readonly withSpaces: number }>();
// Characters of East Asian scripts are words of their own.
function countWords({ survey }: Here): { readonly words: number; readonly characters: number; readonly withSpaces: number } {
  let count = counted.get(survey);
  if (!count) {
    let words = 0, characters = 0, withSpaces = 0;
    for (const { part, paragraph, text, start } of survey.paragraphs) {
      if (part !== 'body') continue;
      const line = textBetween(text, start, start + paragraph.content.reduce((sum, inline) => sum + (inline.text?.length ?? 1), 0));
      words += line.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)?.length ?? 0;
      characters += line.replace(/\s/g, '').length;
      withSpaces += line.replace(/[\v\f\x0e]/g, '').length;
    }
    counted.set(survey, (count = { words, characters, withSpaces }));
  }
  return count;
}

// ---- places ----

const pageAt = ({ pagination, place }: Here, path: Path, offset: number): PageOfField | undefined => (place.at.part === 'header' && path === place.at.path ? undefined : pagination?.pageOf(path, offset));

const direction = (mark: BookmarkPlace, { place }: Here): string => (isBefore(mark, mark.from, place, place.start) ? 'above' : 'below');

// Notes are counted from the start of the document, or of the section if they say so.
function noteNumber(note: Note, { document, survey }: Here): string {
  const own = survey.notes.filter((found) => found.note.type === note.type && found.note.mark === undefined), here = own.findIndex((found) => found.note === note);
  const rules = document.settings[`${note.type}s`] ?? document.section[`${note.type}s`] ?? {}, { section } = own[here]!.at;
  const before = rules.restart === 'section' ? own.slice(0, here).filter(({ at }) => at.section === section).length : here;
  return formatNumber(before + (rules.start ?? 1), rules.format ?? (note.type === 'endnote' ? 'lowerRoman' : 'decimal'));
}

// ---- references ----

const isMarked = (name: string, { survey, memory }: Here): boolean => survey.bookmarks.has(name.toLowerCase()) || memory.variables.has(name.toLowerCase());

// SET and ASK give a name to a text, up to the next that does so with the same name.
function remember(name: string, value: string, { memory }: Here): undefined {
  memory.variables.set(name.toLowerCase(), value);
}
const variable = (name: string, { memory }: Here): string | undefined => memory.variables.get(name.toLowerCase());

function reference({ arguments: [name = ''], switches, formats }: Instruction, here: Here): Answer {
  const set = variable(name, here), mark = here.survey.bookmarks.get(name.toLowerCase());
  if (set !== undefined) return set;
  if (!mark) return 'Error! Reference source not found.';
  const context = Object.keys(CONTEXTS).find((letter) => switches.has(letter)), where = switches.has('p') ? direction(mark, here) : undefined;
  if (context) {
    const number = paragraphNumber(here.document, here.survey, mark.at, CONTEXTS[context]!, { from: here.place.at, separator: switches.get('d'), digitsOnly: switches.has('t') });
    return where ? `${number} ${where}` : number;
  }
  if (where) return where;
  const plain = switches.has('#') || formats.some((format) => !/^(?:MERGE|CHAR)FORMAT$/i.test(format));
  return plain ? textBetween(mark.at.text, mark.from, mark.to, here.memory.results) : copyOf(mark.at.text, mark.from, mark.to);
}

function styleReference({ arguments: [name = ''], switches }: Instruction, here: Here): Answer {
  const { document, survey, place } = here;
  if (place.at.part === 'header') return undefined;
  const id = styleNamed(document, /^[1-9]$/.test(name) ? `heading ${name}` : name);
  // From a note the search begins where it is referred to.
  const from = place.at.part === 'note' ? survey.notes.find(({ note }) => note.content === place.at.text)?.at ?? place.at : place.at;
  const texts = survey.paragraphs.filter(({ part }) => part === 'body'), at = (paragraph: ParagraphPlace): string | undefined => {
    if (id === undefined) return undefined;
    const { props, content } = paragraph.paragraph;
    if (document.styles[id]!.type === 'paragraph') return resolveParagraph(document, props).style === id ? textBetween(paragraph.text, paragraph.start, paragraph.start + length(paragraph)).trim() : undefined;
    return content.filter(({ text, props: own }) => text !== undefined && own.style === id).map(({ text }) => text).join('') || undefined;
  };
  const found = texts.findLast((paragraph) => paragraph.order < from.order && at(paragraph)) ?? texts.find((paragraph) => paragraph.order > from.order && at(paragraph));
  if (!found) return 'Error! No text of specified style in document.';
  const context = Object.keys(CONTEXTS).find((letter) => switches.has(letter)), where = found.order < from.order ? 'above' : 'below';
  if (!context) return switches.has('p') ? where : at(found);
  const number = paragraphNumber(document, survey, found, CONTEXTS[context]!, { from: place.at, digitsOnly: switches.has('t') });
  return switches.has('p') ? `${number} ${where}` : number;
}

// ---- sequences ----

// Those in notes, headers and comments do not count for the text.
function sequence({ arguments: [name = '', bookmark], switches, formats }: Instruction, here: Here): Answer {
  if (!name) return 'Error! No sequence specified.';
  const { memory, place, survey, document } = here;
  if (bookmark) {
    const mark = survey.bookmarks.get(bookmark.toLowerCase());
    const near = mark && survey.fields.filter(({ field, at }) => at.part === 'body' && isSequence(field, name)).findLast((other) => isBefore(other, other.start, mark, mark.to + 1));
    return near ? memory.results.get(near.field) ?? textBetween(near.at.text, near.start + 1, near.end) : 'Error! Bookmark not defined.';
  }
  const { part, order } = place.at, key = `${part === 'body' ? '' : `${part} `}${name.toLowerCase()}`, before = memory.sequences.get(key) ?? (part === 'body' ? undefined : memory.sequences.get(name.toLowerCase()));
  const level = Number(switches.get('s')), reset = Number.parseInt(switches.get('r') ?? '', 10);
  const heading = level > 0 && before && survey.paragraphs.slice(before.order + 1, order + 1).some(({ paragraph, part: other }) => other === 'body' && (resolveParagraph(document, paragraph.props).props.outlineLevel ?? 9) < level);
  const value = Number.isNaN(reset) ? switches.has('c') ? before?.value ?? 0 : heading ? 1 : (before?.value ?? 0) + 1 : reset;
  memory.sequences.set(key, { value, order });
  return switches.has('h') && !formats.some((format) => !/FORMAT$/i.test(format)) ? '' : value;
}
// ---- formulas and conditions ----

function formulaContext(here: Here): FormulaContext {
  const { document, survey, place, locale, memory } = here;
  const said = (mark: BookmarkPlace): string => textBetween(mark.at.text, mark.from, mark.to, memory.results);
  return {
    locale, separator: document.settings.listSeparator || ',', ...(place.at.cell && { cell: place.at.cell }),
    bookmark: (name) => {
      const mark = survey.bookmarks.get(name.toLowerCase());
      return variable(name, here) ?? (mark && said(mark));
    },
    table: (name) => {
      const mark = survey.bookmarks.get(name.toLowerCase());
      if (!mark) return undefined;
      const { blocks } = mark.at.text, starts = blockStarts(mark.at.text);
      return mark.at.cell?.table ?? (blocks.find((block, index) => !isParagraph(block) && block.type === 'table' && starts[index]! >= mark.from - 1 && starts[index]! < mark.to) as Table | undefined);
    },
    textOf: (content) => textBetween(content, 0, Infinity, memory.results),
  };
}

function attempt(formula: string, here: Here): Outcome | string {
  try {
    return evaluateFormula(formula, formulaContext(here));
  } catch (error) {
    if (error instanceof FormulaError) return error.message;
    throw error;
  }
}

const NO_OPERATOR = 'Error! Unknown op code for conditional.';

// Of numbers if none of the two is in quotes: "10" comes before "9".
function compare({ left, operator, right }: Comparison, here: Here): boolean {
  const text = left.quoted || right.quoted, [a, b] = [left, right].map((operand) => operandValue(operand, text, here)) as [string | number, string | number];
  if (typeof a === 'number' && typeof b === 'number') return ORDERS[operator]!(a - b);
  const [x, y] = [String(a), String(b)];
  if ((operator === '=' || operator === '<>') && /[?*]/.test(y)) return matches(x, y) === (operator === '=');
  return ORDERS[operator]!(x < y ? -1 : x > y ? 1 : 0);
}
const ORDERS: Readonly<Record<string, (difference: number) => boolean>> = {
  '=': (d) => d === 0, '<>': (d) => d !== 0, '<': (d) => d < 0, '<=': (d) => d <= 0, '>': (d) => d > 0, '>=': (d) => d >= 0,
};

// What is not in quotes may be the name of a bookmark or a formula.
function operandValue({ text, quoted, computed }: Operand, asText: boolean, here: Here): string | number {
  const { survey, memory, locale } = here, literal = quoted || computed, mark = literal ? undefined : survey.bookmarks.get(text.toLowerCase());
  const value = literal ? text : variable(text, here) ?? (mark ? textBetween(mark.at.text, mark.from, mark.to, memory.results) : text);
  if (asText) return value;
  const trimmed = value.trim();
  if (/^[-+]?[$€£¥]?[\d.,\s]+%?$/.test(trimmed) && /\d/.test(trimmed)) return parseNumber(trimmed, locale) ?? value;
  if (!literal && /[-+*/^(]/.test(trimmed) && /\d/.test(trimmed)) {
    const result = attempt(trimmed, here);
    if (typeof result !== 'string') return result.value;
  }
  return value;
}

// ? is any one character and * any number of them. Goes on from the last * when something does not fit, so it takes no
// more than the product of the lengths.
function matches(text: string, pattern: string): boolean {
  let t = 0, p = 0, star = -1, from = 0;
  while (t < text.length) {
    if (pattern[p] === '*') [star, from] = [p++, t];
    else if (pattern[p] === '?' || pattern[p] === text[t]) [t, p] = [t + 1, p + 1];
    else if (star >= 0) [p, t] = [star + 1, ++from];
    else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}
