// The text in the shapes on a sheet, for the commands of core/text/edit: what is in force there, which shapes can be written in, and
// what a shape does that grows with its text.
import { get, type Edit, type Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { drawingAt, isLocked, setFrame } from '../../core/drawing/edit/places.ts';
import { mergeCharacter } from '../../core/drawing/list-style.ts';
import type { Shape } from '../../core/drawing/model.ts';
import { fontOf } from '../../core/drawing/paint/look.ts';
import { asListStyle, cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import { grownFrame } from '../../core/drawing/paint/text.ts';
import { caret, paragraphEnd, rangeOf, type TextContext, type TextSelection } from '../../core/text/edit/index.ts';
import { EMPTY_TEXT } from '../../core/text/text.ts';
import { drawingEnvironment, FORMAT_TEXTS } from '../layout/drawings.ts';
import type { SheetEnvironment } from '../layout/environment.ts';
import type { Workbook } from '../model.ts';
import { editDrawings } from './drawings.ts';

// From the lowest up: what texts on sheets are, what the style of the shape says, and its own defaults.
export const stylesOf = ({ style, listStyle }: Pick<Shape, 'style' | 'listStyle'>) =>
  [FORMAT_TEXTS, asListStyle(style?.font ? { ...fontOf(style.font.role), ...(style.font.color && { color: style.font.color }) } : {}), listStyle];

const around = (workbook: Workbook, path: Path): ReturnType<typeof stylesOf> => {
  const drawing = drawingAt(workbook, path.slice(0, -1));
  return stylesOf(drawing?.type === 'shape' ? drawing : {});
};

export const SHAPE_TEXT: TextContext<Workbook> = {
  ranges: (workbook, selection) => [rangeOf(workbook, selection)],
  paragraph: (workbook, path, { props }) => cascadeParagraph(around(workbook, path), props.level ?? 0, props),
  character: (workbook, path, { props: { level = 0 } }, own) => mergeCharacter(cascadeCharacter(around(workbook, path), level), own),
};

// Puts the caret behind what is written in a shape. One that had no text yet can have some then. Undefined: nobody can write in it. If it
// shows what a cell says, that is where to write.
export function openText(workbook: Workbook, path: Path): Edit<TextSelection> | undefined {
  const drawing = drawingAt(workbook, path), at = [...path, 'text'];
  if (drawing?.type !== 'shape' || drawing.connector || drawing.formula || isLocked(drawing, 'text')) return undefined;
  const item = get(workbook, path.slice(0, 4)) as { readonly control?: string; readonly slicer?: unknown } | undefined;
  if (item?.control !== undefined || item?.slicer) return undefined;
  return { ops: drawing.text ? [] : [{ path: at, set: EMPTY_TEXT }], selection: caret(at, drawing.text ? paragraphEnd(drawing.text, drawing.text.blocks.length - 1) : 0) };
}

// After its text was changed, a shape that is as high as that needs another frame. One in a group keeps its own.
export function grown(workbook: Workbook, selection: TextSelection, environment: SheetEnvironment): Edit<TextSelection> {
  const path = selection.focus.path.slice(0, -1), drawing = drawingAt(workbook, path);
  if (path.length !== 5 || selection.focus.path.includes('chart') || drawing?.type !== 'shape' || drawing.body?.fit?.type !== 'shape') return { ops: [], selection };
  const by = drawingEnvironment(workbook, environment), { ops } = editDrawings(workbook, path[1] as number, { drawings: [{ path }] }, environment.fonts, (page, own) => {
    const draft = new Draft<unknown>(page), [place] = own.drawings, shape = place && drawingAt(page, place.path), frame = shape?.type === 'shape' ? grownFrame(shape, by) : undefined;
    const isOther = frame && shape?.frame && (Math.abs(frame.width - shape.frame.width) > 0.5 || Math.abs(frame.height - shape.frame.height) > 0.5);
    if (isOther) setFrame(draft, place!.path, frame);
    return { ops: draft.ops, selection: own };
  });
  return { ops, selection };
}
