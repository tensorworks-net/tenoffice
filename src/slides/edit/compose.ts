// Puts new slides, as content.ts has them, into a presentation: what is on them goes into the places of their layouts.
import { addMedia, cropToFit, Draft, insert, newNumber, sizeOf, type NewDrawing } from '../../core/drawing/edit/index.ts';
import type { Fill, Placeholder } from '../../core/drawing/model.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { textOf, type Blocks } from '../../core/text/content.ts';
import type { Hyperlink, ParagraphProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type RichText } from '../../core/text/text.ts';
import { isDot, type Animated, type NewBackground, type NewSlide, type SlideContent } from '../content.ts';
import type { Background, Layout, Presentation, Slide } from '../model.ts';
import { paragraphOf, sheetAt, type Sheet } from '../resolve/index.ts';
import { addAnimation, type NewAnimation } from './animations.ts';
import { selectSlides, type SlideSelection } from './context.ts';
import { addPlayerOf, isPictureOf, pictureOf, settleIn } from './drawings.ts';
import { openNotes } from './notes.ts';
import { holderLike, isEdge, isHolder, isTitle, type Holder } from './placeholders.ts';
import { addSection } from './sections.ts';
import { bring } from './slides.ts';

// Before the slide that is at `index` now. Links go to slides by their names, whether they are new or have been there.
export function insertSlides(document: Presentation, index: number, slides: readonly NewSlide[], newId: (i: number) => string = () => newNumber()): Edit<SlideSelection> {
  const draft = new Draft(document), ids = slides.map((_, i) => newId(i)), names = new Map<string, string>();
  for (const [i, { name }] of [...document.slides, ...slides].entries()) if (name !== undefined) names.set(name, document.slides[i]?.id ?? ids[i - document.slides.length]!);
  const made = slides.map(({ title, content, notes: _, section: _1, layout, background, ...rest }, i): Slide => {
    const parts = partsOf(content), places = parts.filter((part) => !isFree(part)).length;
    return { ...rest, id: ids[i]!, layout: layoutFor(document, layout, title !== undefined, places), shapes: [], ...(background !== undefined && { background: backgroundOf(draft, background) }) };
  });
  const { selection } = bring(draft, index, made);
  for (const [i, { title, content, notes, section }] of slides.entries()) {
    new Composer(draft, index + i).compose(title, partsOf(content));
    if (notes !== undefined) draft.add(openNotes(draft.document, index + i, textOf(notes)).ops);
    if (section !== undefined) draft.add(addSection(draft.document, selectSlides(index + i), section).ops);
    const at = ['slides', index + i], slide = draft.get<Slide>(at)!, linked = withLinks(slide, names);
    if (linked !== slide) draft.turn(at, linked);
  }
  return { ops: draft.ops, selection };
}

// ---- what there is ----

// Paragraphs that follow one another are one text, with the strings among them. Everything else is a thing of its own, and
// so are strings alone, and lists.
const isBlock = (part: SlideContent): part is Block => typeof part === 'object' && 'type' in part && (part.type === 'paragraph' || 'block' in part);
function partsOf(content: NewSlide['content']): readonly SlideContent[] {
  if (content === undefined) return [];
  if (!isList(content)) return [content];
  const parts: SlideContent[] = [];
  let texts: SlideContent[] = [];
  const close = (): void => {
    if (texts.some(isBlock)) parts.push(texts as Blocks);
    else parts.push(...texts);
    texts = [];
  };
  for (const part of content) {
    if (typeof part === 'string' || isBlock(part)) { texts.push(part); continue; }
    close();
    parts.push(part);
  }
  close();
  return parts;
}
const isList = (content: SlideContent | readonly SlideContent[]): content is readonly SlideContent[] => Array.isArray(content);

const isText = (part: SlideContent): part is Blocks => typeof part === 'string' || isList(part) || 'blocks' in part || isBlock(part);
// What is animated, however often it is said, and how.
function animated(part: SlideContent): { readonly content: Exclude<SlideContent, Animated>; readonly animations: readonly NewAnimation[] } {
  if (isText(part) || !('animations' in part)) return { content: part, animations: [] };
  const { content, animations } = animated(part.content);
  return { content, animations: [...animations, ...part.animations] };
}
const isFree = (part: SlideContent): boolean => !isText(part) && ('animations' in part ? isFree(part.content) : part.frame !== undefined);

