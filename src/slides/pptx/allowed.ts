// What PowerPoint asks to repair, put right before a presentation is written. Files that are damaged or come from other
// programs have such things; what PowerPoint itself has made passes as it is.
import { everyDrawing, mapDrawings, newGuid } from '../../core/drawing/edit/ids.ts';
import type { Warning } from '../../core/document/document.ts';
import type { Drawing, Frame, ListStyle, Placeholder, Shape } from '../../core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../../core/drawing/list-style.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { emu, fromEmu } from '../../core/units.ts';
import { COLOR_MAP, DEFAULT_THEME } from '../blank.ts';
import { FIRST_NUMBER_WARNING, firstNumber } from '../limits.ts';
import type { Presentation, ShowSettings, Slide } from '../model.ts';
import { resolveDrawing, sheetOf, stylesOf } from '../resolve/index.ts';
import { arranged } from '../sections.ts';

const SHORTEST = 72, LONGEST = 56 * 72;    // sides of slides
const side = (length: number, longest = LONGEST): number => Math.min(longest, Math.max(SHORTEST, length || SHORTEST));

export function allowed(given: Presentation, warn: (message: string) => void): Presentation {
  const presentation = withLayouts(given);
  const first = given.firstSlideNumber === undefined ? undefined : firstNumber(given.firstSlideNumber);
  if (first !== given.firstSlideNumber) warn(FIRST_NUMBER_WARNING);
  // PowerPoint rounds to eighths of a point. At the signed 32-bit limit it opens the file but saves a size of zero.
  const notesSide = (length: number): number => {
    const eighths = Math.round(emu(fromEmu(length)) * 8), most = Math.floor(emu(0x7fffffff) * 8);
    if (eighths >= SHORTEST * 8 && eighths <= most) return length;
    warn('Notes page size is outside PowerPoint’s limits');
    return side(length, most / 8);
  };
  // A part is addressed by its slide id. Keep the first address for links and give each further slide one of its own.
  const seen = new Set<string>();
  const slides = presentation.slides.map((original) => {
    const slide = withOneTitle(original, presentation);
    if (seen.has(slide.id)) {
      warn('Repeated slide ids are replaced. Links to a repeated id go to the first slide with that id');
      return { ...slide, id: newGuid() };
    }
    seen.add(slide.id);
    return slide;
  });
  const sections = given.sections && arranged({ slides, sections: given.sections });
  if (!equal(sections, given.sections)) warn('Sections are adjusted to list each slide once in presentation order');
  return {
    ...presentation, ...(first !== undefined && { firstSlideNumber: first }), width: side(given.width), height: side(given.height),
    notesWidth: notesSide(given.notesWidth ?? 540), notesHeight: notesSide(given.notesHeight ?? 720),
    ...(given.show && { show: allowedShow(given.show, warn) }), slides, ...(sections && { sections }),
  };
}

export type DrawingPage = 'slide' | 'slideMaster' | 'notes' | 'handoutMaster';

// PowerPoint rejects placeholders outside the page types where it uses them.
// In particular a subtitle belongs on the layout, with a body behind it on the
// master. Keep drawings which have no such role as ordinary shapes.
function role(type: Placeholder['type'], page: DrawingPage): Placeholder['type'] | undefined {
  if (type === 'date' || type === 'footer' || type === 'slideNumber') return type;
  if (type === 'header') return page === 'slide' ? undefined : type;
  switch (page) {
    case 'slide': return type === 'slideImage' ? undefined : type; // also slide layouts
    case 'slideMaster': return type === 'title' || type === 'centeredTitle' ? 'title' : 'body';
    case 'notes': return type === 'slideImage' ? type : 'body'; // also the notes master
    case 'handoutMaster': return undefined;
  }
}

// DrawingML permits larger coordinates, but PowerPoint refuses the whole file
// if even one transform, including a group's child box, exceeds signed EMUs.
export function allowedDrawings(shapes: readonly Drawing[], page: DrawingPage, warn?: (warning: Warning) => void): readonly Drawing[] {
  let ids: Set<string> | undefined;
  const limit = (value: number, low: number): number => {
    const units = fromEmu(value);
    return units >= low && units <= 0x7fffffff ? value : emu(Math.min(0x7fffffff, Math.max(low, units || 0)));
  };
  const box = (frame: Frame): Frame => {
    const x = limit(frame.x, -0x80000000), y = limit(frame.y, -0x80000000), width = limit(frame.width, 0), height = limit(frame.height, 0);
    if (x === frame.x && y === frame.y && width === frame.width && height === frame.height) return frame;
    warn?.({ message: 'Shape positions and sizes are limited to signed 32-bit EMUs in PowerPoint' });
    return { ...frame, x, y, width, height };
  };
  return mapDrawings(shapes, (drawing) => {
    const frame = drawing.frame && box(drawing.frame);
    let result = frame && frame !== drawing.frame ? { ...drawing, frame } : drawing;
    if (result.type === 'group') result = { ...result, inner: box(result.inner) };
    if (result.type === 'shape' && result.connector) {
      // A dangling end must remain at its position, without allocating a number for a shape that no longer exists.
      const { start, end } = result.connector;
      if (start || end) {
        ids ??= new Set(Array.from(everyDrawing(shapes), ({ id }) => id));
        if ((start && !ids.has(start.shape)) || (end && !ids.has(end.shape))) {
          warn?.({ message: 'Connector ends at missing shapes are left unattached' });
          result = { ...result, connector: { ...(start && ids.has(start.shape) && { start }), ...(end && ids.has(end.shape) && { end }) } };
        }
      }
    }
    if (!result.placeholder) return result;
    const type = role(result.placeholder.type, page);
    if (type === result.placeholder.type) return result;
    const { placeholder, ...rest } = result;
    warn?.({ message: `PowerPoint does not allow a ${placeholder.type} placeholder here. It becomes ${type ? `a ${type} placeholder` : 'an ordinary drawing'}` });
    return type ? { ...rest, placeholder: { ...placeholder, type } } : rest;
  });
}

// Durations, advance times and the kiosk timer are unsigned milliseconds.
export function allowedTime(value: number, warn?: (message: string) => void): number {
  const time = Math.max(0, Math.min(0xffffffff / 1000, value));
  if (value !== time) warn?.('Slide show times are limited to 0 through 4294967295 milliseconds');
  return time;
}

function allowedShow(show: ShowSettings, warn: (message: string) => void): ShowSettings {
  const { slides, restartAfter } = show;
  const settings = show.type === 'kiosk' && restartAfter !== undefined ? { ...show, restartAfter: allowedTime(restartAfter, warn) } : show;
  if (!slides || !('from' in slides)) return settings;
  const index = (value: number) => Math.max(1, Math.min(0x7fffffff, Math.round(value)));
  const from = index(slides.from), to = index(slides.to);
  if (from === slides.from && to === slides.to) return settings;
  warn('Slide ranges are limited to 1 through 2147483647');
  return { ...settings, slides: { from, to } };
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
