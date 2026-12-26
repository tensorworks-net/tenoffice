// Pasting what was copied, here or elsewhere: slides, shapes, and a design alone. Either it takes on the looks of where it
// goes, or it keeps those it had.
import { boundsOf, copies, Draft, newNumber, type DrawingSelection } from '../../core/drawing/edit/index.ts';
import type { Drawing, ListStyle, Placeholder } from '../../core/drawing/model.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import { newId } from '../../core/document/patch.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { CommentAuthor, Layout, Master, Presentation, Slide, SlideComment } from '../model.ts';
import { isEmptyPlaceholder, onLayout, sheetOf, sheetOfLayout, sheetOfMaster, type Sheet } from '../resolve/index.ts';
import { copyAnimations } from './animations.ts';
import { sheetOfDrawing } from './timing-check.ts';
import { carrier } from './carry.ts';
import type { Clip } from './clip.ts';
import { selectSlides, sheetAt, slidesIn, type SlideSelection } from './context.ts';
import { dropMaster, mastersOf, masterNumber, usesOf } from './design.ts';
import { kindOf, landed, occupy, ownStyles, placeOf, underText } from './drawings.ts';
import { explicit, explicitTableStyle } from './explicit.ts';
import { holds, isEdge, isHolder, isTitle, relayout, type Holder } from './placeholders.ts';
import { resized } from './size.ts';
import { bring, newCommentId } from './slides.ts';
import { flat } from './styles.ts';

export interface PasteOptions {
  readonly formatting?: 'destination' | 'source'; // default 'destination': the theme here
  readonly into?: string;                  // which document this is, as `Clip.from` names it
}

type Carry = <T>(value: T) => T;
type Resize = ReturnType<typeof resized> | undefined;

const resizing = (from: Presentation, to: Presentation): Resize => (from.width === to.width && from.height === to.height ? undefined : resized(from, to, 'fit'));

// ---- layouts and masters ----

// Which layout of a master here a slide from elsewhere gets: the one of the same name, or for the same purpose. If there
// is none, its own comes along to stand on this master.
function layoutsOn(draft: Draft<Presentation>, from: Presentation, master: string, carry: Carry, resize: Resize): (id: string) => string {
  const found = new Map<string, string>();
  return (id) => {
    const there = found.get(id), { layouts, masters } = draft.document, own = entryOf(from.layouts, id), all = entryOf(masters, master)!.layouts.filter((other) => entryOf(layouts, other));
    if (there !== undefined) return there;
    const named = own?.name === undefined ? undefined : all.find((other) => entryOf(layouts, other)!.name === own.name), alike = own?.type === undefined || own.type === 'cust' ? undefined : all.find((other) => entryOf(layouts, other)!.type === own.type);
    const next = named ?? alike ?? (own ? addTo(draft, master, placed(carry(own), resize)) : all[0] ?? id);
    found.set(id, next);
    return next;
  };
}

const placed = <T extends Layout | Presentation['masters'][string]>(sheet: T, resize: Resize): T => (resize ? resize.standing(sheet) : sheet);

function addTo(draft: Draft<Presentation>, master: string, layout: Layout): string {
  const id = masterNumber();
  draft.set(['layouts', id], { ...layout, master });
  draft.insert(['masters', master, 'layouts'], entryOf(draft.document.masters, master)!.layouts.length, [id]);
  return id;
}

