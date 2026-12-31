// Sections and the pages they ask for: where each begins and ends in the body, which headers it has, and where on a
// page its margins and columns are.
import type { Rect } from '../../core/paint/scene.ts';
import { isParagraph } from '../../core/text/text.ts';
import { sectionOf, type PageVariants, type SectionProps, type Settings, type WordDocument } from '../model.ts';
import { turnOf } from './turn.ts';

export interface Section {
  readonly index: number;
  readonly props: SectionProps;
  readonly headers: PageVariants;          // those of earlier sections included, where this one has none of its own
  readonly footers: PageVariants;
}

export interface Sections {
  readonly list: readonly Section[];
  readonly starts: readonly number[];      // the block each begins with, and at the end the number of blocks
}

const known = new WeakMap<SectionProps, Section>();

export function sectionsOf(document: WordDocument): Sections {
  const list: Section[] = [], starts = [0];
  const add = (props: SectionProps, end: number) => {
    const before = list.at(-1);
    const index = list.length, headers = { ...before?.headers, ...props.headers }, footers = { ...before?.footers, ...props.footers };
    let section = known.get(props);
    if (!section || section.index !== index || !sameVariants(section.headers, headers) || !sameVariants(section.footers, footers)) {
      section = { index, props, headers, footers };
      known.set(props, section);
    }
    list.push(section);
    starts.push(end);
  };
  const { blocks } = document.body;
  for (let i = 0; i < blocks.length - 1; i++) { // the last paragraph's section would be the document's own
    const block = blocks[i];
    const props = isParagraph(block) ? sectionOf(block.props) : undefined;
    if (props) add(props, i + 1);
  }
  add(document.section, blocks.length);
  return { list, starts };
}

const sameVariants = (a: PageVariants, b: PageVariants): boolean => a.default === b.default && a.first === b.first && a.even === b.even;

// Whether a section can begin in the middle of a page. One on other paper cannot, whatever it says.
const samePaper = (a: SectionProps, b: SectionProps): boolean =>
  a.width === b.width && a.height === b.height && turnOf(a.direction) === turnOf(b.direction);
export const continues = (section: Section, before: Section): boolean =>
  section.props.start === 'continuous' && samePaper(section.props, before.props);

// Word uses a column left over on this page only if the new section has as many (tdf135343).
export const continuesInColumn = (section: Section, before: Section): boolean =>
  section.props.start === 'nextColumn' && section.props.columns?.count === before.props.columns?.count && samePaper(section.props, before.props);

// Which of a section's headers a page shows.
export function variantOf(section: Section, first: boolean, number: number, settings: Settings): 'first' | 'even' | 'default' {
  if (first && section.props.firstPageDiffers) return 'first';
  return settings.evenAndOddHeaders && number % 2 === 0 ? 'even' : 'default';
}

// What holds on a page of it.
export const propsOn = ({ props }: Section, first: boolean): SectionProps => (!first && props.laterPages ? { ...props, ...props.laterPages } : props);

// The room inside the margins, before a tall header or footer takes from it.
export function marginBox(props: SectionProps, number: number, settings: Settings): Rect {
  let { marginLeft: left, marginRight: right } = props;
  let top = Math.abs(props.marginTop);
  const gutter = props.gutter ?? 0, mirrored = settings.mirrorMargins === true;
  if (settings.gutterAtTop && !mirrored) top += gutter;
  else if (props.rtl && !mirrored || props.gutterSide === 'right') right += gutter;
  else left += gutter;
  if (mirrored && number % 2 === 0) [left, right] = [right, left];
  return { x: left, y: top, width: Math.max(props.width - left - right, 1),
    height: Math.max(props.height - top - Math.abs(props.marginBottom), 1) };
}

export interface ColumnBox {
  readonly x: number;
  readonly width: number;
  readonly missing?: boolean;
}

// The columns in the order they are filled: from the right in a section that runs that way.
export function columnBoxes(props: Pick<SectionProps, 'columns' | 'rtl'>, { x, width }: Pick<Rect, 'x' | 'width'>): readonly ColumnBox[] {
  const { count = 1, gap = 0, widths } = props.columns ?? {};
  const own = widths && widths.length > 1 ? widths : undefined;
  const number = own ? own.length : Math.max(1, Math.min(count, Math.floor((width + gap) / (gap + 1)) || 1));
  const even = (width - gap * (number - 1)) / number;
  const boxes: ColumnBox[] = [];
  let left = 0;
  for (let i = 0; i < number; i++) {
    const columnWidth = Math.max(own?.[i]?.width ?? even, 1);
    boxes.push({ x: props.rtl ? x + width - left - columnWidth : x + left, width: columnWidth, ...(i > 0 && own?.[i]?.missing && { missing: true }) });
    left += columnWidth + (own?.[i]?.gap ?? gap);
  }
  return boxes;
}

// Those of the footnotes below the text (word-stops-note-numbers.docx NT16).
export const noteBoxes = (props: SectionProps, across: Pick<Rect, 'x' | 'width'>): readonly ColumnBox[] =>
  columnBoxes(props.noteColumns ? { ...props, columns: { count: props.noteColumns, gap: props.columns?.gap ?? 36 } } : props, across);
