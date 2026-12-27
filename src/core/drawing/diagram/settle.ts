// What was changed on the shapes that a diagram (SmartArt) was drawn as, and not on the diagram itself. What it says is what
// counts, and the shapes only show that; but whoever goes through all texts of a document, or all shapes, comes to them
// too. So before a diagram is written, or laid out anew, it is made to say the same as they do: the texts go to its points,
// looks and places to its boxes. If it has no words for something, as for a shape that is gone, it becomes a group of
// ordinary shapes, unless it has been edited itself: then its shapes are nothing that anybody still sees.
import type { Media } from '../../document/document.ts';
import { equal } from '../../equal.ts';
import type { XmlElement } from '../../package/xml.ts';
import { applyDelta, mapOffset, patch, sliceText } from '../../text/delta.ts';
import { changeFor } from '../../text/edit/apart.ts';
import { difference } from '../../text/edit/delete.ts';
import { textLength, type RichText } from '../../text/text.ts';
import { textApart } from '../backdrop.ts';
import { boxOf, digestOf, digestOfShapes, drawnFrom, isEdited } from '../diagram-shapes.ts';
import type { Presets } from '../geometry/presets.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import { NO_FRAME } from '../geometry/transform.ts';
import type { DiagramContent, DiagramFrame, Drawing, Frame, Group } from '../model.ts';
import { withShape } from '../ooxml/diagram-boxes.ts';
import { openDiagram, openPart, pointsOf, readContent, textOf, withBody, withChanges, withText, type OpenDiagram } from '../ooxml/diagram-data.ts';
import { DRAWN_KEYS, LOOK_KEYS, readDrawn, withShapes, type ShapeChange, type ShapeKey } from '../ooxml/diagram-drawing.ts';
import { pointsShown } from './showing.ts';

type AllMedia = Readonly<Record<string, Media>>;

export interface Settled {
  readonly drawing: DiagramFrame | Group;
  readonly media?: AllMedia;               // what it needs beside the document's
  readonly isPart?: true;                  // something was changed that is lost
}

// For who lays it out: the diagram, and the media with those it has come to need.
export function settledDiagram(diagram: DiagramFrame, media: AllMedia): readonly [DiagramFrame, AllMedia] {
  const { drawing, media: more } = settle(diagram, media);
  return [drawing.type === 'diagram' ? drawing : diagram, more ? { ...media, ...more } : media];
}

// The same diagram if nothing was changed on its shapes. `frame`: where it is, if it does not say it itself.
export function settle(diagram: DiagramFrame, media: AllMedia, { frame = diagram.frame, presets }: { readonly frame?: Frame | undefined; readonly presets?: Presets } = {}): Settled {
  const { shapes, parts, drawn } = diagram;
  if (!shapes?.length || (drawn?.shapes !== undefined && drawn.shapes === digestOfShapes(shapes))) return { drawing: diagram };
  const drawing = openPart(parts.drawing, media), id = /^([^/]+)\//.exec(shapes[0]!.id)?.[1] ?? diagram.id; // the id that it had when they got theirs
  // Without the file they are from, nobody knows what was changed on them, but that something was.
  if (!drawing.root) return { drawing: drawn?.shapes !== undefined && !isEdited(diagram) ? ordinary(diagram, shapes, frame, presets) : diagram };
  // The colors and the layout that the shapes were read with: the diagram may have been given others since.
  const open = openDiagram(diagram, media), { layout, colors } = drawn ? openDiagram({ parts: drawn.parts }, media).parts : open.parts;
  const before = readDrawn(drawing.root, { data: open.parts.data, layout, colors }, id, drawing.read);
  if (equal(before, shapes)) return { drawing: diagram };

  const { changes, others } = changesOf(before, shapes), base = readContent(open.parts.data, open.read);
  const hasNewContent = drawn ? isEdited(diagram) : diagram.content !== undefined && digestOf(diagram.content) !== digestOf(base);
  const said = open.parts.data && sayInData({ ...diagram, id, shapes: before }, open.parts.data, base, [...changes.values()], open, media);
  if (!hasNewContent && (others || !said || said.isPart)) return { drawing: ordinary(diagram, shapes, frame, presets) };
  if (!said) return { drawing: diagram, isPart: true };

  const added: Record<string, Media> = {}, add = (name: string, medium: Media): string => {
    let n = 1;
    while (Object.hasOwn(media, `${name}${n}.xml`)) n++;
    added[`${name}${n}.xml`] = medium;
    return `${name}${n}.xml`;
  };
  const { drawing: _, ...kept } = parts, data = said.data === open.parts.data ? parts.data : add('data', open.changed(said.data)), now = readContent(said.data, open.read);
  const next: DiagramFrame = { ...diagram, content: hasNewContent ? merged(diagram.content!, base, now) : now, parts: { ...kept, ...(data !== undefined && { data }) } };
  if (hasNewContent || said.isShownTwice) {
    const { shapes: __, ...anew } = next;
    return { drawing: anew, media: added, ...((others || said.isPart) && { isPart: true }) };
  }
  const settled = { ...next, parts: { ...next.parts, drawing: add('drawing', drawing.changed(withShapes(drawing.root, changes, drawing.write))) } };
  return { drawing: { ...settled, ...(drawn && { drawn: { ...drawnFrom(settled), shapes: digestOfShapes(shapes) } }) }, media: added };
}

