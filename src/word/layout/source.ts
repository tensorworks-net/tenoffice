// The document as layout reads it: every block with its styles applied, its number, its hidden parts taken out. Made
// anew for each version of a document, from formats that are remembered by the block they are of (`formatter.ts`). A block
// may look different without having been edited, for the numbers in it are counted from the start of the document; its
// `stamp` is what they come to, and tells whether what is remembered is still good.
import type { Drawing, Shape, TextBody } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import type { TextStyle } from '../../core/text/layout.ts';
import { isParagraph, locate, type RichText } from '../../core/text/text.ts';
import type { FieldStart, Note, SectionProps, WordDocument } from '../model.ts';
import { labelReference } from '../fields/numbers.ts';
import { surveyOf } from '../fields/survey.ts';
import { pageNumber } from '../resolve/sequences.ts';
import {
  formatNumber, labelsOf, listOf, placeWith, plainLinksOf, resolveParagraph, resolveRun, styleSheet, type Place, type TextLabels,
} from '../resolve/index.ts';
import type { PageNumber, Story } from './format.ts';
import { Formatter, linksStamp, notesStamp, stampOf, TextStory, type SourceOptions } from './formatter.ts';
import { givenOf, givesNothing, gridOf, NOTHING_GIVEN, type Given } from './given.ts';
import { linkedBoxes, type LinkedBox, type LinkedBoxes } from './linked.ts';
import { NoteNumbers } from './note-numbers.ts';
import type { NoteReference } from './notes.ts';
import { continues, sectionsOf, type Sections } from './sections.ts';
import { onlySection } from './stretch.ts';
import { turnOf, verticalOf, type Turn } from './turn.ts';
import type { Cursor } from './types.ts';

export class Source {
  readonly document: WordDocument;
  readonly options: SourceOptions;
  readonly sections: Sections;
  readonly freshPages: readonly number[];  // the blocks that sections begin with on a page of their own
  readonly body: TextStory;
  readonly formatter: Formatter;
  readonly #notes: NoteNumbers;
  readonly #given: readonly Given[];
  readonly #labels: TextLabels;
  readonly #styled = new Map<string, readonly number[]>();
  readonly #chapters = new Map<number, readonly number[]>();
  readonly #chapterNumbers = new Map<number, string>();
  #fields: WeakMap<FieldStart, number> | undefined;
  #lineNumberStyle: TextStyle | undefined;
  #linked: LinkedBoxes | undefined;

  constructor(document: WordDocument, options: SourceOptions, previous?: Source) {
    this.document = document;
    this.options = options;
    const sheet = styleSheet(document);
    this.formatter = previous?.formatter.sheet === sheet && previous.options === options ? previous.formatter
      : new Formatter(sheet, options);
    const { pageless } = options;
    const sections = sectionsOf(document), { list, starts } = sections;
    this.sections = pageless ? { list: [onlySection(pageless)], starts: [0, document.body.blocks.length] } : sections;
    this.freshPages = list.flatMap((section, i) => (i && !continues(section, list[i - 1]!) ? [starts[i]!] : []));
    // `labelsOf` sees by itself to it that typing does not make it count again.
    const alike = previous && this.formatter === previous.formatter && previous.document.settings === document.settings
      && previous.document.section === document.section
      && previous.#notes.holdsFor(previous.document.body.blocks, document.body.blocks);
    this.#notes = alike ? previous.#notes : new NoteNumbers(document, this.sections, pageless !== undefined);
    this.#labels = labelsOf(document, document.body);
    this.#given = this.#givens();
    this.body = new TextStory(this.formatter, document.body, { labels: this.#labels, given: this.#givenAt(), notes: this.#notes,
      ...(list.some(({ props }) => props.pageNumbers?.chapterStyle) && { chapters: true }) });
  }