// ---- where it goes ----

const placesOn = ({ shapes }: Layout): Holder[] => shapes.filter(isHolder).filter(({ placeholder }) => !isTitle(placeholder) && !isEdge(placeholder.type));
const USUAL: Readonly<Record<number, string>> = { 0: 'titleOnly', 1: 'obj', 2: 'twoObj', 4: 'twoTxTwoObj' };

function layoutFor({ layouts, masters, masterOrder }: Presentation, wanted: string | undefined, hasTitle: boolean, count: number): string {
  const all = masterOrder.flatMap((id) => entryOf(masters, id)?.layouts ?? []).flatMap((id) => { const layout = entryOf(layouts, id); return layout ? { id, layout } : []; });
  const type = hasTitle || count ? USUAL[count] : 'blank';
  const found = wanted !== undefined ? all.find(({ layout }) => layout.name === wanted) ?? all.find(({ id }) => id === wanted)
    : all.find(({ layout }) => layout.type === type) ?? all.find(({ layout }) => placesOn(layout).length === count && layout.shapes.some(({ placeholder }) => placeholder && isTitle(placeholder)) === hasTitle);
  if (found) return found.id;
  throw new RangeError(wanted === undefined ? `No layout has ${count} places: name one, or give things a frame` : `There is no layout '${wanted}', only ${all.map(({ layout }) => `'${layout.name}'`).join(', ')}`);
}

const HOLDS: Readonly<Record<string, readonly Placeholder['type'][]>> = {
  text: ['body', 'subtitle', 'object'], picture: ['picture', 'object', 'clipArt'], chart: ['chart', 'object'], table: ['table', 'object'], diagram: ['diagram', 'object'],
};

class Composer {
  readonly #draft: Draft<Presentation>;
  readonly #path: Path;
  readonly #list: Path;
  readonly #layout: Layout;
  readonly #left: Holder[];                // places with nothing in them yet

