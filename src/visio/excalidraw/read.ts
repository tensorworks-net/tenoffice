// Drawings of Excalidraw, read: each element becomes a shape of a board, with the text that stands in it, its groups become
// groups and what its arrows are bound to is what they hold on to. All that has no place here goes along with the shapes.
import { fromBase64, toBase64 } from '../../core/base64.ts';
import { cssColor } from '../../core/html/values.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { DamagedError, DocumentError } from '../../core/error.ts';
import { sniff } from '../../core/image/sniff.ts';
import type { Media, ReadOptions } from '../../core/document/document.ts';
import { blankBoard, UNIT, WHITE, type NewBoard } from '../board.ts';
import { standText, type Stand } from '../edit/bends.ts';
import { fastened, type End } from '../edit/glue.ts';
import { related } from '../edit/refs.ts';
import { newShape } from '../edit/make.ts';
import { rounded } from '../formula/value.ts';
import type { Cell, Cells, Connect, Row, VisioDocument, VisioShape } from '../model.ts';
import { RELATION } from '../resolve/relations.ts';
import { bindingOf, elementOf, groupsOf, idIn, isRecord, type Element, type Raw, type Spot } from './elements.ts';
import { fontName, isKnownFont } from './fonts.ts';
import { holdText, type OwnFile, type OwnPicture, type OwnShape } from './own.ts';
import { shapeOf, spotsOf, type Box, type Built } from './shapes.ts';

export const TYPE = 'excalidraw', CLIPBOARD = 'excalidraw/clipboard';

// ---- the file ----

const DEEPEST = 200, MOST = 10_000, MOST_POINTS = 5e5; // brackets in brackets. Elements that are shown, and points of their lines: Excalidraw itself has trouble with a tenth of that

// What is nested too deep is no drawing, and nothing could take it apart.
function checkNesting(text: string): void {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const letter = text.charCodeAt(i);
    if (letter === 0x22) { for (i++; i < text.length && text.charCodeAt(i) !== 0x22; i++) if (text.charCodeAt(i) === 0x5c) i++; } else if (letter === 0x5b || letter === 0x7b) { if (++depth > DEEPEST) throw new DamagedError('The drawing is nested too deep'); } else if (letter === 0x5d || letter === 0x7d) depth--;
  }
}

function parse(data: Uint8Array): Raw {
  const text = new TextDecoder().decode(data);
  checkNesting(text);
  let file: unknown;
  try { file = JSON.parse(text); } catch (error) {
    if (error instanceof SyntaxError) throw new DamagedError('This is no drawing of Excalidraw, or it is damaged', { cause: error });
    throw error;
  }
  const type = isRecord(file) ? file['type'] : undefined;
  if (!isRecord(file) || (type !== undefined && type !== TYPE && type !== CLIPBOARD) || (type === undefined && !Array.isArray(file['elements']))) throw new DocumentError('unsupported', 'This is no drawing of Excalidraw');
  return file;
}

// ---- pictures ----

const HEADER = /^data:([^;,]{0,100})((?:;[^;,]{0,100}){0,5}),/;

function decoded(url: string): { readonly media: Media; readonly header?: string } | undefined { // `header`: what makes the same address of it again
  const [header, type = '', more = ''] = HEADER.exec(url.slice(0, 1000)) ?? [];
  if (header === undefined) return undefined;
  const isBase64 = /;\s*base64$/i.test(more), text = url.slice(header.length);
  let data: Uint8Array;
  try { data = isBase64 ? fromBase64(text) : new TextEncoder().encode(decodeURIComponent(text)); } catch (error) {
    if (error instanceof URIError) return undefined;
    throw error;
  }
  if (!data.length) return undefined;
  return { media: { type: sniff(data)?.type ?? (type || 'application/octet-stream'), data }, ...(isBase64 && url === dataUrl(type, data) && { header: type }) };
}
export const dataUrl = (type: string, data: Uint8Array): string => `data:${type};base64,${toBase64(data)}`;

const EXTENSIONS: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' };

// ---- lines and what they are bound to ----

interface Shown { readonly element: Element; readonly at: number; id: string; label?: { readonly element: Element; readonly at: number } }

const POINTS: readonly Spot[] = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]], CORNERS: readonly Spot[] = [[0, 0], [1, 0], [1, 1], [0, 1]], AROUND = 48;