// ---- what is not as it was ----

interface Changed {
  readonly changes: ReadonlyMap<number, ShapeChange>; // by the place among the shapes of the file
  readonly others: boolean;                // there are some more of which the diagram cannot say it
}

function changesOf(before: readonly Drawing[], after: readonly Drawing[]): Changed {
  const changes = new Map<number, ShapeChange>(), left = Map.groupBy(after, ({ id }) => id); // two may be called alike
  let others = before.length !== after.length || before.some(({ id }, i) => after[i]!.id !== id);
  let at = -1;
  for (const from of before) {
    if (from.type === 'shape') at++;
    const to = left.get(from.id)?.shift();
    if (!to || equal(from, to)) continue;  // one that is gone was counted above
    if (from.type !== 'shape' || to.type !== 'shape') { others = true; continue; }
    const keys = new Set(([...new Set([...Object.keys(from), ...Object.keys(to)])] as ShapeKey[]).filter((key) => !equal(from[key], to[key])));
    if ([...keys].every((key) => DRAWN_KEYS.has(key))) changes.set(at, { from, to, keys }); else others = true;
  }
  return { changes, others };
}

// ---- in the data ----

interface Said {
  readonly data: XmlElement;               // the same element if it is as before
  readonly isPart: boolean;                // not all can be said there
  readonly isShownTwice: boolean;          // a text that was changed in one shape is in another one too, which has it as it was
}
type Change = (point: XmlElement) => XmlElement;

const NOTHING: RichText = { blocks: [{ type: 'paragraph', props: {}, content: [] }] }, BOX_KEYS: readonly ShapeKey[] = ['frame', 'geometry', 'style', ...LOOK_KEYS];

function sayInData(diagram: DiagramFrame, data: XmlElement, base: DiagramContent, all: readonly ShapeChange[], { read, write }: OpenDiagram, media: AllMedia): Said {
  const ofText = all.filter(({ keys }) => keys.has('text') || keys.has('body')), shown = ofText.length ? pointsShown({ ...diagram, content: base }, media) : new Map<string, readonly string[]>();
  const points = new Map(pointsOf(data).map((point) => [point.attributes['modelId'] ?? '', point])), texts = new Map<string, RichText>(), changes = new Map<string, Change>();
  const change = (id: string, next: Change): void => { const before = changes.get(id); changes.set(id, before ? (point) => next(before(point)) : next); };
  let isPart = false;
  for (const { from, to, keys } of ofText) {
    const ids = (shown.get(from.id) ?? []).filter((id) => points.has(id));
    if (keys.has('body') && ids[0] !== undefined) change(ids[0], (point) => withBody(point, from.body ?? {}, to.body ?? {}, read, write)); // the first has the word for all
    if (!keys.has('text')) continue;
    const before = ids.map((id) => texts.get(id) ?? textOf(points.get(id)!, read)), after = spread(before, { from: from.text ?? NOTHING, to: to.text ?? NOTHING });
    if (!after) isPart = true;
    after?.forEach((text, i) => { if (text !== before[i]) texts.set(ids[i]!, text); });
  }
  for (const [id, text] of texts) change(id, (point) => withText(point, text, write));
  for (const one of all) {
    if (!BOX_KEYS.some((key) => one.keys.has(key))) continue;
    if (points.has(boxOf(one.from))) change(boxOf(one.from), (box) => withShape(box, one, read, write)); else isPart = true;
  }
  return { data: changes.size ? withChanges(data, changes) : data, isPart, isShownTwice: [...texts.keys()].some((id) => [...shown.values()].filter((ids) => ids.includes(id)).length > 1) };
}

