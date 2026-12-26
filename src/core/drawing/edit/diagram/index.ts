// Editing diagrams (SmartArt), wherever they are: what they say, how they are laid out, and in what colors and style. They
// are laid out anew by core/drawing/diagram when they are painted (load the painters again after an edit) and written. To be
// loaded when somebody works on one.
import type { Media } from '../../../document/document.ts';
import type { Edit, Path } from '../../../document/op.ts';
import { entryOf } from '../../../entries.ts';
import { elements, parseXml, writeXml, xml } from '../../../package/xml.ts';
import { isParagraph, paragraph, type Paragraph, type RichText } from '../../../text/text.ts';
import type { DiagramFrame, DiagramPoint, Frame, Shape } from '../../model.ts';
import { insert, textBox } from '../insert.ts';
import { Draft } from '../draft.ts';
import { newGuid } from '../ids.ts';
import { addMedia } from '../media.ts';
import { ownFrame, slotOf, type DrawingOptions, type DrawingSelection } from '../places.ts';
import { writeDefinition } from './definition.ts';
import { LAYOUTS } from './layouts/index.ts';
import { COLORS, STYLES, writeColors, writeStyle, type LookChoice } from './looks.ts';
import { diagramIn, pointPath, type DiagramSelection } from './points.ts';

export {
  addPoint, demote, diagramIn, endOf, joinPoint, movePoints, parentOf, placePoints, pointPath, promote, removePoints, selectPoints, setBranch, setPointLook, splitPoint, type DiagramSelection, type Where,
} from './points.ts';

// ---- what there is to choose from ----

const choices = (all: readonly LookChoice[]): readonly LookChoice[] => all.map(({ id, title, category }) => ({ id, title, category }));
export const DIAGRAM_LAYOUTS = choices(LAYOUTS), DIAGRAM_COLORS = choices(COLORS), DIAGRAM_STYLES = choices(STYLES);

const TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.diagram';
const PARTS = {
  layout: { type: `${TYPE}Layout+xml`, of: (id: string) => { const found = LAYOUTS.find((one) => one.id === id); return found && writeDefinition(found); } },
  colors: { type: `${TYPE}Colors+xml`, of: (id: string) => { const found = COLORS.find((one) => one.id === id); return found && writeColors(found); } },
  style: { type: `${TYPE}Style+xml`, of: (id: string) => { const found = STYLES.find((one) => one.id === id); return found && writeStyle(found); } },
} as const;
type Part = keyof typeof PARTS;

