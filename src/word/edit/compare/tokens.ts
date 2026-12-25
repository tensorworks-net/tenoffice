// A text taken apart into what is compared: words, single signs and spaces, objects, ends of paragraphs, and what stands
// between paragraphs. Two that count as the same have the same number, though they may look different.
import { isParagraph, isRichText, type Block, type Embed, type Paragraph, type RichText } from '../../../core/text/text.ts';
import { isMarker } from '../../../core/text/edit/index.ts';
import type { CharacterProps } from '../../../core/text/properties.ts';
import { sectionOf, type FieldStart, type Table } from '../../model.ts';
import { isNested } from '../check.ts';

export interface Run {
  readonly text: string;
  readonly props: CharacterProps;
  readonly places?: readonly Embed[];      // right before it
}

export interface Token {
  readonly key: number;
  readonly weight: number;                 // how much it tells that both have it: its letters
  readonly runs?: readonly Run[];          // one of these: text,
  readonly inline?: { readonly embed: Embed; readonly props: CharacterProps };
  readonly mark?: Paragraph;               // the end of this paragraph
  readonly block?: Embed;                  // a table, or an end of a content control around paragraphs
  readonly places: readonly Embed[];       // bookmarks, comments and the like right before it, which are not compared; those of text are with the runs
}

export interface Tokens {
  readonly all: readonly Token[];
  readonly blocks: readonly { readonly key: number; readonly from: number; readonly to: number; readonly weight: number }[];
  readonly last: readonly Embed[];         // places after all else
}

// Words are of letters and digits, numbers with the points in them; of scripts that put nothing between words every letter is one, with what is on top of it.
const JOINED = '[\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}]', WORD = new RegExp(`(?:(?!${JOINED})[\\p{L}\\p{M}\\p{N}_]|(?<=\\p{N})[.,](?=\\p{N}))+|.(?:[\\p{M}\\p{EMod}\\ufe0f]|\\u200d.)*`, 'gsu');
const LETTER = /.(?:[\p{M}\p{EMod}\ufe0f]|\u200d.)*/gsu;
const isWord = /[\p{L}\p{N}]/u;

export class Tokenizer {
  readonly #numbers = new Map<string, number>();
  readonly #known = new WeakMap<RichText, Tokens>();
  readonly #split: RegExp;

  constructor(byLetter: boolean) {
    this.#split = byLetter ? LETTER : WORD;
  }

  // The number for whatever is described like this.
  number(description: string): number {
    let number = this.#numbers.get(description);
    if (number === undefined) this.#numbers.set(description, (number = this.#numbers.size));
    return number;
  }
  unlikeAny(): number {
    return this.number(`\0${this.#numbers.size}`);
  }

  read(text: RichText): Tokens {
    let result = this.#known.get(text);
    if (!result) this.#known.set(text, (result = this.#read(text)));
    return result;
  }

  #read({ blocks }: RichText): Tokens {
    const all: Token[] = [], stretches: { key: number; from: number; to: number; weight: number }[] = [];
    let places: Embed[] = [];
    const taken = (): readonly Embed[] => {
      const result = places;
      places = [];
      return result;
    };
    for (const block of blocks) {
      const from = all.length;
      if (isParagraph(block)) this.#paragraph(block, (token) => all.push(token), (place) => places.push(place), taken);
      else if (isPlace(block)) places.push(block);
      else all.push({ key: this.number(blockKey(block, this)), weight: block.type === 'table' ? 100 : 20, block, places: taken() });
      const its = all.slice(from);
      if (its.length) stretches.push({ key: this.number(`\0${its.map(({ key }) => key).join()}`), from, to: all.length, weight: its.reduce((sum, { weight }) => sum + weight, 0) });
    }
    return { all, blocks: stretches, last: places };
  }

  #paragraph(paragraph: Paragraph, add: (token: Token) => void, place: (embed: Embed) => void, taken: () => readonly Embed[]): void {
    let runs: Run[] = [];
    const flush = (): void => {
      let run = 0, into = 0;
      for (const [text] of runs.map((one) => one.text).join('').matchAll(this.#split)) {
        const its: Run[] = [];
        for (let left = text.length; left; ) {
          const { text: all, props, places } = runs[run]!, length = Math.min(left, all.length - into);
          if (length) its.push({ text: all.slice(into, into + length), props, ...(places && !into && { places }) });
          [left, into] = [left - length, into + length];
          if (into === all.length) [run, into] = [run + 1, 0];
        }
        add({ key: this.number(text), weight: isWord.test(text) ? text.length : 0, runs: its, places: [] });
      }
      runs = [];
    };
    for (const { text, embed, props } of paragraph.content) {
      if (text !== undefined) {
        const places = taken();
        if (text) runs.push({ text, props, ...(places.length && { places }) });
      } else if (isPlace(embed!)) place(embed!);
      else {
        flush();
        add({ key: this.number(embedKey(embed!)), weight: isMarker(embed!) ? 1 : 8, inline: { embed: embed!, props }, places: taken() });
      }
    }
    flush();
    add({ key: this.number(sectionOf(paragraph.props) ? '\0section' : '\n'), weight: 1, mark: paragraph, places: taken() });
  }
}