// By parts of its size from the top left, on the outline.
const outlineOf = ({ kind }: Element): readonly Spot[] => (kind === 'ellipse' ? Array.from({ length: AROUND }, (_, i): Spot => [0.5 + 0.5 * Math.cos((2 * Math.PI * i) / AROUND), 0.5 + 0.5 * Math.sin((2 * Math.PI * i) / AROUND)]) : kind === 'diamond' ? POINTS : CORNERS);

const CLOSE = 1;                           // unit: an end that reaches no farther into a shape than this is on its edge
type Place = { readonly site: Spot } | { readonly stand: Stand };

// How an end that is bound to a shape stands to it: at a place in it that goes along with it, or in front of its edge.
function placeOf(target: Element, end: Spot, beside: Spot, isFixed: boolean): Place {
  const { x, y, width, height, angle } = target, cos = Math.cos(angle), sin = Math.sin(angle), middleX = x + width / 2, middleY = y + height / 2;
  const inside = ([px, py]: Spot): Spot => { const right = px - middleX, down = py - middleY; return [right * cos + down * sin + width / 2, down * cos - right * sin + height / 2]; }, [ex, ey] = inside(end), [ax, ay] = inside(beside);
  const share = (value: number, size: number): number => (size > 0 ? value / size : 0.5), site: Spot = [share(ex, width), share(ey, height)], dx = ex - ax, dy = ey - ay, long = Math.hypot(dx, dy);
  if (isFixed || !(long > 0) || !(width > 0) || !(height > 0)) return { site };
  const outline = outlineOf(target);
  let met = Infinity;                      // how far along the way from `beside` to `end`, which is at 1, it meets the outline
  for (const [i, [u, v]] of outline.entries()) {
    const [s, t] = outline.at(i - 1)!, px = s * width, py = t * height, qx = (u - s) * width, qy = (v - t) * height, size = dx * qy - dy * qx;
    if (Math.abs(size) < 1e-9) continue;
    const along = ((px - ax) * qy - (py - ay) * qx) / size, on = ((px - ax) * dy - (py - ay) * dx) / size;
    if (along >= 0 && on >= 0 && on <= 1) met = Math.min(met, along);
  }
  if (met === Infinity) return { stand: { gap: 5 * UNIT } };
  const gap = (met - 1) * long;
  if (gap < -CLOSE) return { site };
  // It points at the place where its way comes nearest to the middle
  const nearest = Math.max(met, ((width / 2 - ax) * dx + (height / 2 - ay) * dy) / (long * long)), aim = { x: share(ax + dx * nearest, width), y: share(ay + dy * nearest, height) }, isMiddle = Math.abs(aim.x - 0.5) < 0.02 && Math.abs(aim.y - 0.5) < 0.02;
  return { stand: { gap: Math.max(0, gap) * UNIT, ...(!isMiddle && aim.x > 0 && aim.x < 1 && aim.y > 0 && aim.y < 1 && { aim }) } };
}

// ---- groups ----

interface Leaf { readonly shown: Shown; readonly built: Built; readonly path: readonly string[]; readonly groups: string[] }
type Node = Leaf | { readonly group: string; readonly nodes: readonly Node[] };
const DEEPEST_GROUP = 40;

// Elements are a group here if they are all there is of it and nothing stands between them.
function grouped(leaves: readonly Leaf[], depth: number, onSplit: () => void): Node[] {
  const sizes = new Map<string, number>(), nodes: Node[] = [];
  for (const { path } of leaves) if (path[depth] !== undefined) sizes.set(path[depth], (sizes.get(path[depth]) ?? 0) + 1);
  for (let from = 0; from < leaves.length;) {
    const group = leaves[from]!.path[depth];
    let to = from + 1;
    if (group === undefined) { nodes.push(leaves[from]!); from = to; continue; }
    while (to < leaves.length && leaves[to]!.path[depth] === group) to++;
    const all = leaves.slice(from, to);
    if (all.length > 1 && all.length === sizes.get(group) && depth < DEEPEST_GROUP) {
      const inner = grouped(all, depth + 1, onSplit);
      for (const { groups } of all) groups.push(group);
      nodes.push({ group, nodes: inner });
    } else {
      if (all.length !== sizes.get(group)) onSplit();
      nodes.push(...all);
    }
    from = to;
  }
  return nodes;
}

const leavesIn = (node: Node): readonly Leaf[] => ('group' in node ? node.nodes.flatMap(leavesIn) : [node]);
function boxOf(node: Node): Box {
  if (!('group' in node)) return node.built.box;
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (const one of node.nodes) { const box = boxOf(one); left = Math.min(left, box.left); bottom = Math.min(bottom, box.bottom); right = Math.max(right, box.right); top = Math.max(top, box.top); }
  return { left, bottom, right, top };
}