const nameIn = (media: Media | undefined): string | undefined => {
  try {
    return media && parseXml(media.data).attributes['uniqueId']?.replace(/^.*\//, '').replace(/#\d+$/, '');
  } catch {
    return undefined;
  }
};

// The layout, colors and style of a diagram, by the ids of those above. One that is not among them has its own.
export function looksOf(document: { readonly media: Readonly<Record<string, Media>> }, selection: DiagramSelection): { readonly [K in Part]?: string } {
  const parts = diagramIn(document, selection)?.parts ?? {};
  return Object.fromEntries((['layout', 'colors', 'style'] as const).flatMap((part) => { const name = nameIn(entryOf(document.media, parts[part] ?? '')); return name === undefined ? [] : [[part, name]]; }));
}

const partFor = (draft: Draft<unknown>, part: Part, id: string): string | undefined => {
  const data = PARTS[part].of(id);
  return data && addMedia(draft, { type: PARTS[part].type, data });
};

function setPart<D>(document: D, selection: DiagramSelection, part: Part, id: string): Edit<DiagramSelection> {
  const draft = new Draft<unknown>(document), diagram = diagramIn(document, selection);
  if (!diagram || nameIn(draft.get<Media>(['media', diagram.parts[part] ?? ''])) === id) return { ops: [], selection };
  const media = partFor(draft, part, id);
  if (media !== undefined) draft.set([...selection.diagram.path, 'parts', part], media);
  return { ops: draft.ops, selection };
}
export const setLayout = <D>(document: D, selection: DiagramSelection, id: string) => setPart(document, selection, 'layout', id);
export const setColors = <D>(document: D, selection: DiagramSelection, id: string) => setPart(document, selection, 'colors', id);
export const setStyle = <D>(document: D, selection: DiagramSelection, id: string) => setPart(document, selection, 'style', id);

// From right to left, or back.
export function setReversed<D>(document: D, selection: DiagramSelection, reversed: boolean): Edit<DiagramSelection> {
  const draft = new Draft<unknown>(document);
  if (diagramIn(document, selection)?.content) draft.set([...selection.diagram.path, 'content', 'reversed'], reversed || undefined);
  return { ops: draft.ops, selection };
}

// Takes away what was set by hand: looks, the formatting of letters, and boxes that were moved or made larger, which only
// the part with the data knows.
export function resetDiagram<D>(document: D, selection: DiagramSelection): Edit<DiagramSelection> {
  const draft = new Draft<unknown>(document), { path } = selection.diagram, diagram = diagramIn(document, selection), { points = [] } = diagram?.content ?? {};
  for (const [i, { text }] of points.entries()) {
    draft.set([...pointPath(path, i), 'look'], undefined);
    draft.turn([...pointPath(path, i), 'text'], { blocks: text.blocks.map((block) => (isParagraph(block) ? unformatted(block) : block)) });
  }
  const data = draft.get<Media>(['media', diagram?.parts.data ?? '']), bare = data && withoutBoxes(data);
  if (bare) draft.set([...path, 'parts', 'data'], addMedia(draft, bare));
  return { ops: draft.ops, selection };
}
const unformatted = ({ content, mark: _, ...block }: Paragraph): Paragraph =>
  ({ ...block, props: {}, content: content.map(({ props: { link, language } = {}, ...inline }) => ({ ...inline, props: { ...(link && { link }), ...(language && { language }) } })) });

function withoutBoxes(media: Media): Media | undefined {
  try {
    const root = parseXml(media.data), isKept = (type: string | undefined): boolean => type === undefined || !/^pres/.test(type);
    const lists = [...elements(root)].map((list) => (list.name === 'dgm:ptLst' || list.name === 'dgm:cxnLst' ? { ...list, children: [...elements(list)].filter(({ attributes: { type } }) => isKept(type)) } : list));
    return { ...media, data: new TextEncoder().encode(writeXml({ ...root, children: lists })) };
  } catch {
    return undefined;                      // damaged: there is nothing in it that counts
  }
}

// ---- new ones ----

export interface DiagramChoice {
  readonly layout?: string;
  readonly colors?: string;
  readonly style?: string;
}

const blank = (level: number, more: Partial<DiagramPoint> = {}): DiagramPoint => ({ id: newGuid(), level, text: { blocks: [paragraph('')] }, ...more });
// Empty points to begin with, by the kind of layout.
const START: Readonly<Record<string, () => readonly DiagramPoint[]>> = {
  orgChart1: () => [blank(0), blank(1, { assistant: true }), blank(1), blank(1), blank(1)],
  hierarchy: () => [blank(0), blank(1), blank(2), blank(2), blank(1), blank(2)],
  matrix3: () => [blank(0), blank(0), blank(0), blank(0)],
  radial1: () => [blank(0), blank(1), blank(1), blank(1), blank(1)],
  vList5: () => [0, 1, 1, 0, 1, 1, 0, 1, 1].map((level) => blank(level)),
  hList1: () => [0, 1, 1, 0, 1, 1, 0, 1, 1].map((level) => blank(level)),
};

const EMPTY_DATA = new TextEncoder().encode(writeXml(xml('dgm:dataModel', null,
  xml('dgm:ptLst', null, xml('dgm:pt', { modelId: '{00000000-0000-4000-A000-000000000001}', type: 'doc' }, xml('dgm:prSet'), xml('dgm:spPr'))), xml('dgm:cxnLst'), xml('dgm:bg'), xml('dgm:whole'))));

function diagramOf(draft: Draft<unknown>, frame: Frame, { layout = 'default', colors = 'accent1_2', style = 'simple1' }: DiagramChoice, points?: readonly DiagramPoint[]): Omit<DiagramFrame, 'id'> {
  const found = LAYOUTS.find(({ id }) => id === layout) ?? LAYOUTS[0]!, start = entryOf(START, found.id) ?? entryOf(START, found.category) ?? (() => [blank(0), blank(0), blank(0)]);
  const parts = Object.fromEntries((Object.entries({ layout: found.id, colors, style }) as [Part, string][]).flatMap(([part, id]) => { const media = partFor(draft, part, id); return media === undefined ? [] : [[part, media]]; }));
  // It has not been drawn from anything yet.
  return {
    type: 'diagram', name: 'Diagram', frame, content: { points: points ?? start() }, drawn: { parts: {}, content: '' },
    parts: { data: addMedia(draft, { type: `${TYPE}Data+xml`, data: EMPTY_DATA }), ...parts },
  };
}

const selected = ({ drawings: [place] }: DrawingSelection): DiagramSelection => ({ diagram: place!, points: [pointPath(place!.path, 0)].map((path) => ({ path })) });

// Into a list of drawings, with a few empty points or those given. Its first point is selected.
export function insertDiagram<D>(document: D, list: Path, frame: Frame, choice: DiagramChoice = {}, points?: readonly DiagramPoint[]): Edit<DiagramSelection> {
  const draft = new Draft<unknown>(document), made = diagramOf(draft, frame, choice, points), { ops, selection } = insert(draft.document, list, [made]);
  return { ops: [...draft.ops, ...ops], selection: selected(selection) };
}

// ---- from texts and back ----

// A point for each paragraph that says something, by their levels.
export function pointsOfText({ blocks }: RichText): DiagramPoint[] {
  const said = blocks.filter(isParagraph).filter(({ content }) => content.length), least = Math.min(...said.map(({ props: { level = 0 } }) => level));
  let last = -1;
  return said.map(({ props: { level = 0 }, content }) => {
    last = Math.min(last + 1, level - least); // no level is left out
    return { id: newGuid(), level: last, text: { blocks: [{ type: 'paragraph', props: {}, content }] } };
  });
}

export const textOfPoints = (points: readonly DiagramPoint[]): { readonly blocks: readonly Paragraph[] } => ({
  blocks: points.flatMap(({ level, text }) => text.blocks.filter(isParagraph).map((block) => ({ ...block, props: { ...block.props, ...(level && { level: Math.min(8, level) }) } }))),
});

// The text of a shape becomes a diagram in its place.
export function diagramFromText<D>(document: D, path: Path, choice: DiagramChoice = {}, options: DrawingOptions = {}): Edit<DiagramSelection> | undefined {
  const draft = new Draft<unknown>(document), shape = draft.get<Shape>(path), slot = slotOf(path), frame = shape && ownFrame(shape, path, options), points = shape?.text ? pointsOfText(shape.text) : [];
  if (!frame || !slot || !points.length) return undefined;
  const made: DiagramFrame = { ...diagramOf(draft, { x: frame.x, y: frame.y, width: frame.width, height: frame.height }, choice, points), id: shape.id, ...(shape.placeholder && { placeholder: shape.placeholder }) };
  draft.add({ path: slot.list, at: slot.index, remove: 1, insert: [made] });
  return { ops: draft.ops, selection: selected({ drawings: [{ path }] }) };
}

const BULLET = { bullet: { type: 'character', text: '•' } } as const;

// And the diagram becomes a shape with its text, bulleted and as large as there is room for.
export function textFromDiagram<D>(document: D, { diagram: { path } }: DiagramSelection): Edit<DrawingSelection> {
  const draft = new Draft<unknown>(document), diagram = diagramIn(document, { diagram: { path }, points: [] }), slot = slotOf(path), selection = { drawings: [{ path }] };
  if (!diagram?.content || !diagram.frame || !slot) return { ops: [], selection };
  const { blocks } = textOfPoints(diagram.content.points), { id, placeholder, frame } = diagram;
  const text = { blocks: blocks.map((block) => (placeholder ? block : { ...block, props: { ...block.props, ...BULLET, indentStart: 18 * ((block.props.level ?? 0) + 1), indentFirst: -18 } })) };
  const made: Shape = placeholder ? { type: 'shape', id, placeholder, frame, text } : { ...textBox(frame, text, { body: { fit: { type: 'text' } } }), id };
  draft.add({ path: slot.list, at: slot.index, remove: 1, insert: [made] });
  return { ops: draft.ops, selection };
}
