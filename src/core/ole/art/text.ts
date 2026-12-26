// Text in shapes: where it goes (MS-ODRAW 2.3.21), and WordArt, whose text is among the properties (2.3.22).
import { isOldWordArt, readOldWarp } from '../../drawing/geometry/old-shapes.ts';
import type { Shape, TextBody } from '../../drawing/model.ts';
import type { CharacterProps, ParagraphProps } from '../../text/properties.ts';
import { paragraph, richText, run } from '../../text/text.ts';
import { emu } from '../../units.ts';
import { ADJUSTMENTS, type ArtProps } from './properties.ts';

export const NO_WRAP = 2;
const ANCHORS = ['top', 'center', 'bottom', 'top', 'center', 'bottom', 'top', 'bottom', 'top', 'bottom'] as const;
const CENTERED: ReadonlySet<number> = new Set([3, 4, 5, 8, 9]);
const FLOWS = ['horizontal', 'eastAsian', 'rotated270', 'rotated90', 'horizontal', 'eastAsian'] as const;

// What the properties say about the text's place. What they do not say is as in DrawingML, or inherited.
export function readBody(props: ArtProps): TextBody {
  const { anchorText, txflTextFlow, cdirFont = 0, WrapText } = props;
  // PowerPoint leaves no room around text if the shape's own coordinates have no extent (Sample_12.ppt of PHPPresentation).
  const isEmpty = props.pInscribe !== undefined && props.geoRight !== undefined && props.geoRight === (props.geoLeft ?? 0) && props.geoBottom === (props.geoTop ?? 0);
  const inset = (value: number | undefined): number | undefined => (isEmpty ? 0 : props.fAutoTextMargin || value === undefined ? undefined : emu(value));
  const [left, top, right, bottom] = [props.dxTextLeft, props.dyTextTop, props.dxTextRight, props.dyTextBottom].map(inset);
  const flow = FLOWS[txflTextFlow ?? 0] ?? 'horizontal';
  const direction = flow === 'horizontal' ? ({ 1: 'rotated90', 3: 'rotated270' } as const)[cdirFont] ?? flow : flow;
  return {
    ...(left !== undefined && { insetLeft: left }), ...(top !== undefined && { insetTop: top }),
    ...(right !== undefined && { insetRight: right }), ...(bottom !== undefined && { insetBottom: bottom }),
    ...(anchorText !== undefined && ANCHORS[anchorText] && { anchor: ANCHORS[anchorText] }),
    ...(anchorText !== undefined && CENTERED.has(anchorText) && { anchorCenter: true }),
    ...(WrapText !== undefined && { wrap: WrapText !== NO_WRAP }),
    ...((direction !== 'horizontal' || txflTextFlow !== undefined) && { direction }),
    ...(flow === 'horizontal' && cdirFont === 2 && { rotation: 180 }),
    ...(props.fFitShapeToText !== undefined && { fit: { type: props.fFitShapeToText ? 'shape' : 'none' } }),
  };
}

// ---- WordArt ----

const ALIGNMENTS = ['justify', 'center', 'left', 'right', 'distribute', 'justify'] as const;

export const isWordArt = (type: number, props: ArtProps): boolean => isOldWordArt(type) || (props.fGtext === true && props.gtextUNICODE !== undefined);

// In the old drawings the shape is the letters: its fill, line, shadow and depth are theirs. In DrawingML they are the text's.
export function toWordArt(shape: Shape, type: number, props: ArtProps, size?: { readonly width: number; readonly height: number }): Shape {
  const { fill, line, effects, scene3d, ...rest } = shape;
  const warp = readOldWarp(type, ADJUSTMENTS.map((name) => props[name]), size) ?? { preset: 'textPlain' };
  const font = props.gtextFont, spacing = props.gtextSpacing ?? 1, sizeOfText = props.gtextSize ?? 36, fullLines = !props.gtextFShrinkFit;
  const character: CharacterProps = {
    ...(font && { font: { latin: font.replace(/^@/, ''), eastAsian: font.replace(/^@/, '') } }), size: Math.round(sizeOfText * 2) / 2 || 36,
    ...(props.gtextFBold && { bold: true }), ...(props.gtextFItalic && { italic: true }), ...(props.gtextFUnderline && { underline: 'single' }),
    ...(props.gtextFStrikethrough && { strike: 'single' }), ...(props.gtextFSmallcaps && { caps: 'small' }),
    ...(spacing !== 1 && { spacing: Math.round((spacing - 1) * sizeOfText * 0.5 * 10) / 10 }), ...(props.gtextFKern && { kerning: 0.01 }),
    ...(fill?.type === 'solid' ? { color: fill.color } : fill && { fill }), ...(line?.fill && line.fill.type !== 'none' && { outline: line }), ...(effects && { effects }),
  };
  const align = ALIGNMENTS[props.gtextAlign ?? 1] ?? 'center';
  // Nothing of the paragraphs around it: a document's own line spacing is none of the letters' business.
  const plain: ParagraphProps = { align, indentStart: 0, indentEnd: 0, indentFirst: 0, spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 }, ...(fullLines && { lineHeight: 'fonts' }) };
  const lines = (props.gtextUNICODE ?? '').replace(/(?<![\r\n])[\r\n]+$/, '').split(/\r\n|[\r\n\v]/);
  return {
    ...rest, geometry: { preset: 'rect' }, fill: { type: 'none' }, line: { fill: { type: 'none' } },
    text: rest.text ?? richText(lines.map((line) => paragraph([run(line, character)], plain))),
    body: {
      insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0, ...rest.body, wrap: false, fit: { type: 'none' }, warp, fromWordArt: true, ...(fullLines && { fullLines }),
      ...(props.gtextFVertical && { direction: 'stacked' }), ...(scene3d && { scene3d }),
    },
  };
}