interface Outer { readonly id: string; readonly box: Box }

// A length or a place in a group is said as a part of it.
function inGroup(cell: Cell | undefined, outer: Outer, along: 'Width' | 'Height', isPlace: boolean): Cell {
  const { left, bottom, right, top } = outer.box, size = along === 'Width' ? right - left : top - bottom, value = rounded(Number(cell?.value ?? 0) - (isPlace ? (along === 'Width' ? left : bottom) : 0));
  return { ...cell, value, ...(cell?.formula === undefined && size > 0 && { formula: `Sheet.${outer.id}!${along}*${rounded(value / size)}` }) };
}
const PLACES = [['PinX', 'Width', true], ['PinY', 'Height', true]] as const, SIZES = [['Width', 'Width', false], ['Height', 'Height', false]] as const, ENDS = [['BeginX', 'Width', true], ['BeginY', 'Height', true], ['EndX', 'Width', true], ['EndY', 'Height', true]] as const;
const moved = (cells: Cells, isLine: boolean, outer: Outer | undefined): Cells => (outer ? { ...cells, ...Object.fromEntries((isLine ? [...PLACES, ...ENDS] : [...PLACES, ...SIZES]).map(([name, along, isPlace]) => [name, inGroup(cells[name], outer, along, isPlace)])) } : cells);

// What the next shape is to look like: it goes into the styles of the board, which all new shapes there go by. Files that Excalidraw
// saves do not say it, but other programs may.
function nextLook(appState: Raw): NewBoard {
  const number = (key: string, least: number, most: number): number | undefined => { const value = entryOf(appState, key); return typeof value === 'number' && value >= least && value <= most ? value : undefined; };
  const roundness = appState['currentItemRoundness'], arrowType = appState['currentItemArrowType'];
  const roughness = number('currentItemRoughness', 0, 2), width = number('currentItemStrokeWidth', 0.1, 100), size = number('currentItemFontSize', 1, 1000), font = appState['currentItemFontFamily'], color = appState['currentItemStrokeColor'], ink = typeof color === 'string' ? cssColor(color) : undefined;
  return {
    ...((roundness === 'sharp' || roundness === 'round') && { roundness }),
    ...((arrowType === 'sharp' || arrowType === 'round' || arrowType === 'elbow') && { arrowType }),
    ...(roughness !== undefined && { roughness }), ...(width !== undefined && { width }), ...(size !== undefined && { size }), ...(isKnownFont(font) && { font: fontName(font) }),
    ...(ink && 'rgb' in ink && !ink.changes?.length && { ink: `#${ink.rgb.toLowerCase()}` }),
  };
}

// ---- all of it ----

