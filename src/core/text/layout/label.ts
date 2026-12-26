// The letters of the number before a paragraph. They go through the same as the text: each in the font for its script, a
// Hebrew or a Chinese number too, and in the direction of the paragraph, so that "2." has its period on the left where the
// text runs from right to left, in Word as in LibreOffice (LJ10 in word-lists.docx, tdf113284.odt).
import type { FontMetrics, Fonts } from '../../fonts/fonts.ts';
import type { Font } from '../../paint/scene.ts';
import type { Fragment, FragmentPart, LayoutParagraph, TextStyle } from '../layout.ts';
import { visualOrder } from '../unicode/bidi.ts';
import { analyze } from './analyze.ts';
import { letterCount } from './characters.ts';
import { settingOf, symbolFamily } from './setting.ts';

export interface LabelText {
  readonly fragment: Pick<Fragment, 'text' | 'features' | 'rtl' | 'parts'> & { readonly font: Font; readonly metrics: FontMetrics; readonly width: number };
  readonly heights: readonly FontMetrics[];
}

const ASCII = /^[ -~]*$/;

export function labelText(text: string, style: TextStyle, { rtl, compatibility }: LayoutParagraph, fonts: Fonts): LabelText {
  const { font, options } = settingOf(style), { features } = options;
  if (!text || (!rtl && !style.caps && ASCII.test(text)) || symbolFamily(style, fonts)) {
    const width = text ? fonts.width(text, font, options) * (style.scale ?? 1) + (style.spacing ?? 0) * letterCount(text) : 0;
    return { fragment: { text, font, features, metrics: fonts.metrics(font), width }, heights: [fonts.metrics(font, text)] };
  }
  const { pieces, shown, measure } = analyze({ inlines: [{ text, style }], mark: style, ...(rtl && { rtl }), ...(compatibility && { compatibility }) }, fonts);
  const items = [...new Set(pieces.map(({ item }) => item))], heights = items.map(({ metrics }) => metrics);
  let x = 0;
  const parts = visualOrder(items.map(({ level }) => level)).map((i): FragmentPart => {
    const item = items[i]!, { start, end, level } = item, width = measure(item, start, end);
    x += width;
    return { text: shown.slice(start, end), font: item.font, x: x - width, raise: 0, width, ...(level & 1 && { rtl: true }) };
  });
  const [only, ...others] = parts, common = { text: shown, features, width: x };
  return { heights, fragment: others.length || !only ? { ...common, font, metrics: fonts.metrics(font), parts }
    : { ...common, font: only.font, metrics: items[0]!.metrics, ...(only.rtl && { rtl: true }) } };
}
