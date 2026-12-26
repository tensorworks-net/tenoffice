// The view without pages: one column as wide as the window, as on a phone. It is cut into stretches that follow each other
// without a gap, so that it can be made, drawn and corrected piece by piece like pages. A stretch is a `LaidPage` that is
// as high as what is in it, and filled by the same flow. It ends between two blocks or two rows of a table, where nothing
// that floats reaches over the end, or where the document begins a new page: what stood on the page before, a picture at its
// foot for example, stays above the text of the next.
//
// There are no headers, no columns and no page numbers here; the notes come after the text.
import type { Rect } from '../../core/paint/scene.ts';
import type { SectionProps } from '../model.ts';
import type { Context } from './context.ts';
import { flow, type Above, type Flowed } from './flow.ts';
import type { PageFacts } from './format.ts';
import { Obstacles } from './obstacles.ts';
import type { Section } from './sections.ts';
import type { LaidPage, NoteFragment, PageStart, StoryFragment } from './types.ts';

export interface Pageless {
  readonly width: number;                  // of the window, in points
  readonly margin?: number;                // on both sides, by default 0
}

const ENOUGH = 1000;                       // points: about what a window shows

export const roomOf = ({ width, margin = 0 }: Pageless): Pick<Rect, 'x' | 'width'> =>
  ({ x: margin, width: Math.max(width - 2 * margin, 1) });

// All sections as one, which wants nothing.
export const onlySection = ({ width }: Pageless): Section => {
  const props: SectionProps = { width, height: 0, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0,
    headerDistance: 0, footerDistance: 0 };
  return { index: 0, props, headers: {}, footers: {} };
};

export const firstStretch: PageStart = { section: 0, at: { block: 0 }, number: 1, lineNumber: 0, notes: [] };

// `known`: the blocks that stretches of an earlier version begin with. Ending before one lets the rest be taken over, so this
// one may become twice as long to get there, or stay shorter, though not so short that there will be more and more of them.
export function layStretch(context: Context, section: Section, start: PageStart, index: number, known: ReadonlySet<number>): LaidPage {
  const { source } = context, { width } = section.props, count = context.document.body.blocks.length,
    to = source.freshPages.find((block) => block > start.at.block) ?? count;
  const { x, width: room } = roomOf(source.options.pageless!), column = { x, y: 0, width: room, height: 0 };
  const facts = context.anywhere;
  const page = { index, number: facts.number, section, facts, width, separators: [], lineNumbers: [], notes: [], start };
  const result = (flowed: Flowed | undefined, more: Partial<LaidPage> & Pick<LaidPage, 'height'>): LaidPage => ({
    ...page, body: { ...column, height: more.height }, reach: flowed?.reach ?? start.at.block,
    bands: flowed ? [{ section, columns: [flowed.fragment], ...column, height: flowed.fragment.height }] : [], ...more });

  let flowed: Flowed | undefined;
  if (start.at.block < count) {
    const obstacles = new Obstacles(), above = start.above;
    while (!(flowed = flow({
      context, facts, ...column, height: Infinity, spaceAbove: true, breaks: true, obstacles,
      enough: { height: known.size ? 2 * ENOUGH : ENOUGH, least: ENOUGH / 4, known },
      surroundings: { page: { ...column, x: 0, width }, margin: column, column, paper: context.document.section }, ...(above && { above }),
    }, source.body, start.at, to))) obstacles.again();
    const next = flowed.next ?? (to < count ? { block: to } : undefined);
    if (next) {
      const height = Math.max(flowed.bottom, lowest(flowed));
      return result(flowed, { height, next: { ...firstStretch, at: next, above: edgeOf(flowed.above) } });
    }
  }
  const top = flowed ? Math.max(flowed.fragment.height, lowest(flowed)) : 0;
  if (top >= ENOUGH && source.endnotes(0).length) {
    return result(flowed, { height: top, next: { ...firstStretch, at: { block: count }, endnotes: { index: 0, from: { block: 0 } } } });
  }
  const { height, notes, separators, index: next } = layNotes(context, facts, column, top, start.endnotes?.index ?? 0);
  return result(flowed, { height, notes, separators,
    ...(next !== undefined && { next: { ...firstStretch, at: { block: count }, endnotes: { index: next, from: { block: 0 } } } }) });
}

const lowest = ({ fragment: { floats } }: Flowed): number => floats.reduce((most, { y, height }) => Math.max(most, y + height), 0);

// The notes from one on, as many as are enough. `index`: where to go on.
function layNotes(context: Context, facts: PageFacts, { x, width }: Rect, top: number, from: number): { readonly height: number;
  readonly notes: readonly NoteFragment[]; readonly separators: readonly StoryFragment[]; readonly index?: number } {
  const list = context.source.endnotes(0), notes: NoteFragment[] = [];
  if (from >= list.length) return { height: top, notes, separators: [] };
  const line = from ? [] : [{ ...context.separator('endnote', false, width, facts), x, y: top }];
  let y = top + (line[0]?.height ?? 0);
  for (let index = from; index < list.length; index++) {
    if (y >= ENOUGH) return { height: y, notes, separators: line, index };
    const { note, place } = list[index]!, { fragment } = context.cell(context.source.note(note), width, facts);
    notes.push({ note, place, content: { ...fragment, x, y } });
    y += fragment.height;
  }
  return { height: y, notes, separators: line };
}

// No more of the paragraph before than the one after it goes by, so that typing in one leaves the other as it is.
function edgeOf({ after, gone, paragraph }: Above): Above {
  if (!paragraph) return { after };
  const { style, borders, shading, frame, automaticAfter, props } = paragraph,
    { contextualSpacing, list, indentStart, indentEnd, indentFirst } = props;
  return { after, ...(gone && { gone }), paragraph: { style, props: { contextualSpacing, list, indentStart, indentEnd, indentFirst },
    ...(borders && { borders }), ...(shading && { shading }), ...(frame && { frame }), ...(automaticAfter && { automaticAfter }) } };
}
