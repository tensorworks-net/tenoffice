// Drawings that say themselves what they look like, instead of leaving it to the theme, the master and the table styles
// of the presentation they are in: so they still look the same in another one.
import type { Color, ThemeColorName } from '../../core/color.ts';
import { drawnFrom, drawnShapes } from '../../core/drawing/diagram-shapes.ts';
import type { Drawing, DrawingTableStyle, ShapeLook, StyleReference, TableFrame } from '../../core/drawing/model.ts';
import { cascadeCharacter } from '../../core/drawing/paint/paragraphs.ts';
import { cellText } from '../../core/drawing/paint/table.ts';
import type { Theme, ThemeSlot } from '../../core/drawing/theme.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import { resolveDrawing, stylesOf, type Sheet } from '../resolve/index.ts';
import { isPlain, mapDeep } from './carry.ts';
import { ownStyles, released } from './drawings.ts';
import { plainCharacter, type Styles } from './styles.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const STANDS_FOR: Readonly<Partial<Record<ThemeColorName, ThemeSlot>>> = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
const FONT = /^\+m([jn])-(lt|ea|cs)$/, SCRIPTS = { lt: 'latin', ea: 'eastAsian', cs: 'complex' } as const;

const isThemed = (value: unknown, theme: Theme): value is Color & { readonly theme: ThemeColorName } => isPlain(value) && typeof value['theme'] === 'string' && (Object.hasOwn(theme.colors, value['theme']) || Object.hasOwn(STANDS_FOR, value['theme']) || value['theme'] === 'phClr');

// Colors and fonts by their own names instead of the theme's. `reference` is what 'phClr' stands for.
export function named<T>(value: T, { theme, colorMap }: Sheet, reference?: Color): T {
  const over = (base: Color, changes: Color['changes'] = []): Color => { const all = [...base.changes ?? [], ...changes]; return { ...base, ...(all.length && { changes: all }) }; };
  const color = (own: Color): Color => {
    if (!isThemed(own, theme)) return own;
    if (own.theme === 'phClr') return reference ? color(over(reference, own.changes)) : own;
    const slot = colorMap[own.theme] ?? STANDS_FOR[own.theme] ?? own.theme as ThemeSlot, base = theme.colors[slot];
    return isThemed(base, theme) ? own : over(base, own.changes);
  };
  return mapDeep(value, (_, old) => {
    if (isThemed(old, theme)) return color(old);
    const [, role, script] = typeof old === 'string' && old.startsWith('+m') ? FONT.exec(old) ?? [] : [];
    return role ? theme[role === 'j' ? 'major' : 'minor'][SCRIPTS[script as keyof typeof SCRIPTS]] || undefined : old;
  });
}

// What the style takes from the theme becomes the shape's own.
function look<L extends ShapeLook>(drawing: L, sheet: Sheet): L {
  const { theme } = sheet, { style, ...own } = drawing, of = <T>(list: readonly T[], reference: StyleReference | undefined): T | undefined => { const item = reference && list[reference.index - 1]; return item && named(item, sheet, reference.color); };
  if (!style) return drawing;
  const fill = own.fill ?? of(theme.fills, style.fill), line = of(theme.lines, style.line), { scene3d: depth, ...effects } = of(theme.effects, style.effect) ?? {}, scene3d = own.scene3d ?? depth;
  return { ...own, ...(fill && { fill }), ...((line || own.line) && { line: { ...line, ...own.line } }), ...(own.effects ?? Object.keys(effects).length ? { effects: own.effects ?? effects } : {}), ...(scene3d && { scene3d }) } as unknown as L;
}

