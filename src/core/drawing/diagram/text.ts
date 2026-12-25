// The text of a diagram's box: what its points say, at the sizes the layout found, with the spacing, bullets and
// indents that PowerPoint gives it. The numbers are those in the drawings it wrote.
import { entryOf } from '../../entries.ts';
import type { Frame, Shape, TextBody } from '../model.ts';
import type { DrawingEnvironment } from '../paint/environment.ts';
import { textLayout } from '../paint/text.ts';
import type { ReadContext } from '../ooxml/context.ts';
import { readText } from '../ooxml/text.ts';
import { child } from '../../package/xml.ts';
import type { ParagraphProps } from '../../text/properties.ts';
import { isParagraph, type Paragraph, type RichText } from '../../text/text.ts';
import type { Box } from './boxes.ts';
import { depthOf, type Point } from './data.ts';

export interface BoxText {
  readonly paragraphs: readonly { readonly paragraph: Paragraph; readonly level: number }[]; // 0 for what the box is about, then what is below it
  readonly nested: boolean;                // both are there
  readonly body: TextBody;                 // set by hand
}

export function readBoxText({ texts, point, isAboutFirst }: Box, context: ReadContext): BoxText | undefined {
  const said = texts.flatMap((one) => {
    const element = child(one.element, 'dgm:t');
    return element ? [{ one, ...readText(element, context) }] : [];
  });
  if (!said.some(({ text }) => text.blocks.some((block) => isParagraph(block) && block.content.length))) return undefined;
  const top = Math.min(...said.map(({ one }) => depthOf(one))), own = isAboutFirst || said.some(({ one }) => one === point || !isBelow(one, point));
  const paragraphs = said.flatMap(({ one, text }) => text.blocks.filter(isParagraph).map((paragraph) => ({ paragraph, level: depthOf(one) - top + (own ? 0 : 1) })));
  return { paragraphs, nested: own && paragraphs.some(({ level }) => level > 0), body: said[0]!.body };
}

const isBelow = (point: Point, of: Point): boolean => { for (let at = point.parent; at; at = at.parent) if (at === of) return true; return false; };

export interface Sizes {
  readonly primary: number;
  readonly secondary: number;
}

// The sizes that the text says itself: its margins go by these. If all of it is below something, that is its primary size too.
export function saidSizes(text: BoxText): readonly (readonly [type: string, size: number])[] {
  return ([['primFontSz', isOnlyBelow(text)], ['secFontSz', true]] as const).flatMap(([type, isBelow]) => {
    const size = text.paragraphs.find(({ level, paragraph }) => level > 0 === isBelow && paragraph.content.length)?.paragraph.content[0]?.props?.size;
    return size ? [[type, size] as const] : [];
  });
}

const SECONDARY = 0.78;                    // of the primary size, where the definition says nothing
const isOnlyBelow = ({ paragraphs }: BoxText): boolean => paragraphs.every(({ level }) => level > 0);
export function sizesOf({ values, said }: Box, text: BoxText): Sizes {
  const secondary = said.get('secFontSz') ?? values.get('secFontSz');
  const primary = Math.round((isOnlyBelow(text) ? secondary : undefined) ?? said.get('primFontSz') ?? values.get('primFontSz') ?? secondary ?? 65);
  return { primary, secondary: Math.max(1, Math.round(secondary ?? (text.nested ? primary * SECONDARY : primary))) };
}

// Bullets hang by 4.5 points for each of these sizes that the text has reached.
const HANGS = [0, 12, 16, 20, 28];
const hang = (size: number): number => 4.5 * HANGS.filter((from) => size >= from).length;
const isBulleted = ({ parameters: { stBulletLvl } }: Box, { nested }: BoxText, level: number): boolean =>
  level > 0 && level + (nested ? 1 : 0) >= (Number(stBulletLvl) || 2);
const sizeAt = (level: number, { primary, secondary }: Sizes): number => (level > 0 ? secondary : primary);

const MARGIN = 0.56;                       // of the primary size, where the definition says nothing

const ALIGN: Readonly<Record<string, ParagraphProps['align']>> = { l: 'start', ctr: 'center', r: 'end' };
const ANCHOR: Readonly<Record<string, TextBody['anchor']>> = { t: 'top', mid: 'center', b: 'bottom' };

