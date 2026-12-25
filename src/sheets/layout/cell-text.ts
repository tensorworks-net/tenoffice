// What shapes and controls take from cells: the text of a cell as it is formatted there. Shapes can show one instead of a
// text of their own; the file has what it was when it was saved.
import type { Drawing } from '../../core/drawing/model.ts';
import { copied } from '../../core/paint/tags.ts';
import { isParagraph, type RichText } from '../../core/text/text.ts';
import { formatAt } from '../format.ts';
import { formatValue } from '../number/index.ts';
import { type ChartCells, placesOf } from './chart-data.ts';

export function textAt({ workbook, cells, locale }: ChartCells, sheet: number, row: number, column: number): string {
  const options = { ...(locale && { locale }), ...(workbook.calculation.date1904 && { date1904: true }) };
  return formatValue(cells.value(sheet, row, column), formatAt(workbook, workbook.sheets[sheet]!, row, column).number, options).text;
}

// In the looks that the text had at its beginning.
function withText(text: RichText | undefined, now: string): RichText {
  const first = text?.blocks.find(isParagraph), props = first?.content.find((inline) => 'text' in inline)?.props ?? {};
  return { blocks: [{ ...(first ?? { type: 'paragraph', props: {} }), content: now ? [{ text: now, props }] : [] }] };
}

// The drawing with the texts its cells have now, each of which is added to `texts`.
export function withCellTexts(drawing: Drawing, context: ChartCells, texts: string[]): Drawing {
  if (drawing.type === 'group') {
    const before = texts.length, children = drawing.children.map((child) => withCellTexts(child, context, texts));
    return texts.length > before ? copied({ ...drawing, children }, drawing) : drawing;
  }
  const place = drawing.type === 'shape' && drawing.formula ? placesOf(drawing.formula.replace(/^=/, ''), context)?.[0] : undefined;
  if (drawing.type !== 'shape' || !place) return drawing;
  const text = textAt(context, place.sheet, place.top, place.left);
  texts.push(text);
  return copied({ ...drawing, text: withText(drawing.text, text) }, drawing);
}