// The master and the layout as they are elsewhere: the same if they have been brought before, or this is where they are from.
function layoutsOf(draft: Draft<Presentation>, from: Presentation, carry: Carry, resize: Resize): (id: string) => string {
  const masters = new Map<string, string>(), layouts = new Map<string, string>(), bare = <T extends object>(sheet: T): T => ({ ...sheet, theme: '', layouts: [], master: '' });
  const { defaultText } = draft.document, ownMaster = (id: string): Master => standingAlone(entryOf(from.masters, id)!, sheetOfMaster(from, id), defaultText);
  const ownLayout = (id: string): Layout => standingAlone(entryOf(from.layouts, id)!, sheetOfLayout(from, id), defaultText);
  const masterFor = (id: string): string => {
    const known = masters.get(id), { document } = draft;
    if (known !== undefined) return known;
    const theme = carry(entryOf(from.themes, entryOf(from.masters, id)!.theme)), own = placed(carry(ownMaster(id)), resize);
    let now = Object.keys(document.masters).find((other) => equal(bare(entryOf(document.masters, other)!), bare(own)) && equal(entryOf(document.themes, entryOf(document.masters, other)!.theme), theme));
    if (now === undefined) {
      now = masterNumber();
      const themeId = newId('theme', document.themes);
      draft.set(['themes', themeId], theme);
      draft.set(['masters', now], { ...own, theme: themeId, layouts: [] });
      draft.insert(['masterOrder'], document.masterOrder.length, [now]);
      for (const layout of own.layouts) if (entryOf(from.layouts, layout)) layouts.set(layout, addTo(draft, now, placed(carry(ownLayout(layout)), resize)));
    }
    masters.set(id, now);
    return now;
  };
  return (id) => {
    const layout = entryOf(from.layouts, id);
    if (!layout || !entryOf(from.masters, layout.master)) return Object.keys(draft.document.layouts)[0] ?? id;
    const master = masterFor(layout.master), known = layouts.get(id);
    if (known !== undefined) return known;
    const own = placed(carry(ownLayout(id)), resize), all = draft.document.layouts;
    const now = entryOf(draft.document.masters, master)!.layouts.find((other) => entryOf(all, other) && equal(bare(entryOf(all, other)!), bare(own))) ?? addTo(draft, master, own);
    layouts.set(id, now);
    return now;
  };
}

// Whether each placeholder of a slide that had a place on its layout has the same on another.
function suits({ shapes }: Slide, old: Layout | undefined, layout: Layout): boolean {
  return shapes.every((shape) => {
    if (!isHolder(shape) || isEdge(shape.placeholder.type) || (old && !onLayout(shape.placeholder, old.shapes))) return true;
    const place = onLayout(shape.placeholder, layout.shapes)?.placeholder;
    return place !== undefined && (isTitle(shape.placeholder) ? isTitle(place) : place.type === shape.placeholder.type);
  });
}

// A slide put on another layout, before it is in the presentation. `old` is the one it stood on.
function onOther(document: Presentation, slide: Slide, old: Layout | undefined, to: string): Slide {
  const wanted = entryOf(document.layouts, to);
  if (!wanted || suits(slide, old, wanted)) return { ...slide, layout: to };
  const before = ' before', draft = new Draft<Presentation>({ ...document, layouts: { ...document.layouts, ...(old && { [before]: { ...old, master: wanted.master } }) }, slides: [{ ...slide, layout: before }] });
  relayout(draft, ['slides', 0], to);
  return draft.document.slides[0]!;
}

// ---- slides ----

// Puts copied slides in after the last that is selected, or at `at`. Those from a presentation of another size are fitted.
export function pasteSlides(document: Presentation, selection: SlideSelection, clip: Clip, { formatting = 'destination', into, at }: PasteOptions & { readonly at?: number } = {}): Edit<SlideSelection> {
  const { content } = clip, draft = new Draft(document), last = slidesIn(document, selection).at(-1)?.index ?? document.slides.length - 1, index = Math.max(0, Math.min(at ?? last + 1, document.slides.length));
  const ids = new Map(content.slides.map(({ id }) => [id, newNumber()])), carry = carrier(draft, content, { slides: ids, known: into !== undefined && into === clip.from }), resize = resizing(content, document);
  const beside = document.slides[index - 1] ?? document.slides[index], master = entryOf(document.layouts, beside?.layout ?? '')?.master ?? mastersOf(document, { slides: [] })[0];
  const keeps = formatting === 'source' || master === undefined || !entryOf(document.masters, master);
  const layoutFor = keeps ? layoutsOf(draft, content, carry, resize) : layoutsOn(draft, content, master, carry, resize), authorFor = authorsOf(draft, content);
  const made = content.slides.map((slide): Slide => {
    const own = keeps ? standingAlone(slide, sheetOf(content, slide), document.defaultText) : slide;
    const carried = carry(own), fitted = resize ? resize.slide(carried) : carried, to = layoutFor(slide.layout), old = entryOf(content.layouts, slide.layout);
    const next = keeps ? { ...fitted, layout: to } : onOther(draft.document, fitted, old, to);
    return { ...next, id: ids.get(slide.id)!, ...(slide.comments && { comments: commentsFor(slide.comments, authorFor) }) };
  });
  return bring(draft, index, made);
}

