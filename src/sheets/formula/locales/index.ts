// Formulas as people of another country type and read them: 'SUMME(A1:A9;1,5)' for 'SUM(A1:A9,1.5)'. Workbooks have the
// English ones. The separators are known for every country; the words are in a table for each language, to be loaded with
// `loadWords`. Without them, and in languages that have none, the words are English.
import { entryOf } from '../../../core/entries.ts';
import { separatorsOf } from '../../number/locale.ts';
import { rewrite } from '../tokens.ts';

export interface FormulaWords {
  readonly yes: string;
  readonly no: string;
  readonly errors: Readonly<Record<string, string>>;           // by the English ones, if they differ
  readonly parts: Readonly<Record<string, string>>;            // of tables
  readonly columns: string;                                    // what stands between the columns of an array
  readonly functions: string;                                  // 'SUM SUMME,IF WENN,…'
}

const TABLES: Readonly<Record<string, () => Promise<{ readonly WORDS: FormulaWords }>>> = {
  de: () => import('./de.ts'),
  fr: () => import('./fr.ts'),
};

interface Words {
  readonly columns: string;
  readonly toLocal: Dictionary;
  readonly toEnglish: Dictionary;
}
interface Dictionary {
  readonly functions: ReadonlyMap<string, string>;             // in capitals
  readonly others: ReadonlyMap<string, string>;                // logical values, errors and parts of tables, in capitals
}

const loaded = new Map<string, Words>();
const languageOf = (locale: string): string => locale.toLowerCase().split(/[-_]/)[0]!;
const wordsOf = (locale: string | undefined): Words | undefined => (locale ? loaded.get(languageOf(locale)) : undefined);

// Whether there are words for a language, which are known from then on.
export async function loadWords(locale: string): Promise<boolean> {
  const language = languageOf(locale), load = entryOf(TABLES, language);
  if (!load) return false;
  if (!loaded.has(language)) loaded.set(language, wordsFrom((await load()).WORDS));
  return true;
}

function wordsFrom({ yes, no, errors, parts, columns, functions }: FormulaWords): Words {
  const names = functions.replace(/\n/g, '').split(',').map((pair) => pair.split(' ') as [string, string]);
  const others = Object.entries({ TRUE: yes, FALSE: no, ...errors, ...parts });
  const turned = (pairs: readonly (readonly [string, string])[]) => new Map(pairs.map(([english, local]) => [local.toUpperCase(), english]));
  return {
    columns,
    toLocal: { functions: new Map(names), others: new Map(others.map(([english, local]) => [english.toUpperCase(), local])) },
    toEnglish: { functions: turned(names), others: turned(others) },
  };
}

// ---- one word ----

export const localName = (name: string, locale: string | undefined): string =>
  wordsOf(locale)?.toLocal.functions.get(name.toUpperCase()) ?? name;

// TRUE, an error, or a part of a table ('#All').
export const localWord = (word: string, locale: string | undefined): string =>
  wordsOf(locale)?.toLocal.others.get(word.toUpperCase()) ?? word;

// ---- to read ----

export function toLocal(formula: string, locale: string | undefined): string {
  const words = wordsOf(locale), comma = hasDecimalComma(locale);
  if (!words && !comma) return formula;
  const other = (text: string): string => localWord(text, locale);
  let depth = 0;
  return rewrite(formula, ({ type, text }) => {
    switch (type) {
      case 'function': return localName(text, locale);
      case 'logical': return other(text);
      case 'error': return text.replace(/#[A-Z\d_/]+[!?]?(?=[^#']*$)/i, other);       // perhaps with a sheet in front
      case 'table': return inTable(text, other, comma ? [',', ';'] : undefined);
      case 'number': return comma ? text.replace('.', ',') : text;
      case ',': return !comma ? text : depth ? words?.columns ?? '\\' : ';';
      case '{': depth++; return text;
      case '}': depth--; return text;
      default: return text;
    }
  });
}

const hasDecimalComma = (locale: string | undefined): boolean => locale !== undefined && separatorsOf(locale).decimal === ',';

// Special parts, '[#All]', and what stands between brackets, ']…['. The names of columns stay.
function inTable(text: string, other: (part: string) => string, separators: readonly [string, string] | undefined): string {
  return text
    .replace(/\[(#[^[\]']+)\]/g, (_, part: string) => `[${other(part)}]`)
    .replace(/\]( *)([,;])( *)(?=\[)/g, (whole, before: string, mark: string, after: string) =>
      (mark === separators?.[0] ? `]${before}${separators[1]}${after}` : whole));
}

// ---- typed ----

// What is typed, as an English formula, and where its positions are there and the other way round. Whatever is no word or
// separator of the country stays, so that English functions can be typed as well.
export interface Reading {
  readonly formula: string;
  toEnglish(at: number): number;
  toLocal(at: number): number;
}

const WORD = '[\\p{L}_\\\\][\\p{L}\\p{M}\\p{N}_.\\\\?]*';
const PARTS = new RegExp(
  `"(?:[^"]|"")*"?|'(?:[^']|'')*'?|(?<sheet>${WORD}!)|(?<name>${WORD}(?=\\())|(?<word>${WORD})?(?<table>\\[(?:'.|[^[\\]']|\\[(?:'.|[^[\\]'])*\\]?)*\\]?)`
  + `|(?<other>#(?:N/A|DIV/0!|[\\p{L}0-9_]+[!?]?)|${WORD})|(?<mark>[{};,.\\\\])`, 'gu');

export function fromLocal(text: string, locale: string | undefined): Reading {
  const words = wordsOf(locale), comma = hasDecimalComma(locale);
  const same = (at: number): number => at;
  if (!words && !comma) return { formula: text, toEnglish: same, toLocal: same };
  const other = (part: string): string => words?.toEnglish.others.get(part.toUpperCase()) ?? part;
  const steps: { readonly local: number; readonly english: number }[] = [{ local: 0, english: 0 }];     // where something begins
  let formula = '', done = 0, depth = 0;
  const put = (at: number, part: string, instead: string): void => {
    if (part === instead) return;
    formula += text.slice(done, at);
    steps.push({ local: at, english: formula.length });
    formula += instead;
    done = at + part.length;
    steps.push({ local: done, english: formula.length });
  };
  for (const { 0: part, index: at, groups = {} } of text.matchAll(PARTS)) {
    const { name, table, other: word, mark } = groups;
    if (name) put(at, name, words?.toEnglish.functions.get(name.toUpperCase()) ?? name);
    else if (table) put(at + part.length - table.length, table, inTable(table, other, comma ? [';', ','] : undefined));
    else if (word) put(at, word, depth && comma ? word.split(/[.\\]/).map(other).join() : other(word));       // '{WAHR.FALSCH}'
    else if (mark === '{') depth++;
    else if (mark === '}') depth--;
    else if (mark && comma) put(at, mark, mark === ',' ? '.' : depth ? (mark === ';' ? ';' : ',') : mark === ';' ? ',' : mark);
  }
  formula += text.slice(done);
  // Within something that was replaced, there is only its beginning and its end.
  const across = (from: 'local' | 'english', to: 'local' | 'english') => (at: number): number => {
    const index = steps.findLastIndex((step) => step[from] <= at), step = steps[index]!, next = steps[index + 1];
    const there = step[to] + at - step[from];
    return next ? Math.min(there, next[to]) : there;
  };
  return { formula, toEnglish: across('local', 'english'), toLocal: across('english', 'local') };
}
