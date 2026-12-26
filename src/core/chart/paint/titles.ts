// Titles, of the chart and its axes, and the other boxes of text that may have a place of their own.
import type { Embed, RichText } from '../../text/text.ts';
import { isParagraph, richText } from '../../text/text.ts';
import type { TextField } from '../../drawing/model.ts';
import { rectPath, type Rect, type Scene } from '../../paint/scene.ts';
import type { ChartTitle, ManualLayout } from '../model.ts';
import { inBox, type ChartElement } from './elements.ts';
import { draw, type Kit, together } from './look.ts';
import { angleOf, fontOf, layoutLabel, stackingOf, turned, type Label } from './text.ts';
import { painted } from './texts.ts';
import type { CharacterProps } from '../../text/properties.ts';

const BESIDE = 3, ABOVE = 2, BELOW = 1;     // around the text of a title

export const chartTitleFont = ({ chart, font, auto: { fonts } }: Kit): CharacterProps => fontOf(font, fonts.title, chart.font?.size ? { size: chart.font.size * 1.2 } : undefined);
export const axisTitleFont = ({ chart, font, auto: { fonts } }: Kit): CharacterProps => fontOf(font, fonts.axisTitle, chart.font?.size ? { size: chart.font.size } : undefined);

export interface TitleBox {
  readonly title: ChartTitle;
  readonly label: Label;                   // as it lies on the page, with the padding
}

// `automatic` is what it says if it does not say anything itself.
export function titleBox(title: ChartTitle, automatic: string, base: CharacterProps, width: number, angle: number, kit: Kit): TitleBox | undefined {
  const own = hasText(title.text) ? title.text : undefined, words = own ?? (title.source?.values.filter((value) => value !== null).join(' ') || automatic);
  if (!words) return undefined;            // a blank one takes its room
  const text = title.text && typeof words === 'string' ? richText(words) : words; // so that there is a place for the caret of who has emptied it
  const degrees = angleOf(title) ?? (stackingOf(title) ? 0 : angle);
  const font = fontOf(base, title.font), inner = layoutLabel(text, font, kit.environment, {
    width, ...(title.paragraph && { paragraph: title.paragraph }), field: (field) => field.text, stacked: stackingOf(title),
  });
  const padded: Label = { width: inner.width + 2 * BESIDE, height: inner.height + ABOVE + BELOW, paint: (x, y) => painted(inner, x + BESIDE, y + ABOVE, words, font) };
  return { title, label: turned(padded, degrees) };
}

// How long the lines of an axis' title may be: those that lie beside an upright axis soon break.
export const titleRoom = (title: ChartTitle, vertical: boolean, { width, height }: Kit): number =>
  (stackingOf(title) || Math.abs(Math.sin(((angleOf(title) ?? (vertical ? -90 : 0)) * Math.PI) / 180)) > 0.5 ? height * 0.78 : width * (vertical ? 0.2 : 0.8));

const hasText = (text: RichText | undefined): text is RichText =>
  text?.blocks.some((block) => isParagraph(block) && block.content.some((inline) => Boolean(inline.text ?? (inline.embed as (Embed & Partial<TextField>) | undefined)?.text))) ?? false;

// A place that was set by hand, over the one it would have. Without `xEdge` it is a distance from there.
export function moved({ x, y, width, height }: Rect, layout: ManualLayout | undefined, kit: Kit): Rect {
  if (!layout) return { x, y, width, height };
  const left = layout.x === undefined ? x : layout.x * kit.width + (layout.xEdge ? 0 : x), top = layout.y === undefined ? y : layout.y * kit.height + (layout.yEdge ? 0 : y);
  return {
    x: left, y: top,
    width: layout.width === undefined ? width : Math.max(0, layout.width * kit.width - (layout.rightEdge ? left : 0)),
    height: layout.height === undefined ? height : Math.max(0, layout.height * kit.height - (layout.bottomEdge ? top : 0)),
  };
}

// The box itself with what it says. Titles do not have a size of their own, so only the place of a layout counts.
export function paintTitle({ title, label }: TitleBox, x: number, y: number, source: ChartElement, kit: Kit): { readonly scene: Scene; readonly box: Rect } {
  const { width: _, height: __, ...place } = title.layout ?? {};
  const box = moved({ x, y, width: label.width, height: label.height }, title.layout && place, kit);
  return { box, scene: [inBox(together([...draw(kit, rectPath(box), title, { box }), ...label.paint(box.x, box.y)], source), box)] };
}
