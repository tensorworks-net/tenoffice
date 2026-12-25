// Drawings made larger or smaller with all that is in them: letters, indents, lines, the columns of tables. That is what
// is wanted when they come to a page of another size; dragging a handle leaves the text as it is.
import type { Drawing, Effects, Frame, Line, ListStyle, Shape, TextBody } from '../model.ts';
import type { CharacterProps, ParagraphProps, Spacing } from '../../text/properties.ts';
import { isParagraph, type RichText } from '../../text/text.ts';
import { mapDrawings } from './ids.ts';
import { wholeUnits } from './transform.ts';

type Numbers<T> = { readonly [K in keyof T]-?: T[K] extends number | undefined ? K : never }[keyof T];

function timesAll<T extends object>(value: T, by: number, keys: readonly Numbers<T>[], round = wholeUnits): T {
  let next = value;
  for (const key of keys) if (typeof value[key] === 'number') next = { ...next, [key]: round(value[key] * by) };
  return next;
}
const hundredths = (points: number): number => Math.round(points * 100) / 100;

const scaleLine = (line: Line, by: number): Line => timesAll(line, by, ['width']);
const spacing = (value: Spacing, by: number): Spacing => (typeof value === 'number' ? hundredths(value * by) : value);

export const scaleCharacter = (props: CharacterProps, by: number): CharacterProps => ({
  ...timesAll(props, by, ['size', 'sizeComplex', 'spacing', 'raise'], hundredths), ...(typeof props.outline === 'object' && { outline: scaleLine(props.outline, by) }),
});

export function scaleParagraph(props: ParagraphProps, by: number): ParagraphProps {
  const { spaceBefore, spaceAfter, lineSpacing, tabs, bullet } = props;
  return {
    ...timesAll(props, by, ['indentStart', 'indentEnd', 'indentFirst', 'defaultTabSize']),
    ...(spaceBefore !== undefined && { spaceBefore: spacing(spaceBefore, by) }), ...(spaceAfter !== undefined && { spaceAfter: spacing(spaceAfter, by) }),
    ...(lineSpacing && 'exactly' in lineSpacing && { lineSpacing: { exactly: hundredths(lineSpacing.exactly * by) } }),
    ...(tabs && { tabs: tabs.map((tab) => ({ ...tab, at: wholeUnits(tab.at * by) })) }),
    ...(bullet?.size && 'points' in bullet.size && { bullet: { ...bullet, size: { points: hundredths(bullet.size.points * by) } } }),
  };
}

export function scaleListStyle({ base, levels, ...rest }: ListStyle, by: number): ListStyle {
  const scaled = (level: ListStyle['base']): ListStyle['base'] => level && {
    ...(level.paragraph && { paragraph: scaleParagraph(level.paragraph, by) }), ...(level.character && { character: scaleCharacter(level.character, by) }),
  };
  return { ...rest, ...(base && { base: scaled(base)! }), levels: levels.map(scaled) };
}

export const scaleText = (text: RichText, by: number): RichText => ({
  blocks: text.blocks.map((block) => (isParagraph(block) ? {
    ...block, props: scaleParagraph(block.props, by), ...(block.mark && { mark: scaleCharacter(block.mark, by) }),
    content: block.content.map((inline) => ({ ...inline, props: scaleCharacter(inline.props, by) })),
  } : block)),
});

const scaleBody = (body: TextBody, by: number): TextBody => timesAll(body, by, ['insetLeft', 'insetTop', 'insetRight', 'insetBottom', 'columnGap']);

function scaleEffects(effects: Effects, by: number): Effects {
  const { outerShadow, innerShadow, glow, softEdge, blur, reflection } = effects;
  return {
    ...effects,
    ...(outerShadow && { outerShadow: timesAll(outerShadow, by, ['blur', 'distance']) }), ...(innerShadow && { innerShadow: timesAll(innerShadow, by, ['blur', 'distance']) }),
    ...(glow && { glow: timesAll(glow, by, ['radius']) }), ...(softEdge && { softEdge: timesAll(softEdge, by, ['radius']) }), ...(blur && { blur: timesAll(blur, by, ['radius']) }),
    ...(reflection && { reflection: timesAll(reflection, by, ['blur', 'distance']) }),
  };
}

// All of a drawing but the place it is at: that is for whoever calls this to say. In a group the frames of the children
// follow that of the group by themselves.
export const scaleLooks = (drawing: Drawing, by: number): Drawing => (by === 1 ? drawing : mapDrawings([drawing], (each) => scaleOne(each, by))[0]!);

function scaleOne(drawing: Drawing, by: number): Drawing {
  if (drawing.type === 'table') {
    const { table } = drawing, sides = (borders: NonNullable<(typeof table.rows)[number]['cells'][number]['borders']>) =>
      Object.fromEntries(Object.entries(borders).map(([side, line]) => [side, scaleLine(line, by)]));
    return {
      ...drawing, table: {
        ...table, columns: table.columns.map((column) => timesAll(column, by, ['width'])),
        rows: table.rows.map((row) => ({
          ...row, height: wholeUnits(row.height * by),
          cells: row.cells.map((cell) => ({ ...cell, text: scaleText(cell.text, by), ...(cell.body && { body: scaleBody(cell.body, by) }), ...(cell.borders && { borders: sides(cell.borders) }) })),
        })),
      },
    };
  }
  if (drawing.type === 'group') return drawing.effects ? { ...drawing, effects: scaleEffects(drawing.effects, by) } : drawing;
  if (drawing.type !== 'shape' && drawing.type !== 'picture') return drawing;
  const { text, body, listStyle }: Partial<Shape> = drawing.type === 'shape' ? drawing : {};
  return {
    ...drawing, ...(drawing.line && { line: scaleLine(drawing.line, by) }), ...(drawing.effects && { effects: scaleEffects(drawing.effects, by) }),
    ...(text && { text: scaleText(text, by) }), ...(body && { body: scaleBody(body, by) }), ...(listStyle && { listStyle: scaleListStyle(listStyle, by) }),
  };
}

// A frame on a page that is scaled about its corner and then shifted.
export const scaleFrame = (frame: Frame, by: number, dx = 0, dy = 0): Frame => ({
  ...frame, x: wholeUnits(frame.x * by + dx), y: wholeUnits(frame.y * by + dy), width: wholeUnits(frame.width * by), height: wholeUnits(frame.height * by),
});
