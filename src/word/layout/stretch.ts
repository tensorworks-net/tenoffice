// The view without pages: one column as wide as the window, as on a phone. It is cut into stretches that follow each other
// without a gap, so that it can be made, drawn and corrected piece by piece like pages. A stretch is a `LaidPage` that is
// as high as what is in it, and filled by the same flow. It ends between two blocks or two rows of a table, never in one,
// and where nothing that floats reaches over the end.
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

export const roomOf = ({ width, margin = 0 }: Pageless): Pick<Rect, 'x' | 'width'> => ({ x: margin, width: Math.max(width - 2 * margin, 1) });

// All sections as one, which wants nothing.
export const onlySection = ({ width }: Pageless): Section => {
  const props: SectionProps = { width, height: 0, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0, headerDistance: 0, footerDistance: 0 };
  return { index: 0, props, headers: {}, footers: {} };
};

export const firstStretch: PageStart = { section: 0, at: { block: 0 }, number: 1, lineNumber: 0, notes: [] };

// `known`: a block that a stretch of an earlier version begins with. Ending there lets the rest be taken over, so this one
// may become twice as long to get there.
export function layStretch(context: Context, section: Section, start: PageStart, index: number, known: number | undefined): LaidPage {
  const { source } = context, { width } = section.props, count = context.document.body.blocks.length;
  const { x, width: room } = roomOf(source.options.pageless!), column = { x, y: 0, width: room, height: 0 };
  const facts: PageFacts = {
    number: { value: 1, text: '1' }, pages: undefined, section: 1, sectionPages: undefined, notesByPage: false, endless: true,
    noteNumber: (note) => source.numberOf(note), sizeOf: (...object) => context.sizeOf(...object, facts),
  };
  const page = { index, number: facts.number, section, facts, width, separators: [], lineNumbers: [], notes: [], start };
  const result = (flowed: Flowed | undefined, more: Partial<LaidPage> & Pick<LaidPage, 'height'>): LaidPage => ({
    ...page, body: { ...column, height: more.height }, reach: flowed?.reach ?? start.at.block,
    bands: flowed ? [{ section, columns: [flowed.fragment], ...column, height: flowed.fragment.height }] : [], ...more });

  let flowed: Flowed | undefined;
  if (start.at.block < count) {
    const obstacles = new Obstacles(), above = start.above;
    while (!(flowed = flow({
      context, facts, ...column, height: Infinity, spaceAbove: true, obstacles,
      enough: known === undefined ? { height: ENOUGH } : { height: 2 * ENOUGH, known },
      surroundings: { page: { ...column, x: 0, width }, margin: column, column, endless: true }, ...(above && { above }),
    }, source.body, start.at, count))) obstacles.again();
    if (flowed.next) return result(flowed, { height: flowed.bottom, next: { ...firstStretch, at: flowed.next, above: edgeOf(flowed.above) } });
  }
  const top = flowed?.fragment.height ?? 0;
  if (top >= ENOUGH && source.endnotes(0).length) {
    return result(flowed, { height: top, next: { ...firstStretch, at: { block: count }, endnotes: { index: 0, from: { block: 0 } } } });
  }
  const { height, notes, separators, index: next } = layNotes(context, facts, column, top, start.endnotes?.index ?? 0);
  return result(flowed, { height, notes, separators,
    ...(next !== undefined && { next: { ...firstStretch, at: { block: count }, endnotes: { index: next, from: { block: 0 } } } }) });
}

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
function edgeOf({ after, paragraph }: Above): Above {
  if (!paragraph) return { after };
  const { style, borders, shading, frame, automaticAfter, props: { contextualSpacing, list, indentStart, indentEnd, indentFirst } } = paragraph;
  return { after, paragraph: { style, props: { contextualSpacing, list, indentStart, indentEnd, indentFirst },
    ...(borders && { borders }), ...(shading && { shading }), ...(frame && { frame }), ...(automaticAfter && { automaticAfter }) } };
}