  constructor(draft: Draft<Presentation>, index: number) {
    [this.#draft, this.#path, this.#list] = [draft, ['slides', index], ['slides', index, 'shapes']];
    this.#layout = entryOf(draft.document.layouts, draft.document.slides[index]!.layout)!;
    this.#left = placesOn(this.#layout);
  }

  compose(title: Blocks | undefined, parts: readonly SlideContent[]): void {
    if (title !== undefined) this.#write(this.#layout.shapes.filter(isHolder).find(({ placeholder }) => isTitle(placeholder)), 'title', title);
    const all: { readonly path: Path; readonly animations: readonly NewAnimation[] }[] = [];
    // Those with a frame of their own go in together, as far as they follow one another: there may be thousands.
    let free: { readonly drawing: NewDrawing; readonly animations: readonly NewAnimation[] }[] = [];
    const insertFree = (): void => {
      if (!free.length) return;
      const { ops, selection } = insert(this.#draft.document, this.#list, free.map(({ drawing }) => drawing));
      this.#draft.add(ops);
      for (const [i, { path }] of selection.drawings.entries()) all.push({ path: this.#withPlayer(path), animations: free[i]!.animations });
      free = [];
    };
    for (const part of parts) {
      const { content, animations } = animated(part), drawing = isText(content) ? undefined : isPictureOf(content) ? pictureOf(this.#draft, content) : content;
      if (drawing?.frame) { free.push({ drawing, animations }); continue; }
      insertFree();
      all.push({ path: drawing ? this.#hold(drawing) : this.#write(this.#take('text'), 'text', content as Blocks), animations });
    }
    insertFree();
    for (const { path, animations } of all) for (const animation of animations) this.#draft.add(addAnimation(this.#draft.document, { drawings: [{ path }] }, animation).ops);
  }

  #hold(drawing: NewDrawing): Path {
    const holder = this.#take(drawing.type), path = this.#empty(holder, drawing.type);
    settleIn(this.#draft, { path, holder: this.#draft.get<Holder>(path)! }, drawing);
    return this.#withPlayer(path);
  }

  #withPlayer(path: Path): Path {
    addPlayerOf(this.#draft, path);
    return path;
  }

  // The first place that is for such things.
  #take(kind: string): Holder | undefined {
    const at = this.#left.findIndex(({ placeholder: { type } }) => entryOf(HOLDS, kind)?.includes(type));
    return at < 0 ? undefined : this.#left.splice(at, 1)[0];
  }

  #empty(holder: Holder | undefined, kind: string): Path {
    if (!holder) throw new RangeError(`The layout '${this.#layout.name}' has no place for ${kind === 'title' ? 'a title' : `this ${kind}`}: choose another, or give it a frame`);
    const count = this.#draft.get<Slide>(this.#path)!.shapes.length;
    this.#draft.insert(this.#list, count, [holderLike(holder, String(count + 2), count + 1)]);
    return [...this.#list, count];
  }

  #write(holder: Holder | undefined, kind: string, content: Blocks): Path {
    const path = this.#empty(holder, kind);
    this.#draft.set([...path, 'text'], suited(textOf(content), this.#draft.get<Holder>(path)!, sheetAt(this.#draft.document, path)!));
    return path;
  }
}

// ---- how it looks ----

// A text for a place whose paragraphs have marks, as the design wants them: these go to those that are items of a list, and
// others do without. Numbers are given the room that they need there.
function suited(text: RichText, holder: Holder, sheet: Sheet): RichText {
  if (holder.type !== 'shape') return text;
  return { blocks: text.blocks.map((block) => (isParagraph(block) ? { ...block, props: suitedProps(block.props) } : block)) };

  function suitedProps(props: ParagraphProps): ParagraphProps {
    const { bullet, indentStart: _, indentFirst: _1, ...rest } = props, { paragraph = {}, character = {} } = paragraphOf(holder as Holder & { type: 'shape' }, { level: props.level ?? 0 }, sheet);
    const isMarked = paragraph.bullet?.type !== undefined && paragraph.bullet.type !== 'none', edge = (paragraph.indentStart ?? 0) + (paragraph.indentFirst ?? 0);
    if (bullet === undefined) return isMarked ? { ...props, bullet: { type: 'none' }, indentStart: props.indentStart ?? edge, indentFirst: props.indentFirst ?? 0 } : props;
    if (isDot(props)) return isMarked ? rest : props;
    const room = bullet.type === 'number' ? (character.size ?? 18) * 1.5 : undefined;
    return room === undefined ? props : { ...rest, bullet, indentStart: edge + room, indentFirst: -room };
  }
}

export function backgroundOf(draft: Draft<Presentation>, background: NewBackground): Background {
  const fill = (): Fill => {
    if (typeof background === 'string') return { type: 'solid', color: { rgb: background.replace('#', '').toUpperCase() } };
    if ('data' in background) {
      const { width, height } = draft.document, size = sizeOf(background), crop = size && cropToFit(size, { width, height }, 'fill');
      return { type: 'image', media: addMedia(draft, background), ...(crop && { crop }) };
    }
    return 'type' in background ? background : { type: 'solid', color: background };
  };
  return { fill: fill() };
}

// ---- links ----

// The same with links to slides by their names led to the slides themselves.
function withLinks<T>(value: T, names: ReadonlyMap<string, string>): T {
  if (!names.size || typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  let changed: Record<string, unknown> | undefined;
  for (const [key, inner] of Object.entries(value)) {
    const next: unknown = isLink(key, inner) && names.has(inner.anchor!) ? { ...inner, anchor: names.get(inner.anchor!) } : withLinks<unknown>(inner, names);
    if (next !== inner) setEntry(changed ??= (Array.isArray(value) ? [...value] : { ...value }) as Record<string, unknown>, key, next);
  }
  return (changed ?? value) as T;
}
const isLink = (key: string, value: unknown): value is Hyperlink => (key === 'link' || key === 'hoverLink') && (value as Hyperlink | undefined)?.anchor !== undefined;
