// Themes, as schemas (core/document/schema.ts).
import { each, list, must, named, one, shape, text, type Props } from '../../../document/schema.ts';
import type { ColorMap, EffectStyle, Theme, ThemeFont } from '../../theme.ts';
import { color, COLOR_NAMES, EFFECTS, fill, line, SLOTS } from './look.ts';
import { fontLooks } from './text.ts';
import { markup } from './values.ts';

const TEXT = must(text), font = must(shape<ThemeFont>({ latin: TEXT, eastAsian: TEXT, complex: TEXT, scripts: named(text), looks: fontLooks })), fills = must(list(fill));

export const colorMap = shape<ColorMap>(each(COLOR_NAMES, one(...SLOTS)));
export const THEME: Props<Theme> = {
  name: TEXT, colorsName: text, fontsName: text, formatsName: text, colors: must(shape<Theme['colors']>(each(SLOTS, must(color)))), major: font, minor: font, fills, lines: must(list(line)), backgrounds: fills, extra: markup,
  effects: must(list(shape<EffectStyle>({ ...EFFECTS, scene3d: markup }))),
};