  // What each section gives its text.
  #givens(): readonly Given[] {
    const usual = resolveParagraph(this.document, NONE).text.props.size ?? 10;
    const { textRules, plainEastAsianLines } = this.document.settings;
    const writerCells = textRules === 'writer' ? (plainEastAsianLines === 'inGrid' ? 'eastAsian' : 'all') : undefined;
    return this.sections.list.map(({ props }) => givenOf(gridOf(props, usual, writerCells), verticalOf(props.direction) !== undefined, turnOf(props.direction)));
  }
  gridWidth(section: number): number | undefined { return this.#given[section]?.grid?.unit; }
  #givenAt(): (index: number) => Given {
    const { list, starts } = this.sections, all = this.#given;
    if (all.every((given) => given === NOTHING_GIVEN)) return givesNothing;
    let section = 0;
    return (index) => {
      while (index >= starts[section + 1]! && section < list.length - 1) section++;
      while (index < starts[section]!) section--;
      return all[section]!;
    };
  }

  // A text of its own, such as a header.
  story(text: RichText, ownNumber?: string, place?: Place, given = givesNothing): Story {
    return this.formatter.story(text, { labels: labelsOf(this.document, text), given,
      ...(ownNumber !== undefined && { ownNumber }), ...(place && { place }) });
  }
  // What a shape holds.
  textOf(shape: Drawing, text: RichText): Story {
    const { style, body } = shape.type === 'shape' ? shape : NO_SHAPE, color = style?.font?.color, given = entryOf(IN_SHAPES, body?.direction ?? 'horizontal') ?? ACROSS; // others may send any word for it
    return this.story(text, undefined, color && placeWith(color), () => given);
  }
  // Notes stand in the grid of their section, as headers and shapes do not.
  note(note: Note, number = this.numberOf(note)): Story {
    const given = this.#given[this.#notes.sectionOf(note)] ?? NOTHING_GIVEN;
    return this.story(note.content, number, undefined, () => given);
  }

  // The boxes that share the text of one, or none if it has its own.
  linked({ textFlow }: Shape): readonly LinkedBox[] {
    return (textFlow && (this.#linked ??= linkedBoxes(this.document)).get(textFlow)) ?? [];
  }
  // Those that show another text than in an earlier version. Nothing to look for if nobody has asked for any.
  linkedAnew(previous: Source): readonly LinkedBox[] {
    if (!previous.#linked?.size) return [];
    this.#linked = linkedBoxes(this.document);
    const before = [...new Set(previous.#linked.values())];
    return [...new Set(this.#linked.values())].filter((boxes) => !before.some((old) => old.length === boxes.length
      && old.every(({ shape }, i) => shape === boxes[i]!.shape))).flat();
  }

  // Whether all numbers in the text are those of an earlier version.
  countsAs(previous: Source): boolean { return this.#labels === previous.#labels && this.hasNotesOf(previous); }
  hasNotesOf(previous: Source): boolean { return this.#notes === previous.#notes; }

  // What a block shows that is decided elsewhere: the numbers in it.
  stamp(index: number): string {
    const block = this.document.body.blocks[index]!;
    return stampOf(block, index, this.#labels) + linksStamp(plainLinksOf(this.document, this.document.body), index)
      + notesStamp(block, this.#notes);
  }

  // The paragraphs of a style, by its name or, for headings, its level; by index.
  #styledBlocks(name: string): readonly number[] {
    let found = this.#styled.get(name);
    if (!found) {
      const { styles, body } = this.document, wanted = (/^[1-9]$/.test(name) ? `heading ${name}` : name).toLowerCase();
      const ids = new Set(Object.keys(styles).filter((id) => {
        const style = entryOf(styles, id)!;
        return style.type === 'paragraph' && (id.toLowerCase() === wanted || style.name.toLowerCase() === wanted
          || (/^[1-9]$/.test(name) && id.toLowerCase() === `heading${name}`)
          || style.aliases?.split(',').some((alias) => alias.trim().toLowerCase() === wanted));
      }));
      found = body.blocks.flatMap((block, i) => (isParagraph(block) && ids.has(block.props.style ?? '')
        && block.content.some(({ text }) => text?.trim()) ? [i] : []));
      this.#styled.set(name, found);
    }
    return found;
  }
  styledBlock(name: string, from: number, to: Cursor, last: boolean): number | undefined {
    return blockAt(this.#styledBlocks(name), from, to, last);
  }
  labelOf(index: number): string { return this.#labels.paragraphs.get(index)?.text ?? ''; }
  referenceTo(index: number, scope?: 'plain' | 'full', digitsOnly?: boolean): string {
    return labelReference(this.document, this.#labels.paragraphs.get(index), scope ?? 'own', digitsOnly);
  }

  // The numbers beside lines have a style of their own.
  get lineNumberStyle(): TextStyle {
    const { document } = this, style = Object.entries(document.styles).find(([, { name }]) => name === 'line number')?.[0];
    return (this.#lineNumberStyle ??= resolveRun(document, style === undefined ? NONE : { style }, resolveParagraph(document, NONE)).style);
  }

  numberOf(note: Note): string { return this.#notes.numberOf(note); }
  get hasFootnotes(): boolean { return this.#notes.hasFootnotes; }

  // Those that come after the last section, or after a section that has its own at its end.
  endnotes(section: number): readonly NoteReference[] { return this.#notes.endnotesAfter(section); }

  // In the text a number looks back from its block. In headers and footers it
  // takes the first chapter on the page, once the end of the page is known.
  pageNumber(value: number, { pageNumbers: { format, chapterStyle, chapterSeparator } = {} }: SectionProps, block: number, end?: Cursor): PageNumber {
    const show = this.document.settings.textRules === 'writer' ? formatNumber : pageNumber;
    const text = format ? show(value, format) : String(value), chapter = chapterStyle ? this.#chapter(chapterStyle, block, end) : '';
    return { value, text: chapter ? `${chapter}${entryOf(CHAPTER_SEPARATORS, chapterSeparator ?? 'hyphen') ?? '-'}${text}` : text };
  }

  // A nested field is in the chapter of its containing table or text box.
  fieldBlock(field: FieldStart): number | undefined {
    if (!this.#fields) {
      this.#fields = new WeakMap();
      for (const { field, at } of surveyOf(this.document).fields) if (at.part === 'body' && typeof at.path[1] === 'number')
        this.#fields.set(field, locate(this.document.body, at.path[1]).index);
    }
    return this.#fields.get(field);
  }

  // Word looks for the heading style's own list and level. An unnumbered
  // heading, a different list on the paragraph, or a fixed label such as
  // "Appendix" does not begin a chapter (word-page-number-formats2 C12–C15).
  #chapter(level: number, block: number, end?: Cursor): string {
    let chapters = this.#chapters.get(level);
    if (!chapters) {
      const { document } = this;
      chapters = this.#styledBlocks(String(level)).filter((index) => {
        const paragraph = document.body.blocks[index]!, label = this.#labels.paragraphs.get(index);
        if (!label || !isParagraph(paragraph) || !paragraph.props.style || !/%[1-9]/.test(label.level.text)) return false;
        const list = listOf(document, { style: paragraph.props.style });
        return label.list === list?.id && label.numbers.length === list.level + 1;
      });
      this.#chapters.set(level, chapters);
    }
    const heading = blockAt(chapters, block, end);
    if (heading === undefined) return '';
    let chapter = this.#chapterNumbers.get(heading);
    if (chapter === undefined) this.#chapterNumbers.set(heading, (chapter = this.referenceTo(heading, 'plain')));
    return chapter;
  }
}

// First (or last) occurrence on the page, falling back to the one just
// before it. A book can have thousands of headings and ask on every page.
function blockAt(blocks: readonly number[], from: number, to?: Cursor, last = false): number | undefined {
  const end = to ? to.block + (to.offset || to.row ? 1 : 0) : from + 1;
  const before = last ? end : from;
  let lo = 0, hi = blocks.length;
  while (lo < hi) {
    const middle = (lo + hi) >>> 1;
    if (blocks[middle]! < before) lo = middle + 1;
    else hi = middle;
  }
  return !last && lo < blocks.length && blocks[lo]! < end ? blocks[lo] : blocks[lo - 1];
}

const NONE = Object.freeze({});
const NO_SHAPE: Pick<Shape, 'style' | 'body'> = {};
const givenIn = (turn: Turn | undefined): Given => givenOf(undefined, false, turn), ACROSS = givenIn(undefined), DOWN = givenIn(90), UP = givenIn(270);
const IN_SHAPES: Readonly<Record<NonNullable<TextBody['direction']>, Given>> = { horizontal: ACROSS, rotated90: DOWN, rotated270: UP, eastAsian: DOWN, mongolian: DOWN, stacked: DOWN, stackedRtl: DOWN };
const CHAPTER_SEPARATORS: Readonly<Record<string, string>> = { hyphen: '-', period: '.', colon: ':', emDash: '\u2014', enDash: '\u2013' };