// Text that is in no place for titles or contents stands on the presentation's defaults: a slide, layout or master that
// goes where they are others takes along those it had. In shapes that are no placeholders they count for more than what
// the master says.
function standingAlone<T extends Slide | Layout | Master>(own: T, sheet: Sheet, defaults: ListStyle | undefined): T {
  const { defaultText } = sheet.presentation;
  if (equal(defaultText, defaults)) return own;
  const shapes = (all: readonly Drawing[]): Drawing[] => all.map((shape): Drawing =>
    (shape.type === 'group' ? { ...shape, children: shapes(shape.children) } : shape.type === 'shape' && shape.text && !shape.placeholder ? { ...shape, listStyle: ownStyles(shape, sheet, [sheet.master?.otherStyle, defaults]) } : shape));
  return { ...own, ...('layouts' in own && { otherStyle: flat([defaultText, own.otherStyle], [defaults]) }), shapes: shapes(own.shapes) };
}

// The older kind of authors has numbers, which mean someone else in every presentation; there it is the name that counts.
function authorsOf(draft: Draft<Presentation>, { commentAuthors: from = {} }: Presentation): (id: string) => string {
  const found = new Map<string, string>();
  return (id) => {
    const known = found.get(id), own: CommentAuthor | undefined = entryOf(from, id), there = draft.document.commentAuthors ?? {}, isNumbered = (name: string): boolean => /^\d+$/.test(name);
    if (known !== undefined || !own) return known ?? id;
    const same = entryOf(there, id)?.name === own.name || (entryOf(there, id) && !isNumbered(id)) ? id : isNumbered(id) ? Object.keys(there).find((other) => isNumbered(other) && entryOf(there, other)!.name === own.name) : undefined;
    const now = same ?? (entryOf(there, id) ? newNumber(1) : id);
    if (same === undefined) draft.set(['commentAuthors', now], own);
    found.set(id, now);
    return now;
  };
}

function commentsFor(comments: readonly SlideComment[], authorFor: (id: string) => string): SlideComment[] {
  const ids = new Map(comments.map(({ id, author }) => [id, newCommentId(authorFor(author))]));
  return comments.map((comment) => ({ ...comment, id: ids.get(comment.id)!, author: authorFor(comment.author), ...(comment.parent !== undefined && { parent: ids.get(comment.parent) ?? comment.parent }) }));
}

// ---- shapes ----

const STEP = 12;                           // points that a copy lies beside what it would cover

// Puts copied shapes in front of what is in a list: on a slide, a layout, a notes page. They come where they were, or
// about a point, but not exactly over the same, and where they can be seen.
export function pasteDrawings(document: Presentation, list: Path, clip: Clip, { formatting = 'destination', into, at }: PasteOptions & { readonly at?: readonly [x: number, y: number] } = {}): Edit<DrawingSelection> {
  const { content } = clip, [slide] = content.slides, to = sheetAt(document, list), there = new Draft(document).get<readonly Drawing[]>(list);
  if (!slide || !to || !there) return { ops: [], selection: { drawings: [] } };
  const draft = new Draft(document), from = sheetOf(content, slide), sheet = sheetOfDrawing([...list, 0]) ?? [];
  const foreign = formatting === 'source' && !(equal(from.theme, to.theme) && equal(from.colorMap, to.colorMap) && equal(from.master?.otherStyle, to.master?.otherStyle) && equal(content.defaultText, document.defaultText));
  const carry = carrier(draft, content, { known: into !== undefined && into === clip.from, ...(foreign && { styles: (style) => explicitTableStyle(style, from) }) });
  const onSheet = sheet.length + 1 === list.length, isSlide = to.slide !== undefined && !to.notesMaster && onSheet;

  // Something from a placeholder goes into an empty one of the same kind.
  const vacant = isSlide && !foreign ? there.flatMap((drawing, index) => (isHolder(drawing) && isEmptyPlaceholder(drawing) ? { holder: drawing as Holder, index } : [])) : [];
  const homes = new Map<Drawing, { readonly holder: Holder; readonly index: number }>();
  for (const drawing of slide.shapes) {
    const place = isHolder(drawing) ? vacant.findIndex(({ holder: { placeholder } }) => (isTitle(placeholder) ? isTitle(drawing.placeholder) : placeholder.type === drawing.placeholder.type && holds(placeholder, drawing))) : -1;
    if (place >= 0) homes.set(drawing, vacant.splice(place, 1)[0]!);
  }
  const taken = new Set(there.flatMap(({ placeholder }) => (placeholder ? [placeOf(placeholder)] : [])));
  const landing = slide.shapes.map((drawing) => {
    if (foreign) return explicit(drawing, from, underText(to));
    if (homes.has(drawing)) return drawing;
    const own = landed(drawing, from, onSheet ? kindOf(to) : 'slide', taken);
    if (own.placeholder) taken.add(placeOf(own.placeholder));
    return own;
  });
  const { drawings, ids } = copies(carry(landing)), end = there.length, places: { path: Path }[] = [], added: Drawing[] = [];
  const move = shift(drawings.filter((_, i) => !homes.has(slide.shapes[i]!)), there, document, at);
  for (const [i, drawing] of drawings.entries()) {
    const home = homes.get(slide.shapes[i]!);
    if (home) occupy(draft, [...list, home.index], home.holder, drawing);
    else added.push(drawing.frame ? { ...drawing, frame: { ...drawing.frame, x: drawing.frame.x + move[0], y: drawing.frame.y + move[1] } } : drawing);
    places.push({ path: [...list, home ? home.index : end + added.length - 1] });
  }
  draft.insert(list, end, added);
  if (sheet.length === 2) copyAnimations(draft, sheet, carry(slide.timing), ids);
  return { ops: draft.ops, selection: { drawings: places } };
}

