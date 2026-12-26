// Drop caps and watermarks: a paragraph in a frame, and a drawing behind the text of every page.
import { newId, setProps } from '../../core/document/patch.ts';
import type { Op } from '../../core/document/op.ts';
import type { Media } from '../../core/document/document.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { newNumber } from '../../core/drawing/edit/ids.ts';
import { addMedia, sizeOf } from '../../core/drawing/edit/media.ts';
import type { Drawing, ImageFill } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { edited, insertion, keeping, mapSelection, newMark, newParagraph, omit, paragraphsIn, piecesIn, stepFrom, textOf, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { embeds, isParagraph, paragraph, run, type Paragraph } from '../../core/text/text.ts';
import { frameOf, type FrameProps, type InlineDrawing, type SectionProps, type WordDocument } from '../model.ts';
import { WORD } from './context.ts';
import { sectionsOf } from './sections.ts';
import { paragraphAt } from './text.ts';

// ---- drop caps ----

export interface DropCap {
  readonly kind?: 'drop' | 'margin';       // the text goes around it, or it stands beside the text
  readonly lines?: number;
  readonly gap?: number;                   // to the text
  readonly lineHeight?: number;            // of the paragraph, as it is laid out. Else 1.2 times its size
}

// Makes the first letter of the paragraph a large one, or with null an ordinary one again.
export function setDropCap(document: WordDocument, selection: TextSelection, cap: DropCap | null): TextEdit {
  const { path } = selection.focus, text = textOf(document, path), here = paragraphAt(document, selection);
  if (!here) return { ops: [], selection };
  // The letter and its paragraph, from either of the two.
  const before = text.blocks[here.index - 1], isCap = (block: unknown): block is Paragraph => isParagraph(block as Paragraph) && frameOf((block as Paragraph).props)?.dropCap !== undefined;
  const letterAt = isCap(here.paragraph) ? here : isCap(before) ? [...paragraphsIn(text, here.start - 1, here.start - 1)][0] : undefined;
  if (letterAt) {
    const next = text.blocks[letterAt.index + 1], length = letterAt.end - letterAt.start - 1;
    if (cap) {
      const { lines = 3 } = frameOf(letterAt.paragraph.props)!, height = cap.lineHeight ?? heightOf(document, path, next);
      return { ops: edited(path, [{ at: letterAt.start, retain: length + 1, props: capLook(cap.lines ?? lines, height), paragraph: capParagraph(cap.lines ?? lines, height, cap) }]), selection };
    }
    if (!isParagraph(next)) return { ops: [], selection };
    const like = next.content.find(({ text }) => text !== undefined)?.props ?? next.mark ?? {};
    const ops = edited(path, [{ at: letterAt.start, retain: length, props: { size: like.size ?? null, sizeComplex: like.sizeComplex ?? null, raise: null } }, { at: letterAt.end - 1, delete: 1 }]);
    return { ops, selection: mapSelection(selection, ops) };
  }
  let first = stepFrom(text, here.start, 'letter', 1);
  while (first && first.to < here.end && [...piecesIn(text, first.from, first.to)].every(({ props }) => props.deleted)) first = stepFrom(text, first.to, 'letter', 1); // one that is still there
  if (!cap || !first || first.to >= here.end || !here.paragraph.content.some(({ text }) => text?.trim())) return { ops: [], selection };
  const { lines = 3 } = cap, height = cap.lineHeight ?? heightOf(document, path, here.paragraph);
  const look = omit(newParagraph(here.paragraph.props), 'list', 'indentFirst', 'pageBreakBefore', 'spaceAfter', 'spaceBefore');
  const mark = newMark({ ...look, keepWithNext: true, ...capParagraph(lines, height, cap) }, capLook(lines, height));
  const ops = edited(path, [{ at: here.start, retain: first.to - here.start, props: capLook(lines, height) }, { at: first.to, insert: [mark] }]);
  return { ops, selection: mapSelection(selection, ops) };
}

// Its line is as high as that many of the others, and the letter as large as fits: capitals are 0.7 of the size.
const capParagraph = (lines: number, height: number, { kind = 'drop', gap }: DropCap): { frame: FrameProps; lineSpacing: { exactly: number }; verticalAlign: 'baseline' } => ({
  frame: {
    dropCap: kind, lines, wrap: 'around', y: { relativeTo: 'paragraph' }, x: { relativeTo: kind === 'drop' ? 'column' : 'page' }, ...(gap && { marginX: gap }),
  },
  lineSpacing: { exactly: round(lines * height) }, verticalAlign: 'baseline',
});
function capLook(lines: number, height: number): CharacterProps {
  const size = Math.round(((lines - 1) * height + height / 1.2 * 0.7) / 0.7 * 2) / 2;
  return { size, sizeComplex: size };
}
const round = (points: number): number => Math.round(points * 20) / 20;

function heightOf(document: WordDocument, path: TextSelection['focus']['path'], block: unknown): number {
  if (!isParagraph(block as Paragraph)) return 14.4;
  const it = block as Paragraph, { size = 10 } = WORD.character(document, path, it, it.content.find(({ text }) => text !== undefined)?.props ?? {});
  const { lineSpacing } = WORD.paragraph(document, path, it);
  return lineSpacing && 'exactly' in lineSpacing ? lineSpacing.exactly : lineSpacing && 'atLeast' in lineSpacing ? Math.max(lineSpacing.atLeast, size * 1.2) : size * 1.2 * (lineSpacing?.multiple ?? 1);
}

// ---- watermarks ----

export type Watermark = { readonly text: string; readonly font?: string; readonly color?: string; readonly diagonal?: boolean } | { readonly media: Media; readonly scale?: number; readonly washout?: boolean };

const NAME = 'PowerPlusWaterMarkObject';   // Word finds its own by this
const isWatermark = ({ name }: Drawing): boolean => name?.startsWith(NAME) ?? false;

// Text or a picture across the middle of every page, behind the text; null takes away what there is. It stands in the headers, so
// those that there are get it, and a section that has none gets one.
export function setWatermark(document: WordDocument, selection: TextSelection, mark: Watermark | null): TextEdit {
  const draft = new Draft<WordDocument>(document);
  for (const id in document.headers) {
    const text = entryOf(document.headers, id)!, gone = [...embeds(text)].filter(({ embed }) => embed.type === 'drawing' && isWatermark((embed as InlineDrawing).drawing));
    draft.add(edited(['headers', id], gone.map(({ offset }) => ({ at: offset, delete: 1 }))));
  }
  if (!mark) return keeping(document, selection, draft.ops);
  const media = 'media' in mark ? addMedia(draft, mark.media) : undefined, done = new Set<string>();
  for (const { index } of sectionsOf(document)) {
    const { props, last, to } = sectionsOf(draft.document)[index]!, headers = props.headers ?? {};
    const wanted = (['default', ...(props.firstPageDiffers ? ['first'] : []), ...(document.settings.evenAndOddHeaders ? ['even'] : [])] as const) as readonly ('default' | 'first' | 'even')[];
    const made: Record<string, string> = {};
    for (const variant of wanted) {
      const id = headers[variant];
      if (id === undefined && index > 0) continue; // that of the section before
      const own = id ?? newId('header', draft.document.headers);
      if (done.has(own)) continue;
      done.add(own);
      const embed = watermarkFor(mark, media, props);
      if (id === undefined) {
        made[variant] = own;
        draft.add({ path: ['headers', own], set: { blocks: [paragraph([{ embed, props: {} }])] } });
      } else draft.add(edited(['headers', own], [{ at: startOf(draft.document, own), insert: [insertion(embed, {})] }]));
    }
    if (!Object.keys(made).length) continue;
    const section = { ...props, headers: { ...headers, ...made } } satisfies SectionProps;
    draft.add((last ? setProps(draft.document, ['section'], { headers: section.headers }) : edited(['body'], [{ at: to - 1, retain: 1, paragraph: { section } }])));
  }
  return keeping(document, selection, draft.ops);
}

const startOf = (document: WordDocument, header: string): number => [...paragraphsIn(entryOf(document.headers, header)!, 0, Infinity)][0]?.start ?? 0;

function watermarkFor(mark: Watermark, media: string | undefined, { width, height, marginLeft, marginRight, marginTop, marginBottom }: SectionProps): InlineDrawing {
  const room = width - marginLeft - marginRight, id = newNumber(), name = `${NAME}${id}`, anchor = { x: { relativeTo: 'margin', align: 'center' }, y: { relativeTo: 'margin', align: 'center' }, wrap: 'none', behind: true, z: 0 } as const;
  if (media !== undefined && 'media' in mark) {
    const size = sizeOf(mark.media) ?? { width: 200, height: 200 }, scale = mark.scale ?? Math.min(room / size.width, (height - Math.abs(marginTop) - Math.abs(marginBottom)) / size.height);
    const image: ImageFill = { type: 'image', media, ...(mark.washout !== false && { changes: [{ type: 'luminance', brightness: 0.7, contrast: -0.7 }] }) };
    return { type: 'drawing', anchor, drawing: { type: 'picture', id, name, frame: { x: 0, y: 0, width: size.width * scale, height: size.height * scale }, geometry: { preset: 'rect' }, image } };
  }
  const { text, font = 'Calibri', color = 'C0C0C0', diagonal = true } = mark as Extract<Watermark, { text: string }>;
  // Letters are about half as wide as high; turned by 45 degrees, it may be as long as the diagonal of a square of that room.
  const long = room * (diagonal ? 1.2 : 1), high = Math.min(long / Math.max(2, text.length * 0.55), room / 2);
  const look: CharacterProps = { font: { latin: font, other: font }, size: Math.round(high * 0.8), color: { rgb: color, changes: [['alpha', 0.5]] } };
  return {
    type: 'drawing', anchor, drawing: {
      type: 'shape', id, name, geometry: { preset: 'rect' }, fill: { type: 'none' }, textBox: true,
      frame: { x: 0, y: 0, width: Math.round(long), height: Math.round(high), ...(diagonal && { rotation: 315 }) },
      body: { wrap: false, insetLeft: 0, insetRight: 0, insetTop: 0, insetBottom: 0, anchor: 'center', warp: { preset: 'textPlain' } },
      text: { blocks: [paragraph([run(text, look)], { align: 'center', spaceAfter: 0 })] },
    },
  };
}

// What there is now: its text, or the id of its picture.
export function watermarkOf(document: WordDocument): { readonly text?: string; readonly media?: string } | undefined {
  for (const id in document.headers) {
    for (const { embed } of embeds(entryOf(document.headers, id)!)) {
      const drawing = embed.type === 'drawing' ? (embed as InlineDrawing).drawing : undefined;
      if (!drawing || !isWatermark(drawing)) continue;
      if (drawing.type === 'picture') return drawing.image.media === undefined ? {} : { media: drawing.image.media };
      return drawing.type === 'shape' ? { text: drawing.text?.blocks.flatMap((block) => (isParagraph(block) ? block.content.map(({ text }) => text ?? '') : [])).join('') ?? '' } : {};
    }
  }
  return undefined;
}
