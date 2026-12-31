// What painting a slide's drawings needs from the presentation. The environment made of the same things is the same
// object, which is how it is known that a drawing painted before still looks the same.
import type { Color } from '../../core/color.ts';
import type { Passages } from '../animate/transition.ts';
import type { ChartEnvironment } from '../../core/chart/paint/environment.ts';
import { sizeOf } from '../../core/drawing/edit/media.ts';
import type { Drawing, Fill, Frame, TextField } from '../../core/drawing/model.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { paintingWith } from '../../core/drawing/paint/load.ts';
import { shapeParagraphs } from '../../core/drawing/paint/paragraphs.ts';
import { entryOf } from '../../core/entries.ts';
import type { PageEnvironment } from '../../core/paint/pages.ts';
import { embeds, type RichText } from '../../core/text/text.ts';
import { Memory, remember } from '../resolve/remember.ts';
import { backgroundOf, stylesOf, titleBehind, type Sheet } from '../resolve/index.ts';
import type { Background } from '../model.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import { fieldText } from './fields.ts';
import { pageValue, slideName } from '../resolve/fields.ts';

// Keep one and use it again: for another one everything is painted anew.
export interface SlideEnvironment extends PageEnvironment {
  readonly passages?: Passages;            // transitions in depth, from `loadPainters`
  readonly images?: DrawingEnvironment['images']; // the sizes of pictures, if better known than from the first bytes of their files
  readonly prompts?: boolean;                     // for editing: empty placeholders say what they are for
  readonly printing?: boolean;                    // gradients shaded from the title have a point as their focus on paper
}

const environments = new Memory<DrawingEnvironment>(), CHARTS = { transparentCharts: true };

// `number` is the slide's, for the drawings that show it.
export function environmentFor(sheet: Sheet, environment: SlideEnvironment, number?: number): DrawingEnvironment {
  const { presentation: { defaultText, tableStyles, media, paragraphSpace, legacyTextOverflow, lineBreakRules }, layout, master, notesMaster, theme, colorMap, slide } = sheet;
  const background = backgroundOf(sheet), title = titleBehind(sheet), { width, height } = sizeOfSheet(sheet);
  const count = sheet.presentation.slides.length, name = number !== undefined && slide ? slideName(slide, Number(sheet.path[1])) : undefined;
  const keys = [layout, master, theme, colorMap, background, defaultText, tableStyles, media, paragraphSpace, legacyTextOverflow, lineBreakRules, width, height, slide === undefined, environment, number, title, count, name];
  return environments.get([notesMaster ?? layout ?? master ?? theme, ...keys], () => {
    const { fonts, hyphenate, now, images = (id: string) => sizeOf(entryOf(media, id)) } = environment, fill = background && backgroundFill(background, theme);
    // PowerPoint retains Korean lists in the file but leaves the line breaks of Korean runs to its word wrapping rules.
    const custom = lineBreakRules?.custom;
    const own: DrawingEnvironment = {
      fonts, theme, colors: { theme: theme.colors, map: colorMap }, images, ...(hyphenate && { hyphenate }),
      ...paintingWith(environment, media, CHARTS),
      powerPointFit: true, ...(paragraphSpace && { paragraphSpace }), ...(legacyTextOverflow && { legacyTextOverflow }),
      ...(lineBreakRules && { lineBreakRules: { byLanguage: true, strict: lineBreakRules.strict && custom?.language !== 'ja-JP', ...(custom?.language !== 'ko-KR' && custom) } }),
      ...(fill && { background: { fill: title ? around(title, fill, width, height, environment.printing) : fill, box: { x: 0, y: 0, width, height } } }),
      tableStyle: (id) => entryOf(tableStyles, id),
      paragraphs: (text, { drawing, cell, defaults, box, width, colors }) => shapeParagraphs(text, {
        styles: stylesOf(drawing, sheet, defaults, cell), box, field: (field, language) => pageValue(field, count, name) ?? fieldText(field, number, now, language), ...(width !== undefined && { width }),
      }, colors ? { ...own, colors } : own),
    };
    return own;
  });
}

// What charts are painted in, for who looks for their parts. The same object as long as the other is.
export const chartEnvironmentFor = (sheet: Sheet, environment: SlideEnvironment): ChartEnvironment => withCharts(environmentFor(sheet, environment));
const withCharts = remember((environment: DrawingEnvironment): ChartEnvironment => ({ ...environment, ...CHARTS }));

export const sizeOfSheet = ({ presentation, notesMaster }: Sheet): { readonly width: number; readonly height: number } =>
  (notesMaster ? { width: presentation.notesWidth ?? 540, height: presentation.notesHeight ?? 720 } : presentation);

// ---- backgrounds ----

// The fill of a background. One of the theme's gets the color of this background laid in.
export const backgroundFill = remember((background: Background, theme: Theme): Fill | undefined => {
  if ('fill' in background) return background.fill;
  const { index, color } = background.style, fill = index > 1000 ? theme.backgrounds[index - 1001] : theme.fills[index - 1];
  return fill && color ? colored(fill, color) : fill;
});

// PowerPoint 2021 shades outward from the whole title box on screen. Its PDF uses the point that divides the
// page in the same proportions as the title divides the space left over on either side, in both directions.
function around({ x, y, ...size }: Frame, fill: Fill, width: number, height: number, printing = false): Fill {
  if (fill.type !== 'gradient' || !fill.path) return fill;
  if (printing) {
    const left = share(x, width - size.width), top = share(y, height - size.height);
    return { ...fill, path: 'rect', focus: { left, top, right: 1 - left, bottom: 1 - top } };
  }
  return { ...fill, path: 'rect', focus: { left: x / width, top: y / height, right: 1 - (x + size.width) / width, bottom: 1 - (y + size.height) / height } };
}

const share = (before: number, space: number): number => space > 0 ? Math.min(1, Math.max(0, before / space)) : 0.5;

function colored(fill: Fill, own: Color): Fill {
  const mix = (color: Color): Color => ('theme' in color && color.theme === 'phClr' ? { ...own, changes: [...own.changes ?? [], ...color.changes ?? []] } : color);
  switch (fill.type) {
    case 'solid': return { ...fill, color: mix(fill.color) };
    case 'gradient': return { ...fill, stops: fill.stops.map(({ at, color }) => ({ at, color: mix(color) })) };
    case 'pattern': return { ...fill, foreground: mix(fill.foreground), background: mix(fill.background) };
    case 'image': return fill.changes ? { ...fill, changes: fill.changes.map((change) => (change.type === 'duotone' ? { ...change, colors: [mix(change.colors[0]), mix(change.colors[1])] } : change)) } : fill;
    default: return fill;
  }
}

// ---- drawings that show the slide's number ----

const showsNumber = (text: RichText | undefined): boolean =>
  text !== undefined && [...embeds(text)].some(({ embed }) => embed.type === 'field' && ['slidenum', 'slidename', 'slidecount'].includes((embed as TextField).field));

// Whether a drawing shows the number of the slide, and has to be painted again for each.
export const isNumbered: (drawing: Drawing) => boolean = remember((drawing: Drawing): boolean => {
  switch (drawing.type) {
    case 'group': return drawing.children.some((child) => isNumbered(child));
    case 'shape': return showsNumber(drawing.text);
    case 'table': return drawing.table.rows.some(({ cells }) => cells.some(({ text }) => showsNumber(text)));
    default: return false;
  }
});