export function layOutText(box: Box, text: BoxText, sizes: Sizes): { readonly text: RichText; readonly body: TextBody } {
  const { parTxLTRAlign = 'ctr', shpTxLTRAlignCh = 'l', txAnchorVert = 'mid', txAnchorVertCh = 't', txAnchorHorz, txAnchorHorzCh } = box.parameters;
  const { lnSpPar = '90', lnSpCh = '90', lnSpAfParP = '35', lnSpAfChP = '15' } = box.parameters;
  const below = text.paragraphs.some(({ level }) => level > 0);
  const blocks = text.paragraphs.map(({ paragraph, level }): Paragraph => {
    const size = sizeAt(level, sizes), bullet = isBulleted(box, text, level), by = hang(size);
    const props: ParagraphProps = {
      align: entryOf(ALIGN, below ? shpTxLTRAlignCh : parTxLTRAlign) ?? 'start',
      indentStart: bullet ? level * by : 0, indentFirst: bullet ? -by : 0, bullet: bullet ? { type: 'character', text: '•' } : { type: 'none' },
      lineSpacing: { multiple: (Number(level > 0 ? lnSpCh : lnSpPar) || 90) / 100 },
      spaceBefore: 0, spaceAfter: { lines: (Number(level > 0 ? lnSpAfChP : lnSpAfParP) || 0) / 100 },
      ...paragraph.props,
    };
    const sized = <T extends { readonly size?: number } | undefined>(character: T) => (character?.size ? character : { ...character, size });
    return { ...paragraph, props, content: paragraph.content.map((inline) => ({ ...inline, props: sized(inline.props) })), mark: sized(paragraph.mark) };
  });
  const margin = (name: string): number => box.values.get(name) ?? sizes.primary * MARGIN, middle = (below ? txAnchorHorzCh : txAnchorHorz) === 'ctr';
  const [insetLeft, insetTop, insetRight, insetBottom] = [margin('lMarg'), margin('tMarg'), margin('rMarg'), margin('bMarg')];
  const anchor = entryOf(ANCHOR, below ? txAnchorVertCh : txAnchorVert) ?? 'center';
  return { text: { blocks }, body: { insetLeft, insetTop, insetRight, insetBottom, anchor, ...(middle && { anchorCenter: true }), ...text.body } };
}

// ---- measuring ----

const TALL = 1e5;

// How high the text is at these sizes in a shape as wide as this, with the margins.
export function heightOf(shape: Shape, width: number, environment: DrawingEnvironment): number {
  const { insetTop = 0, insetBottom = 0 } = shape.body ?? {}, frame: Frame = { x: 0, y: 0, width, height: TALL };
  return (textLayout({ ...shape, body: { ...shape.body, anchor: 'top' } }, environment, frame)?.block.height ?? 0) + insetTop + insetBottom;
}

// The longest word of each paragraph: none is to be broken.
export interface Word {
  readonly level: number;
  readonly width: number;                  // at 100 points, unless the text says its own size
  readonly fixed: boolean;
}

// `shape` is the text's as `layOutText` makes it for letters of 100 points.
export function longestWords(shape: Shape, { paragraphs }: BoxText, environment: DrawingEnvironment): readonly Word[] {
  const words = paragraphs.flatMap(({ paragraph, level }, index) => paragraph.content.flatMap((inline, at) => (inline.text ?? '').split(/[\s-]+/).filter(Boolean)
    .map((text) => ({ level, index, at, text, fixed: inline.props?.size !== undefined }))));
  if (!words.length) return [];
  const all = (shape.text?.blocks ?? []).filter(isParagraph), blocks = words.map(({ index, at, text }): Paragraph => {
    const { props, content } = all[index]!;
    return { ...all[index]!, props: { ...props, indentFirst: 0, indentStart: 0, bullet: { type: 'none' } }, content: [{ ...content[at]!, text }] };
  });
  const loose: Shape = { ...shape, text: { blocks }, body: { ...shape.body, wrap: false } };
  const layout = textLayout(loose, environment, { x: 0, y: 0, width: TALL, height: TALL });
  const longest = new Map<string, Word>();
  for (const { index, lines } of layout?.block.parts ?? []) {
    const { level, fixed } = words[index]!, width = Math.max(...lines.map((line) => line.width)), key = `${level} ${fixed}`;
    if (width > (longest.get(key)?.width ?? 0)) longest.set(key, { level, width, fixed });
  }
  return [...longest.values()];
}

// How wide a box has to be for its longest word, without the margins.
export function widthOf(words: readonly Word[], box: Box, text: BoxText, sizes: Sizes): number {
  return Math.max(0, ...words.map(({ level, width, fixed }) => {
    const size = sizeAt(level, sizes);
    return (fixed ? width : (width * size) / 100) + (isBulleted(box, text, level) ? level * hang(size) : 0);
  }));
}