// The drawing as it looks on this sheet, whatever theme, master and defaults there are where it goes. Points that SmartArt gets
// there are as the theme there has them, for it says itself only what those have that it brings along. `below` is what its text will stand on, if that is known.
export function explicit(drawing: Drawing, sheet: Sheet, below?: Styles): Drawing {
  const { theme, colorMap } = sheet;
  switch (drawing.type) {
    case 'group': return { ...named({ ...drawing, children: [] }, sheet), children: drawing.children.map((child) => explicit(child, sheet, below)) };
    case 'diagram': {
      const { shapes: _, drawn, ...rest } = drawing, shapes = drawnShapes(drawing), own = named(rest, sheet);
      return shapes ? { ...own, shapes: shapes.map((shape) => explicit(shape, sheet, below)), ...(drawn && { drawn: { ...drawn, ...drawnFrom(own) } }) } : { ...own, ...(drawn && { drawn }) };
    }
    case 'chart': {
      const { name: _, extra: __, ...rest } = theme, { chart } = drawing;
      return { ...drawing, chart: { ...chart, theme: { ...rest, ...chart.theme }, colorMap: chart.colorMap ?? colorMap } };
    }
    case 'table': return named(tableTexts(drawing, sheet, below), sheet);
    case 'shape': {
      const free = released(drawing, sheet), styled = resolveDrawing(drawing, sheet).style?.font !== undefined;
      return named(look(free.type === 'shape' && (drawing.text || styled) ? { ...free, listStyle: ownStyles(drawing, sheet, below) } : free as typeof drawing, sheet), sheet);
    }
    case 'picture': return named(look(released(drawing, sheet) as typeof drawing, sheet), sheet);
    case 'object': return named(drawing.look ? { ...drawing, look: look(drawing.look, sheet) } : drawing, sheet);
    default: return drawing;
  }
}

// The text of cells has no list style to say it, so each piece says its font, size and color.
function tableTexts(drawing: TableFrame, sheet: Sheet, below: Styles = []): TableFrame {
  const { table } = drawing, tableStyle = (id: string) => entryOf(sheet.presentation.tableStyles, id);
  const rows = table.rows.map((row, r) => ({ ...row, cells: row.cells.map((cell, c) => {
    const styles = stylesOf(drawing, sheet, cellText(table, r, c, { tableStyle }), { row: r, column: c });
    const own = (props: CharacterProps, level: number): CharacterProps => {
      const all = cascadeCharacter(styles, level), { font, size, color } = all, said = new Set(Object.keys(all));
      const plain = Object.fromEntries(Object.entries(plainCharacter(all, below, level)).filter(([key]) => !said.has(key)));
      return { ...plain, ...(size !== undefined && { size }), ...(color && !props.fill && { color }), ...props, ...(font && { font: { ...font, ...props.font } }) };
    };
    const text: RichText = { blocks: cell.text.blocks.map((block) => {
      if (!isParagraph(block)) return block;
      const level = block.props.level ?? 0;
      return { ...block, mark: own(block.mark ?? {}, level), content: block.content.map((inline) => ({ ...inline, props: own(inline.props, level) })) };
    }) };
    return { ...cell, text };
  }) }));
  return { ...drawing, table: { ...table, rows } };
}

export function explicitTableStyle(style: DrawingTableStyle, sheet: Sheet): DrawingTableStyle {
  const { theme } = sheet, parts: Record<string, unknown> = {};
  for (const [name, part] of Object.entries(style.parts)) {
    const { fillStyle, borderStyles = {}, fontRole, ...own } = part, fill = own.fill ?? (fillStyle && named(theme.fills[fillStyle.index - 1], sheet, fillStyle.color));
    const borders: Mutable<NonNullable<typeof own.borders>> = { ...own.borders };
    for (const [side, reference] of Object.entries(borderStyles) as [keyof typeof borders, StyleReference][]) { const line = borders[side] ?? named(theme.lines[reference.index - 1], sheet, reference.color); if (line) borders[side] = line; }
    const role = fontRole === 'major' || fontRole === 'minor' ? theme[fontRole] : undefined;
    const text = { ...own.text, ...(role && !own.text?.font && { font: { latin: role.latin, ...(role.eastAsian && { eastAsian: role.eastAsian }), ...(role.complex && { complex: role.complex }) } }) };
    setEntry(parts, name, { ...own, ...(fill && { fill }), ...(Object.keys(borders).length && { borders }), ...(Object.keys(text).length && { text }) });
  }
  const { background } = style, behind = background && look(background, sheet);
  return named({ ...style, parts, ...(behind && { background: behind }) }, sheet);
}