export function readDrawing(data: Uint8Array, { onWarning }: ReadOptions = {}): VisioDocument {
  const file = parse(data), all: readonly unknown[] = Array.isArray(file['elements']) ? file['elements'] : [], rest: { at: number; element: unknown }[] = [], warned = new Set<string>();
  const warn = (message: string): void => { if (!warned.has(message)) onWarning?.({ message }); warned.add(message); };

  // What is to be seen, and the texts that stand in something
  const shown: Shown[] = [], byId = new Map<string, Shown>(), texts: { readonly element: Element; readonly at: number }[] = [];
  const show = (element: Element, at: number): void => { const one: Shown = { element, at, id: '' }, id = idIn(element.raw); shown.push(one); if (id !== undefined && !byId.has(id)) byId.set(id, one); };
  let count = 0, points = 0;
  for (const [at, raw] of all.entries()) {
    const element = isRecord(raw) && raw['isDeleted'] === true ? undefined : elementOf(raw);
    if (!element || ++count > MOST || (points += element.points.length) > MOST_POINTS) {
      if (!isRecord(raw) || raw['isDeleted'] !== true) warn(element ? 'The drawing has too many elements to show them all. The others are kept' : 'Some elements of the drawing are not known here. They are kept, but not shown');
      rest.push({ at, element: raw });
    } else if (element.kind === 'text' && typeof raw === 'object' && typeof element.raw['containerId'] === 'string') texts.push({ element, at });
    else show(element, at);
  }
  const labels = new Map<string, Shown>();
  for (const text of texts) {
    const container = byId.get(String(text.element.raw['containerId'])), id = idIn(text.element.raw);
    if (container && !container.label && (/^(?:box|ellipse|diamond|arrow)$/.test(container.element.kind))) { container.label = text; if (id !== undefined && !labels.has(id)) labels.set(id, container); } else show(text.element, text.at);
  }
  shown.sort((a, b) => a.at - b.at);
  for (const [i, one] of shown.entries()) one.id = String(i + 1);

  // Pictures
  const given = isRecord(file['files']) ? file['files'] : {}, media: Record<string, Media> = {}, files: Record<string, OwnPicture> = {}, mediaOf = new Map<string, string>();
  const wanted = new Set(shown.flatMap(({ element: { kind, raw } }) => (kind === 'image' && typeof raw['fileId'] === 'string' ? [raw['fileId']] : [])));
  for (const [id, one] of Object.entries(given)) {
    const url = isRecord(one) ? one['dataURL'] : undefined, picture = wanted.has(id) && typeof url === 'string' ? decoded(url) : undefined;
    if (wanted.has(id) && !picture) warn('Some pictures of the drawing are damaged');
    if (!picture || !isRecord(one)) { setEntry(files, id, { file: one }); continue; }
    const name = `image${mediaOf.size + 1}.${entryOf(EXTENSIONS, picture.media.type) ?? /\/([a-z0-9]{1,8})$/.exec(picture.media.type)?.[1] ?? 'bin'}`;
    setEntry(media, name, picture.media);
    mediaOf.set(id, name);
    setEntry(files, id, { file: picture.header === undefined ? one : { ...one, dataURL: null }, media: name, ...(picture.header !== undefined && { header: picture.header }) });
  }

  const built = shown.map((one): Leaf => {
    const { element, id, label } = one, picture = element.kind === 'image' ? mediaOf.get(String(element.raw['fileId'])) : undefined;
    return { shown: one, built: shapeOf(element, id, { ...(picture !== undefined && { media: picture }), ...(label && { label: label.element }) }), path: groupsOf(element).toReversed(), groups: [] };
  });

  // What arrows are bound to
  const connects: Connect[] = [], sites = new Map<string, Spot[]>(), held = new Map<string, { readonly cells: Record<string, Cell>; readonly rows: Record<string, Row>; readonly ends: string[] }>();
  for (const { shown: { element, id }, built: { isLine, shape } } of built) {
    if (!isLine) continue;
    for (const [end, name] of [['start', 'Begin'], ['end', 'End']] as const) {
      const binding = bindingOf(element, end), target = binding && (byId.get(binding.to) ?? labels.get(binding.to));
      if (!binding || !target || target.id === id) continue;
      const spots = spotsOf(element), isStart = end === 'start', place = placeOf(target.element, spots.at(isStart ? 0 : -1)!, spots.at(isStart ? 1 : -2)!, binding.isInside || element.raw['elbowed'] === true || !/^(?:box|ellipse|diamond|image|web|text|frame)$/.test(target.element.kind));
      const own = held.get(id) ?? { cells: {}, rows: {}, ends: [] };
      let site: string | undefined, index = 0;
      if ('site' in place) {
        const list = sites.get(target.id) ?? [], existing = built[Number(target.id) - 1]!.built.shape.sections['Connection'];
        index = Object.keys(existing?.rows ?? {}).length + list.length;
        site = `board${list.push(place.site)}`;
        sites.set(target.id, list);
      } else own.rows[`board${name}`] = { cells: { Value: { value: standText(place.stand), unit: 'STR' } } };
      const said = fastened(id, name as End, { shape: target.id, ...(site !== undefined && { site }) }, index);
      connects.push(said.connect);
      for (const cell of [`${name}X`, `${name}Y`]) setEntry(own.cells, cell, { ...entryOf(shape.cells, cell), formula: said.formula });
      own.cells[isStart ? 'BegTrigger' : 'EndTrigger'] = said.trigger;
      own.ends.push(holdText(name, site, 'stand' in place ? standText(place.stand) : ''));
      held.set(id, own);
    }
  }

  // Groups, and what is in frames
  const nodes = grouped(built, 0, () => warn('Some groups of the drawing have other shapes between theirs. They are kept, but their shapes are by themselves here')), inFrame = new Map<string, string[]>(), frameOf = new Map<Node, Shown>(), isFramed = new Set<Leaf>();
  let last = shown.length;
  const ids = new Map<Node, string>(nodes.flatMap(function name(node): [Node, string][] { return 'group' in node ? [[node, String(++last)], ...node.nodes.flatMap(name)] : [[node, node.shown.id]]; }));
  for (const node of nodes) {
    const inside = leavesIn(node), wantedFrame = inside[0]?.shown.element.raw['frameId'], frame = typeof wantedFrame === 'string' ? byId.get(wantedFrame) : undefined;
    if (frame?.element.kind !== 'frame' || inside.some(({ shown: one }) => one.element.kind === 'frame' || one.element.raw['frameId'] !== wantedFrame)) continue;
    frameOf.set(node, frame);
    for (const leaf of inside) isFramed.add(leaf);
    inFrame.set(frame.id, [...(inFrame.get(frame.id) ?? []), ids.get(node)!]);
  }

  const make = (node: Node, outer: Outer | undefined): VisioShape => {
    const id = ids.get(node)!, relation = frameOf.get(node), relations = new Map<number, readonly string[]>([...(relation ? [[RELATION.containers, [relation.id]] as const] : []), ...(inFrame.has(id) ? [[RELATION.members, inFrame.get(id)!] as const] : [])]), standing: Cells = relations.size ? { Relationships: related(relations) } : {};
    if ('group' in node) {
      const box = boxOf(node), width = rounded(box.right - box.left), height = rounded(box.top - box.bottom), { sections: _, ...base } = newShape(id, { path: [], x: 0, y: 0, width: width * 72, height: height * 72 }, (style) => style);
      const cells: Cells = { ...base.cells, PinX: { value: rounded((box.left + box.right) / 2) }, PinY: { value: rounded((box.bottom + box.top) / 2) }, Width: { value: width }, Height: { value: height }, LinePattern: { value: 0 }, FillPattern: { value: 0 }, ...standing };
      return { ...base, type: 'group', cells: moved(cells, false, outer), sections: {}, shapes: node.nodes.map((one) => make(one, { id, box })), own: JSON.stringify({ shape: id, group: node.group }) };
    }
    const { shown: { element, at, label }, built: { shape, isLine }, groups } = node, hold = held.get(id), more = sites.get(id), picture = shape.image?.media;
    const own: OwnShape = { shape: id, at, element: element.raw, ...(label && { label: { at: label.at, element: label.element.raw } }), ...(groups.length && { groups }), ...(isFramed.has(node) && { in: String(element.raw['frameId']) }), ...(hold && { held: hold.ends }), ...(picture !== undefined && { media: picture }) };
    const wide = Number(shape.cells['Width']?.value ?? 0), high = Number(shape.cells['Height']?.value ?? 0), connection = shape.sections['Connection'], user = shape.sections['User'];
    return {
      ...shape, cells: moved({ ...shape.cells, ...hold?.cells, ...standing }, isLine, outer), own: JSON.stringify(own),
      sections: {
        ...shape.sections, ...(hold && Object.keys(hold.rows).length > 0 && { User: { rows: { ...user?.rows, ...hold.rows } } }),
        ...(more && { Connection: { rows: { ...connection?.rows, ...Object.fromEntries(more.map(([u, v], i): [string, Row] => [`board${i + 1}`, { name: `board${i + 1}`, type: 'Connection', cells: { X: { value: rounded(u * wide), formula: `Width*${rounded(u)}` }, Y: { value: rounded((1 - v) * high), formula: `Height*${rounded(1 - v)}` } } }])) } } }),
      },
    };
  };
  const shapes = nodes.map((node) => make(node, undefined));

  // And the file itself
  const appState = isRecord(file['appState']) ? file['appState'] : {}, ground = cssColor(typeof appState['viewBackgroundColor'] === 'string' ? appState['viewBackgroundColor'] : undefined), color = ground && 'rgb' in ground ? ground.rgb : WHITE;
  const known = new Set<string>(), twice = new Set<string>(), spoken = new Set<string>();
  for (const raw of all) {
    if (!isRecord(raw)) continue;
    const id = idIn(raw), bound = raw['boundElements'];
    if (id !== undefined) { if (known.has(id)) twice.add(id); known.add(id); }
    if (Array.isArray(bound)) for (const one of bound) if (isRecord(one) && typeof one['id'] === 'string') spoken.add(one['id']);
  }
  const loose = [...[...spoken].filter((id) => !known.has(id)), ...twice];
  const own: OwnFile = { file: Object.fromEntries(Object.entries(file).map(([key, value]) => [key, key === 'elements' ? null : key === 'files' && isRecord(value) ? {} : value])), color, ...(rest.length && { rest }), ...(Object.keys(files).length && { files }), ...(loose.length && { loose }) };
  const board = blankBoard({ color, ...nextLook(appState) });
  return { ...board, pages: [{ ...board.pages[0]!, shapes, ...(connects.length && { connects }) }], media, own: JSON.stringify(own) };
}
