// Copying. What was copied is a small presentation: the slides, or one slide with the shapes, and all that they stand on.
// So it can be painted, written as a file for other programs, and pasted into any presentation, also into the one it is from.
import { Draft, everyDrawing, placedIn, type DrawingSelection } from '../../core/drawing/edit/index.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Path } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import type { CommentAuthor, Layout, Master, Presentation, Slide, SlideBase } from '../model.ts';
import { forgetShapes, sheetOfDrawing } from './timing-check.ts';
import { mapUses, mediaOf } from './carry.ts';
import { onSlides, sheetAt, slidesIn, type SlideSelection } from './context.ts';
import { released } from './drawings.ts';

export interface Clip {
  readonly kind: 'slides' | 'drawings';
  readonly content: Presentation;
  readonly from?: string;                  // which document it is from, as the application names it: pasted there, links go on leading to its slides
}

const only = <T>(all: Readonly<Record<string, T>>, ids: Iterable<string>): Record<string, T> => Object.fromEntries([...new Set(ids)].flatMap((id) => { const item = entryOf(all, id); return item === undefined ? [] : [[id, item]]; }));

// A presentation of some slides, with nothing in it that they do not need. For saving a selection as a file, too.
export function presentationOf(document: Presentation, slides: readonly Slide[]): Presentation {
  const { layouts, masters, themes, tableStyles, defaultTableStyle, commentAuthors, notesMaster: notes } = document;
  const { width, height, notesWidth, notesHeight, defaultText, hideTitleFooters, rtl, masterOrder } = document;
  const first = masterOrder.find((id) => entryOf(masters, id)) ?? Object.keys(masters)[0];
  const standing = new Set(slides.map(({ layout }) => entryOf(layouts, layout)?.master ?? first).filter((id) => id !== undefined)), under: Record<string, Master> = only(masters, standing);
  const own: Record<string, Layout> = only(layouts, [...slides.map(({ layout }) => layout), ...Object.values(under).flatMap((master) => master.layouts)]);
  const notesMaster = slides.some((slide) => slide.notes) ? notes : undefined;
  const authors: Record<string, CommentAuthor> = only(commentAuthors ?? {}, slides.flatMap(({ comments = [] }) => comments.map(({ author }) => author)));
  const styles = new Set<string>(), sheets: readonly (SlideBase | undefined)[] = [...slides, ...slides.map((slide) => slide.notes), ...Object.values(own), ...Object.values(under), notesMaster];
  mapUses(sheets, { tableStyle: (id) => { styles.add(id); return id; } });
  const content: Presentation = {
    kind: 'slides', width, height, slides, layouts: own, masters: under, masterOrder: [...standing].sort((a, b) => masterOrder.indexOf(a) - masterOrder.indexOf(b)),
    themes: only(themes, [...Object.values(under), ...(notesMaster ? [notesMaster] : [])].map(({ theme }) => theme)), tableStyles: only(tableStyles, styles), media: {}, properties: {},
    ...(notesWidth !== undefined && { notesWidth }), ...(notesHeight !== undefined && { notesHeight }), ...(defaultText && { defaultText }), ...(defaultTableStyle !== undefined && { defaultTableStyle }),
    ...(hideTitleFooters !== undefined && { hideTitleFooters }), ...(rtl !== undefined && { rtl }), ...(notesMaster && { notesMaster }), ...(Object.keys(authors).length && { commentAuthors: authors }),
  };
  return { ...content, media: only(document.media, mediaOf(content, document)) };
}

const labeled = (from: string | undefined): Partial<Clip> => (from === undefined ? {} : { from });

export function copySlides(document: Presentation, selection: SlideSelection, from?: string): Clip | undefined {
  const slides = slidesIn(document, selection).map(({ slide }) => slide);
  return slides.length ? { kind: 'slides', content: presentationOf(document, slides), ...labeled(from) } : undefined;
}

// The selected shapes, out of the groups they are in, with what the show does with them.
export function copyDrawings(document: Presentation, selection: DrawingSelection, from?: string): Clip | undefined {
  const placed = placedIn(document, selection, onSlides(document)), at = sheetOfDrawing(placed[0]?.path ?? []), sheet = at && sheetAt(document, at);
  if (!sheet) return undefined;
  const shapes = placed.filter(({ path }) => sheetOfDrawing(path)?.join('/') === at.join('/')).map(({ drawing, frame }): Drawing => ({ ...(sheet.notesMaster ? released(drawing, sheet) : drawing), frame }));
  const { id = '256', timing, theme, colorMap } = (at[0] === 'slides' && at.length === 2 ? sheet.slide! : {}) as Partial<Slide>;
  const slide: Slide = { id, layout: sheet.slide?.layout ?? layoutAt(document, at), shapes, ...(timing && { timing }), ...(theme && { theme }), ...(colorMap && { colorMap }) };
  const draft = new Draft({ ...document, slides: [slide] }), copied = new Set(Array.from(everyDrawing(shapes), (drawing) => drawing.id));
  const others = new Draft(document).get<SlideBase>(at)?.shapes ?? [];
  if (timing) forgetShapes(draft, ['slides', 0], new Set(Array.from(everyDrawing(others), (drawing) => drawing.id).filter((other) => !copied.has(other))));
  return { kind: 'drawings', content: presentationOf(document, draft.document.slides), ...labeled(from) };
}

const layoutAt = ({ layouts, masters }: Presentation, [list, id]: Path): string => (list === 'layouts' ? String(id) : entryOf(masters, String(id))?.layouts[0] ?? Object.keys(layouts)[0] ?? '');
