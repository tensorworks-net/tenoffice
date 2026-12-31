// What a page says of itself to what is on it, for the fields that show it.
import { equal } from '../../core/equal.ts';
import { plainText } from '../../core/text/text.ts';
import type { FieldStart, Note, NoteProps } from '../model.ts';
import { formatNumber } from '../resolve/index.ts';
import type { Context } from './context.ts';
import type { PageFacts, PageNumber } from './format.ts';
import type { Section } from './sections.ts';
import type { PageStart, Quoted, Totals } from './types.ts';

// The page's own answers to fields, noting whether the number of pages was asked for.
export class Facts implements PageFacts {
  number: PageNumber;
  readonly chapterStart?: string;
  readonly section: number;
  readonly notesByPage: boolean;
  readonly #context: Context;
  readonly #totals: Totals | undefined;
  readonly #start: PageStart;
  readonly #rules: NoteProps;
  readonly #here: Note[] = [];             // the footnotes seen on this page, where they are counted by page
  usesTotals = false;
  usesReferences = false;
  readonly quoted: Omit<Quoted, 'text'>[] = [];
  reached: PageStart | undefined;          // where the text of the page ends, once that is known

  constructor(context: Context, { index, props }: Section, number: PageNumber, totals: Totals | undefined, start: PageStart) {
    this.#start = start;
    this.number = number;
    if (props.pageNumbers?.chapterStyle) this.chapterStart = number.text;
    this.section = index + 1;
    this.#context = context;
    this.#totals = totals;
    this.#rules = { ...context.document.settings.footnotes, ...props.footnotes };
    this.notesByPage = this.#rules.restart === 'page';
  }

  // Answered only while headers are laid out. Elsewhere such a field looks back from where it is, and what it found is stored.
  styled: PageFacts['styled'];
  readonly quote = (quote: Omit<Quoted, 'text'>): string | undefined => {
    if (!this.quoted.some((known) => equal(known, quote))) this.quoted.push(quote);
    return this.reached && quoteOf(this.#context, quote, this.#start.at.block, this.reached);
  };

  get pages(): number | undefined { this.usesTotals = true; return this.#totals?.pages; }
  get sectionPages(): number | undefined { this.usesTotals = true; return this.#totals?.sections[this.section - 1]; }

  reference(field: FieldStart): string | undefined {
    this.usesTotals = this.usesReferences = true;
    return this.#totals?.references?.get(field);
  }

  numberAt(field: FieldStart, block = this.#context.source.fieldBlock(field)): PageNumber {
    const { source } = this.#context;
    return block === undefined ? this.number : source.pageNumber(this.number.value, source.sections.list[this.section - 1]!.props, block);
  }

  noteNumber(note: Note): string {
    if (note.type !== 'footnote' || !this.notesByPage || note.mark !== undefined) return this.#context.source.numberOf(note);
    if (!this.#here.includes(note)) this.#here.push(note);
    return formatNumber(this.#here.indexOf(note) + (this.#rules.start ?? 1), this.#rules.format ?? 'decimal');
  }
  sizeOf(...[embed, style, width, turn]: Parameters<PageFacts['sizeOf']>): ReturnType<PageFacts['sizeOf']> { return this.#context.sizeOf(embed, style, width, this, turn); }
}

// What a page's headers repeat of its text.
export function quoteOf({ source }: Context, { style, last, number, scope, digitsOnly }: Omit<Quoted, 'text'>, from: number, to: PageStart): string
  | undefined {
  const block = source.styledBlock(style, from, to.at, last);
  if (block === undefined) return undefined;
  return number ? source.referenceTo(block, scope, digitsOnly) : plainText({ blocks: [source.document.body.blocks[block]!] }).replace(/[\v\f\x0e]/g, ' ').trim();
}