// The texts of the points of a shape with what was changed in its own, which is all of theirs one after the other. Undefined if
// there are none, or if two of them would become one.
function spread(texts: readonly RichText[], change: { readonly from: RichText; readonly to: RichText }): readonly RichText[] | undefined {
  const all: RichText = { blocks: texts.flatMap(({ blocks }) => blocks) }, delta = texts.length ? changeFor(all, change) : undefined;
  if (!delta) return texts.length ? texts : undefined;
  const now = applyDelta(all, delta), ends: number[] = [];
  for (const text of texts) {
    const end = (ends.at(-1) ?? 0) + textLength(text);
    if (mapOffset(delta, end - 1, 1, true) === undefined) return undefined;
    ends.push(end);
  }
  const stops = ends.map((end, i) => (i === ends.length - 1 ? textLength(now) : mapOffset(delta, end, -1)!));
  return stops.map((stop, i) => sliceText(now, stops[i - 1] ?? 0, stop));
}

// ---- a diagram that was changed itself as well ----

// What it says now, with what became of the points of the file by their shapes.
function merged(content: DiagramContent, before: DiagramContent, after: DiagramContent): DiagramContent {
  const was = new Map(before.points.map((point) => [point.id, point])), now = new Map(after.points.map((point) => [point.id, point]));
  return { ...content, points: content.points.map((point) => {
    const [from, to] = [was.get(point.id), now.get(point.id)];
    if (!from || !to || equal(from, to)) return point;
    const delta = changeFor(point.text, { from: from.text, to: to.text }), look = patch(point.look ?? {}, difference(from.look ?? {}, to.look ?? {})), { look: _, ...rest } = point;
    return { ...rest, ...(delta && { text: applyDelta(point.text, delta) }), ...(Object.keys(look).length && { look }) };
  }) };
}

// ---- ordinary shapes ----

function ordinary({ shapes: _, parts: __, drawn: ___, content: ____, placeholder: _____, extra: ______, background, ...rest }: DiagramFrame, shapes: readonly Drawing[], frame: Frame = NO_FRAME, presets?: Presets): Group {
  const { width, height } = frame;
  return { ...rest, type: 'group', frame, inner: { x: 0, y: 0, width, height }, children: shapes.flatMap((shape) => asOrdinary(shape, presets)), ...(background && { background }) };
}

// Its text stands in the shape, as far from its sides as it did, or in a box of its own if it was not in there.
function asOrdinary(shape: Drawing, presets: Presets | undefined): Drawing[] {
  if (shape.type !== 'shape' || !shape.textFrame || !shape.frame) return [shape];
  const { textFrame: to, body, ...own } = shape, { frame } = shape, { insetLeft = 7.2, insetTop = 3.6, insetRight = 7.2, insetBottom = 3.6 } = body ?? {}, { textRect } = resolveGeometry(own.geometry, frame.width, frame.height, presets);
  const isInside = to.x > frame.x - 1 && to.y > frame.y - 1 && to.x + to.width < frame.x + frame.width + 1 && to.y + to.height < frame.y + frame.height + 1;
  const isInMiddle = Math.hypot(to.x + to.width / 2 - frame.x - frame.width / 2, to.y + to.height / 2 - frame.y - frame.height / 2) < 1, isPlain = !frame.rotation && !frame.flipH && !frame.flipV;
  if (to.rotation || !isInside || !(isPlain || isInMiddle)) return textApart(shape);
  const [x, y] = [to.x - frame.x - textRect.x, to.y - frame.y - textRect.y];
  return [{ ...own, body: { ...body, insetLeft: insetLeft + x, insetTop: insetTop + y, insetRight: insetRight + textRect.width - x - to.width, insetBottom: insetBottom + textRect.height - y - to.height } }];
}
