// What is to be seen of a cell on a slide, in <style:table-cell-properties>. PowerPoint 2021 reads of cells only these, and
// takes the styles of tables from itself, by their names and in the colors of its own theme. So what the table's style does to
// a cell is said here once more, in plain colors, with a line or 'none' at each side. LibreOffice shows it, too, under what the
// graphic properties say. Who reads the file finds the cell's own look there, and need not look here.
import { mix, resolveColor, toHex, type Rgba } from '../color.ts';
import { cellLook, styleOf, type Border } from '../drawing/paint/cell-look.ts';
import { forReference, themeFill } from '../drawing/paint/look.ts';
import type { PaintEnvironment } from '../drawing/paint/environment.ts';
import type { DrawingTable, Fill, TextBody } from '../drawing/model.ts';
import { formatBorder, fromLine, SIDES, writeBorders } from './borders.ts';
import type { OdfTarget } from './context.ts';
import { INSETS } from './look.ts';
import { toLength, type Attributes } from './values.ts';

export interface ShownCell {
  readonly attributes: Attributes;
  readonly unfilled: boolean;              // the cell and its style leave the table background visible
  readonly isMixed: boolean;               // a color of the table's style that lets others through: here it does not
}

export function shownCells(table: DrawingTable, { out, theme, tableStyle }: OdfTarget): (row: number, column: number) => ShownCell {
  const environment = { colors: out.colors, ...(theme && { theme }), ...(tableStyle && { tableStyle }) }, style = styleOf(table, environment), { background } = style;
  const reference = background?.style?.fill, page = resolveColor({ theme: 'bg1' }, out.colors);
  const ground = plain(table.fill ?? background?.fill, environment) ?? (reference && plain(themeFill(reference, environment), forReference(reference, environment)));
  const owners = new Map<string, readonly [row: number, column: number]>();
  table.rows.forEach(({ cells }, row) => cells.forEach(({ merged, rowSpan = 1, columnSpan = 1 }, column) => {
    if (merged) return;
    for (let r = row; r < Math.min(table.rows.length, row + rowSpan); r++) for (let c = column; c < Math.min(table.columns.length, column + columnSpan); c++) owners.set(`${r} ${c}`, [row, column]);
  }));
  const looks = new Map<string, ReturnType<typeof cellLook>>();
  const lookAt = (row: number, column: number): ReturnType<typeof cellLook> | undefined => {
    const owner = owners.get(`${row} ${column}`), key = owner?.join(' ');
    if (!owner || !key) return undefined;
    const known = looks.get(key) ?? cellLook(table, ...owner, environment, style);
    looks.set(key, known);
    return known;
  };
  const line = (border: Border | undefined): ReturnType<typeof fromLine> => border && fromLine({ ...border.value, ...(border.value.fill?.type === 'solid' && { fill: { type: 'solid', color: { rgb: toHex(resolveColor(border.value.fill.color, border.environment.colors)) } } }) });
  return (row, column) => {
    const look = lookAt(row, column), { insetLeft, insetTop, insetRight, insetBottom, anchor }: TextBody = { ...INSETS, ...table.rows[row]!.cells[column]!.body };
    const { borders = {} } = look ?? {}, over = look?.fill && plain(look.fill.value, look.fill.environment), all = [ground, over].filter((color) => color !== undefined);
    // The same line for both cells that it is between.
    const between = (first: Border | undefined, second: Border | undefined): Border | undefined => (first && first.rank > (second?.rank ?? -1) ? first : second);
    const sides = {
      top: line(between(lookAt(row - 1, column)?.borders.bottom, borders.top)), bottom: line(between(borders.bottom, lookAt(row + 1, column)?.borders.top)),
      left: line(between(lookAt(row, column - 1)?.borders.right, borders.left)), right: line(between(borders.right, lookAt(row, column + 1)?.borders.left)),
    };
    const lines: Record<string, string | undefined> = {}, rgb = out.rgb.bind(out), own = table.rows[row]!.cells[column]!.fill;
    writeBorders(Object.fromEntries(Object.entries(sides).map(([side, line]) => [side, line ?? { style: 'none', width: 0 }])), lines, rgb);
    // Side by side: PowerPoint does not know 'fo:border'.
    const attributes: Record<string, string | undefined> = Object.fromEntries(Object.entries(lines).flatMap(([name, value]) => (SIDES.some((side) => name.endsWith(side)) ? [[name, value]] : SIDES.map((side) => [`${name}-${side}`, value]))));
    // Nor does 'transparent' keep the fill of the table's style away.
    if (all.length || own?.type === 'none') attributes['fo:background-color'] = `#${toHex(all.reduce((below, [red, green, blue, alpha]) => mix(below, [red, green, blue, 1], alpha), page))}`;
    for (const [key, name] of [['diagonalDown', 'style:diagonal-tl-br'], ['diagonalUp', 'style:diagonal-bl-tr']] as const) {
      const across = line(borders[key]);
      if (across && across.style !== 'none') attributes[name] = formatBorder(across, rgb);
    }
    for (const [side, room] of [['left', insetLeft], ['top', insetTop], ['right', insetRight], ['bottom', insetBottom]] as const) attributes[`fo:padding-${side}`] = toLength(Math.max(0, room));
    attributes['style:vertical-align'] = anchor === 'center' ? 'middle' : anchor === 'bottom' ? 'bottom' : 'top';
    return { attributes: attributes as Attributes, unfilled: !look?.fill || look.fill.value.type === 'none', isMixed: !own && over !== undefined && over[3] < 1 };
  };
}

// One color for all of a fill. Pictures have none.
function plain(fill: Fill | undefined, { colors }: PaintEnvironment): Rgba | undefined {
  const all = fill?.type === 'solid' ? [fill.color] : fill?.type === 'gradient' ? fill.stops.map(({ color }) => color) : fill?.type === 'pattern' ? [fill.foreground, fill.background] : [];
  return all.length ? all.map((color) => resolveColor(color, colors)).reduce((mean, color, i) => mix(mean, color, 1 / (i + 1))) : undefined;
}
