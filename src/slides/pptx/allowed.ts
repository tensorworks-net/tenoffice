// What PowerPoint asks to repair, put right before a presentation is written. Files that are damaged or come from other
// programs have such things; what PowerPoint itself has made passes as it is.
import { mapDrawings } from '../../core/drawing/edit/ids.ts';
import type { ListStyle, Shape } from '../../core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import { entryOf } from '../../core/entries.ts';
import { COLOR_MAP, DEFAULT_THEME } from '../blank.ts';
import type { Presentation, Slide } from '../model.ts';
import { resolveDrawing, sheetOf, stylesOf } from '../resolve/index.ts';

const SHORTEST = 72, LONGEST = 56 * 72;    // sides of slides
const side = (length: number): number => Math.min(LONGEST, Math.max(SHORTEST, length));

export function allowed(given: Presentation): Presentation {
  const presentation = withLayouts(given);
  return { ...presentation, width: side(given.width), height: side(given.height), slides: presentation.slides.map((slide) => withOneTitle(slide, presentation)) };
}

// There has to be a master, and a layout for the slides to stand on. Empty ones leave everything looking as it did.
function withLayouts(presentation: Presentation): Presentation {
  const { masters, layouts, themes, masterOrder } = presentation;
  if (masterOrder.some((id) => entryOf(masters, id)?.layouts.some((layout) => entryOf(layouts, layout)))) return presentation;
  const known = masterOrder.find((id) => entryOf(masters, id)), id = known ?? 'master';
  const master = entryOf(masters, id) ?? { theme: Object.keys(themes)[0] ?? 'theme1', colorMap: COLOR_MAP, shapes: [] };
  return {
    ...presentation, masterOrder: known === undefined ? [id] : masterOrder, masters: { ...masters, [id]: { ...master, layouts: ['layout'] } },
    layouts: { ...layouts, layout: { master: id, type: 'blank', name: 'Blank', shapes: [] } }, themes: Object.keys(themes).length ? themes : { theme1: DEFAULT_THEME },
  };
}

// A slide has one title. Others become text boxes that look the same, as a copy of a title does in PowerPoint.
function withOneTitle(slide: Slide, presentation: Presentation): Slide {
  const titles = new Set(slide.shapes.filter(({ placeholder }) => placeholder?.type === 'title' || placeholder?.type === 'centeredTitle').slice(1));
  if (!titles.size) return slide;
  const sheet = sheetOf(presentation, slide);
  return { ...slide, shapes: mapDrawings(slide.shapes, (drawing) => {
    if (!titles.has(drawing)) return drawing;
    const { placeholder: _, ...rest } = resolveDrawing(drawing, sheet), styles = stylesOf(drawing, sheet, {});
    if (rest.type !== 'shape') return rest;
    const listStyle: ListStyle = { levels: LEVELS.map((level) => ({ paragraph: cascadeParagraph(styles, level, {}), character: cascadeCharacter(styles, level) })) };
    return { ...rest, textBox: true, listStyle } satisfies Shape;
  }) };
}
const LEVELS = Array.from({ length: 9 }, (_, level) => level);
