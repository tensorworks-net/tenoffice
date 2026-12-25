// What painting a slide's drawings needs from the presentation. The environment made of the same things is the same
// object, which is how it is known that a drawing painted before still looks the same.
import type { Color } from '../../core/color.ts';
import { sizeOf } from '../../core/drawing/edit/media.ts';
import { paintChart } from '../../core/chart/paint/paint.ts';
import { diagramShapes } from '../../core/drawing/diagram/index.ts';
import type { DiagramFrame, Drawing, Fill, Shape, TextField } from '../../core/drawing/model.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { shapeParagraphs, type ParagraphOptions } from '../../core/drawing/paint/paragraphs.ts';
import type { PageEnvironment } from '../../core/paint/pages.ts';
import { embeds, type RichText } from '../../core/text/text.ts';
import { Memory, remember } from '../resolve/remember.ts';
import { backgroundOf, stylesOf, type Sheet } from '../resolve/index.ts';
import type { Background } from '../model.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import { fieldText } from './fields.ts';

// Keep one and use it again: for another one everything is painted anew.
export interface SlideEnvironment extends PageEnvironment {
  readonly images?: DrawingEnvironment['images']; // the sizes of pictures, if better known than from the first bytes of their files
  readonly chart?: DrawingEnvironment['chart'];   // instead of this library's own way to draw charts
  readonly equation?: ParagraphOptions['embed'];  // lays out formulas
  readonly prompts?: boolean;                     // for editing: empty placeholders say what they are for
}

const drawChart: NonNullable<DrawingEnvironment['chart']> = (chart, width, height, environment) => paintChart(chart, width, height, { ...environment, transparentCharts: true });

const environments = new Memory<DrawingEnvironment>();

// `number` is the slide's, for the drawings that show it.
export function environmentFor(sheet: Sheet, environment: SlideEnvironment, number?: number): DrawingEnvironment {
  const { presentation: { defaultText, tableStyles, media }, layout, master, notesMaster, theme, colorMap, slide } = sheet;
  const background = backgroundOf(sheet), { width, height } = sizeOfSheet(sheet);
  const keys = [layout, master, theme, colorMap, background, defaultText, tableStyles, media, width, height, slide === undefined, environment, number];
  return environments.get([notesMaster ?? layout ?? master ?? theme, ...keys], () => {
    const { fonts, presets, chart = drawChart, equation, now } = environment, fill = background && backgroundFill(background, theme);
    const laidOut = new WeakMap<DiagramFrame, readonly Shape[]>();
    const own: DrawingEnvironment = {
      fonts, theme, colors: { theme: theme.colors, map: colorMap }, images: environment.images ?? ((id) => sizeOf(media[id])),
      chart, ...(presets && { presets }),
      ...(fill && { background: { fill, box: { x: 0, y: 0, width, height } } }),
      tableStyle: (id) => tableStyles[id],
      diagram: (diagram) => {
        const shapes = laidOut.get(diagram) ?? diagramShapes(diagram, media, own);
        laidOut.set(diagram, shapes);
        return shapes;
      },
      paragraphs: (text, { drawing, defaults, box, colors }) => shapeParagraphs(text, {
        styles: stylesOf(drawing, sheet, defaults), box, field: (field) => fieldText(field, number, now), ...(equation && { embed: equation }),
      }, colors ? { ...own, colors } : own),
    };
    return own;
  });
}

export const sizeOfSheet = ({ presentation, notesMaster }: Sheet): { readonly width: number; readonly height: number } =>
  (notesMaster ? { width: presentation.notesWidth ?? 540, height: presentation.notesHeight ?? 720 } : presentation);

// ---- backgrounds ----

// The fill of a background. One of the theme's gets the color of this background laid in.
export const backgroundFill = remember((background: Background, theme: Theme): Fill | undefined => {
  if ('fill' in background) return background.fill;
  const { index, color } = background.style, fill = index > 1000 ? theme.backgrounds[index - 1001] : theme.fills[index - 1];
  return fill && color ? colored(fill, color) : fill;
});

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

const numbered = new WeakMap<Drawing, boolean>();
const showsNumber = (text: RichText | undefined): boolean =>
  text !== undefined && [...embeds(text)].some(({ embed }) => embed.type === 'field' && (embed as TextField).field === 'slidenum');

// Whether a drawing shows the number of the slide, and has to be painted again for each.
export function isNumbered(drawing: Drawing): boolean {
  let result = numbered.get(drawing);
  if (result === undefined) {
    result = drawing.type === 'group' ? drawing.children.some(isNumbered) : drawing.type === 'shape' ? showsNumber(drawing.text)
      : drawing.type === 'table' && drawing.table.rows.some(({ cells }) => cells.some(({ text }) => showsNumber(text)));
    numbered.set(drawing, result);
  }
  return result;
}
