// Sections: stretches of the body with pages of their own. Each is described on the paragraph that ends it, the last one on the
// document. A section without a header has that of the one before.
import { chain, inLetters, type Op, type TextOp } from '../../core/document/op.ts';
import { newId, setProps } from '../../core/document/patch.ts';
import { entryOf } from '../../core/entries.ts';
import { thereIs } from '../../core/error.ts';
import { mapOffset, patch, type Patch } from '../../core/text/delta.ts';
import { caret, difference, edited, isUnmarkedEnd, keeping, newMark, omit, paragraphsIn, rangeOf, select, splitParagraph, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import { isParagraph, locate, paragraph, richText, textLength, type RichText } from '../../core/text/text.ts';
import { sectionOf, type PageVariants, type SectionProps, type WordDocument } from '../model.ts';
import { builtInStyle } from './context.ts';

const KINDS = ['headers', 'footers'] as const;

export interface SectionAt {
  readonly props: SectionProps;
  readonly index: number;
  readonly from: number;                   // in the body
  readonly to: number;                     // after the mark of its last paragraph
  readonly last: boolean;                  // it is described on the document
}

export function sectionsOf(document: WordDocument): SectionAt[] {
  const sections: SectionAt[] = [];
  let from = 0;
  for (const { paragraph, end } of paragraphsIn(document.body, 0, Infinity)) {
    const props = sectionOf(paragraph.props);
    if (!props) continue;
    sections.push({ props, index: sections.length, from, to: end, last: false });
    from = end;
  }
  return [...sections, { props: document.section, index: sections.length, from, to: textLength(document.body), last: true }];
}

// The sections that the selection is in. In a header, a note or a comment that is none; those are of the document.
export function sectionsIn(document: WordDocument, selection: TextSelection): SectionAt[] {
  const [a, b] = [selection.anchor, selection.focus].map(({ path, offset }) => (path[0] !== 'body' ? undefined : path.length === 1 ? offset : path[1] as number));
  if (a === undefined || b === undefined) return [];
  const from = Math.min(a, b), to = Math.max(a, b);
  return sectionsOf(document).filter((section, i, all) => section.from <= Math.max(from, to - 1) && (from < section.to || i === all.length - 1));
}

// `headers` and `footers` are given as a whole, though of the last section only what differs is set.
function change(document: WordDocument, { props, to, last }: SectionAt, by: Patch<SectionProps>): Op[] {
  if (!last) {
    const section = patch(props, by);
    return section === props ? [] : edited(['body'], [{ at: to - 1, retain: 1, paragraph: { section } }]);
  }
  return KINDS.reduce<Op[]>((ops, kind) => (by[kind] ? [...ops, ...setProps<PageVariants>(document, ['section', kind], difference(props[kind] ?? {}, by[kind]) ?? {})] : ops),
    setProps<SectionProps>(document, ['section'], omit(by, ...KINDS.filter((kind) => by[kind]))));
}

// Page size, margins, numbers, borders and so on, of the sections the selection is in, of those and all after them, or of all.
export function setSectionProps(document: WordDocument, selection: TextSelection, by: Patch<SectionProps> | ((props: SectionProps) => Patch<SectionProps>), scope: 'selection' | 'onward' | 'document' = 'selection'): TextEdit {
  const chosen = sectionsIn(document, selection), first = chosen[0]?.index ?? 0;
  const sections = scope === 'selection' ? chosen : sectionsOf(document).slice(scope === 'onward' ? first : 0);
  return { ops: sections.flatMap((section) => {
    const changes = typeof by === 'function' ? by(section.props) : by;
    // Margins that are set are for all pages, and count.
    return change(document, section, Object.keys(changes).some((key) => SIZES.test(key)) ? { ...takenBack(section.props), ...changes } : changes);
  }), selection };
}

const SIZES = /^(width|height|margin|headerDistance|footerDistance)/;
const takenBack = (props: SectionProps): Patch<SectionProps> => Object.fromEntries((['laterPages', 'headerRoom', 'footerRoom'] as const).filter((key) => props[key]).map((key) => [key, null]));

// All pages have what the document says.
export const withoutBackgrounds = (document: WordDocument): Op[] => sectionsOf(document).flatMap((section): Op[] => {
  const { background, laterPages } = section.props;
  if (!background && !laterPages?.background) return [];
  const { background: _, ...later } = laterPages ?? {};
  return change(document, section, { background: null, ...(laterPages && { laterPages: Object.keys(later).length ? later : null }) });
});

// On its side, or back: the margins turn with the page.
export const setOrientation = (document: WordDocument, selection: TextSelection, landscape: boolean, scope?: 'selection' | 'onward' | 'document'): TextEdit =>
  setSectionProps(document, selection, ({ width, height, marginTop, marginBottom, marginLeft, marginRight }) => (width > height === landscape ? { landscape: landscape || null } : {
    width: height, height: width, landscape: landscape || null, marginTop: marginLeft, marginRight: marginTop, marginBottom: marginRight, marginLeft: marginBottom,
  }), scope);

// ---- breaks ----

// The caret's paragraph ends one section, and another begins after it, which is as the one it was in.
export function insertSectionBreak(document: WordDocument, selection: TextSelection, start: NonNullable<SectionProps['start']> = 'nextPage'): TextEdit {
  const { path } = selection.focus;
  if (path.length !== 1 || path[0] !== 'body' || selection.anchor.path.length !== 1) return { ops: [], selection };
  const { offset } = selection.focus, [at] = paragraphsIn(document.body, offset, offset), before = at && document.body.blocks[at.index - 1];
  // At the start of a paragraph it is the one before that ends the section.
  if (at && offset === at.start && isParagraph(before) && !before.open && !before.props.section) return { ops: endSection(document, at.start - 1, start), selection };
  return chain(document, selection,
    (document, selection) => splitParagraph(document, selection),
    (document, selection) => ({ ops: endSection(document, [...paragraphsIn(document.body, selection.focus.offset, selection.focus.offset)][0]!.start - 1, start), selection }));
}

// Makes the mark at an offset the end of a section.
function endSection(document: WordDocument, mark: number, start: NonNullable<SectionProps['start']>): Op[] {
  const section = sectionsOf(document).find(({ to, last }) => mark < to || last)!;
  return [...change(document, section, { start, headers: null, footers: null }), ...edited(['body'], [{ at: mark, retain: 1, paragraph: { section: section.props } }])];
}

// Takes away the break after the section that the caret is in: its text becomes part of the next one.
export function removeSectionBreak(document: WordDocument, selection: TextSelection): TextEdit {
  const section = sectionsIn(document, selection).at(-1);
  if (!section || section.last) return { ops: [], selection };
  return { ops: [...edited(['body'], [{ at: section.to - 1, retain: 1, paragraph: { section: null } }]), ...keepHeaders(document, [section.index])], selection };
}

// When sections go, the next one that stays keeps the headers it had from them.
function keepHeaders(document: WordDocument, gone: readonly number[]): Op[] {
  const sections = sectionsOf(document);
  return gone.filter((index) => !gone.includes(index + 1)).flatMap((index) => {
    const next = sections[index + 1];
    if (!next) return [];
    const by: Record<string, unknown> = {};
    for (const kind of KINDS) {
      const all: Record<string, string> = {};
      for (const variant of ['default', 'first', 'even'] as const) {
        const id = headerId(sections, next.index, kind, variant);
        if (id !== undefined) all[variant] = id;
      }
      if (Object.keys(all).length) by[kind] = all;
    }
    return change(document, next, by);
  });
}

// What it takes besides, if operations delete the ends of sections.
export function headersKept(document: WordDocument, ops: readonly Op[]): Op[] {
  const inBody = inLetters(document, ops).filter((op): op is TextOp => 'delta' in op && op.path.length === 1 && op.path[0] === 'body');
  if (!inBody.some(({ delta }) => delta.some((item) => 'delete' in item))) return [];
  const goes = ({ to, last }: SectionAt): boolean => !last && inBody.reduce<number | undefined>((at, { delta }) => (at === undefined ? at : mapOffset(delta, at, 1, true)), to - 1) === undefined;
  return keepHeaders(document, sectionsOf(document).filter(goes).map(({ index }) => index));
}

// ---- columns ----

// Columns for the sections the selection is in; if only a part of one is selected, for that part alone.
export function setColumns(document: WordDocument, selection: TextSelection, columns: NonNullable<SectionProps['columns']>): TextEdit {
  return chain(document, selection, isolate, (document, selection) => setSectionProps(document, selection, { columns: columns.count > 1 || columns.widths ? columns : { count: 1, gap: columns.gap } }));
}

// Gives the selected paragraphs and tables a section of their own, if they are not all of one. It ends with a paragraph, for after a
// table that is the next one.
function isolate(document: WordDocument, selection: TextSelection): TextEdit {
  const { body } = document, sections = sectionsIn(document, selection), { path, from, to } = rangeOf(document, selection);
  if (path.length !== 1 || from === to || sections.length !== 1) return { ops: [], selection };
  const { index, offset } = locate(body, from), start = from - offset, last = [...paragraphsIn(body, from, to)].at(-1) ?? [...paragraphsIn(body, to, Infinity)][0], section = sections[0]!;
  if (!last) return { ops: [], selection };
  const unmarked = [start, last.end].filter((at) => at < section.to && isUnmarkedEnd(body, at));
  if (unmarked.length) {
    const ops = edited(path, unmarked.map((at) => ({ at, insert: [newMark()] }))), by = start === unmarked[0] ? 1 : 0;
    return chain(document, selection, () => ({ ops, selection: select(path, from + by, to + by) }), isolate);
  }
  return chain(document, selection,
    (document) => ({ ops: last.end < section.to ? endSection(document, last.end - 1, 'continuous') : [], selection }),
    (document) => ({ ops: start > section.from && isParagraph(body.blocks[index - 1]) ? endSection(document, start - 1, 'continuous') : [], selection }));
}

// ---- headers and footers ----

export type HeaderKind = 'headers' | 'footers';
export type HeaderVariant = keyof PageVariants;
export interface HeaderPlace {
  readonly section: number;                // index
  readonly kind: HeaderKind;
  readonly variant: HeaderVariant;
}

const headerId = (sections: readonly SectionAt[], section: number, kind: HeaderKind, variant: HeaderVariant): string | undefined =>
  sections.slice(0, section + 1).findLast(({ props }) => props[kind]?.[variant] !== undefined)?.props[kind]?.[variant];

// Which header a section shows: its id in `headers`, and whether it has it from a section before.
export function headerOf(document: WordDocument, { section, kind, variant }: HeaderPlace): { readonly id: string; readonly linked: boolean } | undefined {
  const sections = sectionsOf(document), id = headerId(sections, section, kind, variant);
  return id === undefined ? undefined : { id, linked: sections[section]?.props[kind]?.[variant] === undefined };
}

const sectionAt = (document: WordDocument, { section }: HeaderPlace): SectionAt => thereIs(sectionsOf(document)[section], `section ${section}`);

// The caret goes into a header or footer, which is made if there is none.
export function openHeader(document: WordDocument, place: HeaderPlace): TextEdit {
  const known = headerOf(document, place), at = sectionAt(document, place);
  // A first page or even pages of their own have to be switched on.
  const shown: Patch<SectionProps> = place.variant === 'first' && !at.props.firstPageDiffers ? { firstPageDiffers: true } : {};
  const settings: Op[] = place.variant === 'even' && !document.settings.evenAndOddHeaders ? [{ path: ['settings', 'evenAndOddHeaders'], set: true }] : [];
  if (known) return { ops: [...change(document, at, shown), ...settings], selection: caret(['headers', known.id], 0) };
  const style = builtInStyle(document, place.kind === 'headers' ? 'Header' : 'Footer'), id = newHeaderId(document, place.kind);
  return {
    ops: [...style.ops, { path: ['headers', id], set: { blocks: [paragraph('', { style: style.id })] } }, ...change(document, at, { ...shown, ...withHeader(at, place, id) }), ...settings],
    selection: caret(['headers', id], 0),
  };
}

const newHeaderId = (document: WordDocument, kind: HeaderKind): string => newId(kind === 'headers' ? 'header' : 'footer', document.headers);
const withHeader = ({ props }: SectionAt, { kind, variant }: HeaderPlace, id: string | null): Patch<SectionProps> => ({ [kind]: patch(props[kind] ?? {}, { [variant]: id }) });

function newHeader(document: WordDocument, at: SectionAt, place: HeaderPlace, text: RichText): Op[] {
  const id = newHeaderId(document, place.kind);
  return [{ path: ['headers', id], set: text }, ...change(document, at, withHeader(at, place, id))];
}

// The same header as the section before, or one of its own, which begins as a copy.
export function linkHeader(document: WordDocument, selection: TextSelection, place: HeaderPlace, linked: boolean): TextEdit {
  const known = headerOf(document, place), at = sectionAt(document, place);
  if (place.section === 0 || (known?.linked ?? true) === linked) return { ops: [], selection };
  const own = (): Op[] => newHeader(document, at, place, (known && entryOf(document.headers, known.id)) ?? richText());
  return keeping(document, selection, linked ? change(document, at, withHeader(at, place, null)) : own());
}

// Takes a header away. In a later section that means an empty one, or that of the section before would show.
export function removeHeader(document: WordDocument, selection: TextSelection, place: HeaderPlace): TextEdit {
  const known = headerOf(document, place), at = sectionAt(document, place);
  if (!known) return { ops: [], selection };
  const inherits = place.section > 0 && headerId(sectionsOf(document), place.section - 1, place.kind, place.variant) !== undefined;
  return keeping(document, selection, inherits ? newHeader(document, at, place, richText()) : change(document, at, withHeader(at, place, null)));
}
