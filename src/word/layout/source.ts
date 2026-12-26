// The document as layout reads it: every block with its styles applied, its number, its hidden parts taken out. Made
// anew for each version of a document, from formats that are remembered by the block they are of (`formatter.ts`). A block
// may look different without having been edited, for the numbers in it are counted from the start of the document; its
// `stamp` is what they come to, and tells whether what is remembered is still good.
import type { Drawing, Shape, TextBody } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import type { TextStyle } from '../../core/text/layout.ts';
import { isParagraph, type Block, type RichText } from '../../core/text/text.ts';
import type { Note, SectionProps, WordDocument } from '../model.ts';
import {
  formatNumber, labelsOf, placeWith, plainLinksOf, resolveParagraph, resolveRun, styleSheet, type Place, type TextLabels,
} from '../resolve/index.ts';
import type { PageNumber, Story } from './format.ts';
import { Formatter, linksStamp, notesStamp, stampOf, TextStory, type SourceOptions } from './formatter.ts';
import { givenOf, givesNothing, gridOf, NOTHING_GIVEN, type Given } from './given.ts';
import { linkedBoxes, type LinkedBox, type LinkedBoxes } from './linked.ts';
import { NoteNumbers, notesIn } from './note-numbers.ts';
import type { NoteReference } from './notes.ts';
import { continues, sectionsOf, type Sections } from './sections.ts';
import { onlySection } from './stretch.ts';
import { turnOf, verticalOf, type Turn } from './turn.ts';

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
    // Typing changes no numbers of notes, so they are not counted again after every key. `labelsOf` sees to its own.
    const alike = previous && this.formatter === previous.formatter && previous.document.settings === document.settings
      && previous.document.section === document.section
      && notesAlike(previous.document.body.blocks, document.body.blocks);
    this.#notes = alike ? previous.#notes : new NoteNumbers(document, this.sections, pageless !== undefined);
    this.#labels = labelsOf(document, document.body);
    this.#given = this.#givens();
    this.body = new TextStory(this.formatter, document.body, { labels: this.#labels, given: this.#givenAt(), notes: this.#notes });
  }

  // What each section gives its text.
  #givens(): readonly Given[] {
    const usual = resolveParagraph(this.document, NONE).text.props.size ?? 10;
    return this.sections.list.map(({ props }) => givenOf(gridOf(props, usual), verticalOf(props.direction) !== undefined, turnOf(props.direction)));
  }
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
    const { style, body } = shape.type === 'shape' ? shape : NO_SHAPE, color = style?.font?.color, given = IN_SHAPES[body?.direction ?? 'horizontal'];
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
  styled(name: string): readonly number[] {
    let found = this.#styled.get(name);
    if (!found) {
      const { styles, body } = this.document, wanted = (/^[1-9]$/.test(name) ? `heading ${name}` : name).toLowerCase();
      const ids = new Set(Object.keys(styles).filter((id) => entryOf(styles, id)!.type === 'paragraph'
        && (id.toLowerCase() === wanted || entryOf(styles, id)!.name.toLowerCase() === wanted)));
      found = body.blocks.flatMap((block, i) => (isParagraph(block) && ids.has(block.props.style ?? '')
        && block.content.some(({ text }) => text?.trim()) ? [i] : []));
      this.#styled.set(name, found);
    }
    return found;
  }
  labelOf(index: number): string { return this.#labels.paragraphs.get(index)?.text ?? ''; }

  // The numbers beside lines have a style of their own.
  get lineNumberStyle(): TextStyle {
    const { document } = this, style = Object.entries(document.styles).find(([, { name }]) => name === 'line number')?.[0];
    return (this.#lineNumberStyle ??= resolveRun(document, style === undefined ? NONE : { style }, resolveParagraph(document, NONE)).style);
  }

  numberOf(note: Note): string { return this.#notes.numberOf(note); }
  get hasFootnotes(): boolean { return this.#notes.hasFootnotes; }

  // Those that come after the last section, or after a section that has its own at its end.
  endnotes(section: number): readonly NoteReference[] { return this.#notes.endnotesAfter(section); }

  // Of the page that begins with this block.
  pageNumber(value: number, { pageNumbers: { format, chapterStyle, chapterSeparator } = {} }: SectionProps, block: number): PageNumber {
    const text = format ? formatNumber(value, format) : String(value), chapter = chapterStyle ? this.#chapter(chapterStyle, block) : '';
    return { value, text: chapter ? `${chapter}${entryOf(CHAPTER_SEPARATORS, chapterSeparator ?? 'hyphen') ?? '-'}${text}` : text };
  }

  // The number of the heading the block is, or comes after: '2.1' of 'Section 2.1:'.
  #chapter(level: number, block: number): string {
    const heading = this.styled(String(level)).findLast((index) => index <= block);
    return heading === undefined ? '' : /([\p{L}\p{N}](?:[^\s]*[\p{L}\p{N}])?)[^\p{L}\p{N}]*$/u.exec(this.labelOf(heading))?.[1] ?? '';
  }
}

const NONE = Object.freeze({});
const NO_SHAPE: Pick<Shape, 'style' | 'body'> = {};
const givenIn = (turn: Turn | undefined): Given => givenOf(undefined, false, turn), ACROSS = givenIn(undefined), DOWN = givenIn(90), UP = givenIn(270);
const IN_SHAPES: Readonly<Record<NonNullable<TextBody['direction']>, Given>> = { horizontal: ACROSS, rotated90: DOWN, rotated270: UP, eastAsian: DOWN, mongolian: DOWN, stacked: DOWN, stackedRtl: DOWN };
const CHAPTER_SEPARATORS: Readonly<Record<string, string>> = { hyphen: '-', period: '.', colon: ':', emDash: '\u2014', enDash: '\u2013' };

// Whether two versions of a text differ in nothing that the numbers of notes go by.
const notesAlike = (before: readonly Block[], after: readonly Block[]): boolean =>
  before.length === after.length && before.every((block, i) => {
    const now = after[i]!;
    return block === now || ((isParagraph(block) ? isParagraph(now) && block.props === now.props : block.type === now.type)
      && !notesIn(block).length && !notesIn(now).length);
  });