// Where they go from where they were: to a place, or beside what they would cover, or into the middle if nobody would see them.
export function shift(drawings: readonly Drawing[], there: readonly Drawing[], { width, height }: Presentation, at: readonly [x: number, y: number] | undefined): readonly [x: number, y: number] {
  const boxes = drawings.flatMap(({ frame }) => (frame ? boundsOf(frame) : []));
  if (!boxes.length) return [0, 0];
  const left = Math.min(...boxes.map(({ x }) => x)), top = Math.min(...boxes.map(({ y }) => y)), right = Math.max(...boxes.map((box) => box.x + box.width)), bottom = Math.max(...boxes.map((box) => box.y + box.height));
  const about = ([x, y]: readonly [number, number]): readonly [number, number] => [x - (left + right) / 2, y - (top + bottom) / 2];
  if (at) return about(at);
  if (left >= width || top >= height || right <= 0 || bottom <= 0) return about([width / 2, height / 2]);
  const key = (x: number, y: number, wide: number, high: number): string => [x, y, wide, high].map((value) => Math.round(value * 10)).join(' ');
  const covered = new Set(there.flatMap(({ frame }) => (frame ? key(frame.x, frame.y, frame.width, frame.height) : [])));
  let by = 0;
  while (by < STEP * 200 && drawings.some(({ frame }) => frame && covered.has(key(frame.x + by, frame.y + by, frame.width, frame.height)))) by += STEP;
  return [by, by];
}

// ---- designs ----

// Gives the selected slides, or all if none is, the design of another presentation: its master, theme and layouts.
// Masters that no slide stands on any more go.
export function applyDesign(document: Presentation, selection: SlideSelection, design: Presentation, master = design.masterOrder[0]): Edit<SlideSelection> {
  const own = master === undefined ? undefined : entryOf(design.masters, master), chosen = slidesIn(document, selection.slides.length ? selection : selectSlides(...document.slides.keys()));
  if (!own) return { ops: [], selection };
  const draft = new Draft(document), carry = carrier(draft, design), find = layoutsOf(draft, design, carry, resizing(design, document)), first = own.layouts.find((id) => entryOf(design.layouts, id));
  if (first === undefined) return { ops: [], selection };
  const base = find(first), now = entryOf(draft.document.layouts, base)!.master, was = new Set(document.masterOrder), before = new Set(chosen.map(({ slide }) => entryOf(document.layouts, slide.layout)?.master));
  const layoutFor = layoutsOn(draft, document, now, (value) => value, undefined);
  for (const { path, slide } of chosen) {
    if (entryOf(document.layouts, slide.layout)?.master === now) continue;
    const to = layoutFor(slide.layout);
    if (suits(slide, entryOf(document.layouts, slide.layout), entryOf(draft.document.layouts, to)!)) draft.set([...path, 'layout'], to);
    else relayout(draft, path, to);
  }
  for (const id of was) if (id !== now && entryOf(draft.document.masters, id) && !usesOf(draft.document, { master: id }) && (before.has(id) || !document.slides.length)) dropMaster(draft, id);
  return { ops: draft.ops, selection };
}