// Markers of fields and controls say what the text between them is; the others only where something is.
export const isPlace = (embed: Embed): boolean => isMarker(embed) && !isNested(embed);

// Names that programs make up anew whenever they make a table of contents.
const generated = (instruction: string): string => instruction.trim().replace(/\b_(Toc|Ref|Hlk)\d+/g, '_$1').replace(/\s+/g, ' ');

// Objects are the same if all is, but for the texts within, which are compared by themselves, and for their ids.
function embedKey(embed: Embed): string {
  if (embed.type === 'fieldStart') return `\0field ${generated((embed as FieldStart).instruction)}`;
  return `\0${JSON.stringify(embed, (key, value: unknown) => (key === 'id' ? undefined : isRichText(value) ? 0 : value))}`;
}

function blockKey(block: Exclude<Block, Paragraph>, tokenizer: Tokenizer): string {
  if (block.type !== 'table') return embedKey(block);
  const { rows, columns } = block as unknown as Table;
  return `\0table ${columns.length} ${rows.map((row) => rowKey(row, tokenizer)).join('/')}`;
}

const contentKey = (text: RichText, tokenizer: Tokenizer): string => tokenizer.read(text).blocks.map(({ key }) => key).join(' ');
export const rowKey = ({ props, cells }: Table['rows'][number], tokenizer: Tokenizer): string =>
  `${props.columnsBefore ?? 0} ${cells.map(({ props, content }) => `${cellShape(props)}:${contentKey(content, tokenizer)}`).join('|')}`;
export const cellKey = ({ content }: Table['rows'][number]['cells'][number], tokenizer: Tokenizer): number => tokenizer.number(`\0cell ${contentKey(content, tokenizer)}`);
export const cellShape = ({ span, merge }: Table['rows'][number]['cells'][number]['props']): string => `${span ?? 1}${merge ?? ''}`;

// ---- likeness ----

// How many of the words of two texts are the same, from 0 to 1. Two without words are alike.
export function likeness(a: ReadonlyMap<number, number>, b: ReadonlyMap<number, number>): number {
  let same = 0, all = 0;
  for (const [key, weight] of a) (all += weight, same += Math.min(weight, b.get(key) ?? 0));
  for (const weight of b.values()) all += weight;
  return all ? (2 * same) / all : 1;
}

// The words in some texts, with how much each weighs in all.
export function wordsOf(texts: Iterable<RichText>, tokenizer: Tokenizer): Map<number, number> {
  const words = new Map<number, number>();
  const add = (text: RichText): void => {
    for (const { key, weight, block, runs, inline } of tokenizer.read(text).all) {
      if (block?.type === 'table') for (const { cells } of (block as Table).rows) for (const { content } of cells) add(content);
      else if (runs || inline) words.set(key, (words.get(key) ?? 0) + weight);
    }
  };
  for (const text of texts) add(text);
  return words;
}
