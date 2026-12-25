// What a diagram (SmartArt) says, out of the part of a file that holds its data and back into it: its points as an outline,
// each with its text. ECMA-376 part 1, 21.4.3. What the outline does not have stays as it was in the file: the transitions
// from point to point with their texts, and what somebody changed on single boxes.
import type { Media } from '../../document/document.ts';
import { Package } from '../../package/opc.ts';
import { child, elements, parseXml, xml, type XmlElement } from '../../package/xml.ts';
import { isParagraph } from '../../text/text.ts';
import { digestOf } from '../diagram-shapes.ts';
import type { DiagramContent, DiagramFrame, DiagramPoint, ShapeLook } from '../model.ts';
import { MediaReader, MediaWriter, type ReadContext, type WriteContext } from './context.ts';
import { readLook, writeLook } from './look.ts';
import { readText, writeText } from './text.ts';

// ---- the parts, among the document's media ----

// What they refer to are media already, by their ids.
class KnownReader extends MediaReader { override add(id: string): string { return id; } }
class KnownWriter extends MediaWriter { override add(id: string): string { return id; } }

const DATA = '/data.xml';
const parsed = new WeakMap<Uint8Array, XmlElement>();

export type DiagramPart = 'data' | 'layout' | 'style' | 'colors';
export interface OpenDiagram {
  readonly parts: { readonly [K in DiagramPart]?: XmlElement }; // without those that are missing or damaged
  readonly read: ReadContext;              // what the data refers to
  readonly write: WriteContext;            // the same, for changed data
}

export function openDiagram({ parts }: Pick<DiagramFrame, 'parts'>, media: Readonly<Record<string, Media>>): OpenDiagram {
  const found: { [K in DiagramPart]?: XmlElement } = {}, references = new Package(), common = { package: references, source: DATA };
  for (const key of ['data', 'layout', 'style', 'colors'] as const) {
    const data = media[parts[key] ?? '']?.data;
    try {
      const root = data && (parsed.get(data) ?? parseXml(data));
      if (!root) continue;
      parsed.set(data, root);
      found[key] = root;
    } catch { /* as if it were not there */ }
  }
  const anchors = new Set<string>();       // slides that links lead to
  for (const { type, target, anchor, ...options } of media[parts.data ?? '']?.relationships ?? []) {
    references.relate(DATA, type, target, options);
    if (anchor) anchors.add(target);
  }
  return {
    parts: found, read: { ...common, media: new KnownReader(references), anchor: (part) => (anchors.has(part) ? part : undefined) },
    write: { ...common, media: new KnownWriter(references, media, ''), part: (anchor) => { anchors.add(anchor); return anchor; } },
  };
}

// The data as it is now, whatever was edited: the same element as in the parts if nothing was. `write` is for pictures and
// links in it.
export function dataOf({ content, drawn, parts: ids }: Pick<DiagramFrame, 'content' | 'drawn' | 'parts'>, { parts, read, write }: OpenDiagram): XmlElement | undefined {
  if (!content) return parts.data;
  const isSameMaking = !drawn || (['layout', 'style', 'colors'] as const).every((key) => drawn.parts[key] === ids[key]);
  if (parts.data && isSameMaking && digestOf(content) === digestOf(contentIn(parts.data, read))) return parts.data;
  return writeData(parts.data, content, parts, write);
}

const contents = new WeakMap<XmlElement, DiagramContent>();
function contentIn(data: XmlElement, context: ReadContext): DiagramContent {
  let content = contents.get(data);
  if (!content) contents.set(data, content = readContent(data, context));
  return content;
}

// ---- the outline ----

// The point that each is below, by its place in the outline; -1 for the outermost.
export function parentsOf(points: readonly Pick<DiagramPoint, 'level'>[]): number[] {
  const open: number[] = [];
  return points.map(({ level }, i) => {
    while (open.length && points[open.at(-1)!]!.level >= level) open.pop();
    const parent = open.at(-1) ?? -1;
    open.push(i);
    return parent;
  });
}

const BRANCHES = { std: 'standard', hang: 'both', l: 'left', r: 'right' } as const;
const FORMER = Object.fromEntries(Object.entries(BRANCHES).map(([word, name]) => [name, word]));

const settingsOf = (point: XmlElement): Readonly<Record<string, string>> => child(point, 'dgm:prSet')?.attributes ?? {};
const variableOf = (point: XmlElement, name: string): string | undefined => child(point, 'dgm:prSet', 'dgm:presLayoutVars', name)?.attributes['val'];
const typeOf = ({ attributes: { type = 'node' } }: XmlElement): string => type;
const pointsOf = (data: XmlElement | undefined): XmlElement[] => [...elements(child(data, 'dgm:ptLst'), 'dgm:pt')];

interface Tie { readonly id: string; readonly from: string; readonly to: string; readonly order: number; readonly ownOrder: number; readonly before?: string; readonly after?: string }

function tiesOf(data: XmlElement | undefined, wanted: string): Tie[] {
  return [...elements(child(data, 'dgm:cxnLst'), 'dgm:cxn')].filter(({ attributes: { type = 'parOf' } }) => type === wanted).map(({ attributes }) => {
    const { modelId = '', srcId = '', destId = '', srcOrd, destOrd, parTransId, sibTransId } = attributes;
    return { id: modelId, from: srcId, to: destId, order: Number(srcOrd) || 0, ownOrder: Number(destOrd) || 0, ...(parTransId && { before: parTransId }), ...(sibTransId && { after: sibTransId }) };
  }).sort((a, b) => a.order - b.order);
}

// The boxes that show a point before any other: what was set for one of them was set for it.
function shownBy(data: XmlElement | undefined): (point: string) => readonly XmlElement[] {
  const boxes = new Map(pointsOf(data).filter((point) => typeOf(point) === 'pres').map((point) => [point.attributes['modelId'], point]));
  const shown = Map.groupBy(tiesOf(data, 'presOf').filter(({ to, ownOrder }) => ownOrder === 0 && boxes.has(to)), ({ from }) => from);
  return (point) => (shown.get(point) ?? []).map(({ to }) => boxes.get(to)!);
}

const lookIn = (point: XmlElement | undefined, context: ReadContext): ShapeLook => {
  const { geometry: _, ...look } = readLook(child(point, 'dgm:spPr'), context);
  return look;
};

export function readContent(data: XmlElement | undefined, context: ReadContext): DiagramContent {
  const all = pointsOf(data), byId = new Map(all.map((point) => [point.attributes['modelId'] ?? '', point])), shown = shownBy(data);
  const boxes = Map.groupBy(all.filter((point) => typeOf(point) === 'pres'), (point) => settingsOf(point)['presAssocID']);
  const below = Map.groupBy(tiesOf(data, 'parOf'), ({ from }) => from), points: DiagramPoint[] = [], seen = new Set<string>();
  const add = (parent: string, level: number): void => {
    for (const { to } of below.get(parent) ?? []) {
      const point = byId.get(to), type = point && typeOf(point);
      if (!point || seen.has(to) || (type !== 'node' && type !== 'asst')) continue; // damaged, or a loop
      seen.add(to);
      const text = child(point, 'dgm:t'), look = [point, ...shown(to)].reduce((sum: ShapeLook, one) => ({ ...sum, ...lookIn(one, context) }), {});
      const branch = (boxes.get(to) ?? []).map((box) => variableOf(box, 'dgm:hierBranch')).find((value) => value !== undefined && value in BRANCHES);
      points.push({
        id: to, level, text: text ? readText(text, context).text : { blocks: [{ type: 'paragraph', props: {}, content: [] }] }, ...(type === 'asst' && { assistant: true }),
        ...(branch && { branch: BRANCHES[branch as keyof typeof BRANCHES] }), ...(Object.keys(look).length && { look }),
      });
      add(to, level + 1);
    }
  };
  const root = all.find((point) => typeOf(point) === 'doc')?.attributes['modelId'] ?? '';
  add(root, 0);
  return { points, ...((boxes.get(root) ?? []).some((box) => variableOf(box, 'dgm:dir') === 'rev') && { reversed: true }) };
}

// ---- writing ----

// An id that is the same for the same thing every time, so that a diagram is always written alike.
export function idFor(what: string): string {
  const hex = [0x811c9dc5, 0x1b873593, 0x9e3779b9, 0x85ebca6b].map((seed) => {
    let hash = seed;
    for (let i = 0; i < what.length; i++) hash = Math.imul(hash ^ what.charCodeAt(i), 0x01000193) ^ (hash >>> 13);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }).join('').toUpperCase();
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-A${hex.slice(17, 20)}-${hex.slice(20)}}`;
}

// The same element with these children in place of those that it has by their names, and where the schema has them.
const PARTS_OF_POINT = ['dgm:prSet', 'dgm:spPr', 'dgm:t', 'dgm:extLst'];
function withParts(point: XmlElement, ...parts: readonly XmlElement[]): XmlElement {
  const names = new Set(parts.map(({ name }) => name)), all = [...[...elements(point)].filter(({ name }) => !names.has(name)), ...parts];
  return { ...point, children: all.sort((a, b) => PARTS_OF_POINT.indexOf(a.name) - PARTS_OF_POINT.indexOf(b.name)) };
}

export function withSettings(point: XmlElement, settings: Readonly<Record<string, string | undefined>>, variables?: Readonly<Record<string, string | undefined>>): XmlElement {
  const old = child(point, 'dgm:prSet'), attributes = Object.fromEntries(Object.entries({ ...old?.attributes, ...settings }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  const list = child(old, 'dgm:presLayoutVars'), left = [...elements(list)].filter(({ name }) => !(variables && name.slice(4) in variables));
  const own = VARIABLES.flatMap((name) => { const value = variables?.[name]; return value === undefined ? left.filter((one) => one.name === `dgm:${name}`) : [xml(`dgm:${name}`, { val: value || undefined })]; });
  const others = [...elements(old)].filter(({ name }) => name !== 'dgm:presLayoutVars');
  return withParts(point, xml('dgm:prSet', attributes, own.length > 0 && xml('dgm:presLayoutVars', null, own), others));
}
const VARIABLES = ['orgChart', 'chMax', 'chPref', 'bulletEnabled', 'dir', 'hierBranch', 'animOne', 'animLvl', 'resizeHandles'];

export const EMPTY_LOOK = xml('dgm:spPr'), SAYS_NOTHING = xml('dgm:t', null, xml('a:bodyPr'), xml('a:lstStyle'), xml('a:p', null, xml('a:endParaRPr', { lang: 'en-US' })));
const idIn = (part: XmlElement | undefined): string | undefined => part?.attributes['uniqueId'] || undefined;
const kindIn = (part: XmlElement | undefined): string | undefined => child(part, 'dgm:catLst', 'dgm:cat')?.attributes['type'];

function writeData(
  old: XmlElement | undefined, content: DiagramContent, { layout, style, colors }: OpenDiagram['parts'], write: WriteContext,
): XmlElement {
  const { points, reversed } = content, all = pointsOf(old), byId = new Map(all.map((point) => [point.attributes['modelId'] ?? '', point]));
  const root = all.find((point) => typeOf(point) === 'doc') ?? xml('dgm:pt', { modelId: idFor('doc'), type: 'doc' }), rootId = root.attributes['modelId']!;
  const parents = parentsOf(points), ids: string[] = [], orders = new Map<number, number>(), ties = new Map(tiesOf(old, 'parOf').map((tie) => [tie.to, tie]));
  const isSameLayout = (idIn(layout) ?? '') === (settingsOf(root)['loTypeId'] ?? ''), written: XmlElement[] = [], connections: XmlElement[] = [], used = new Set([rootId]);
  written.push(withParts(withSettings(root, {
    loTypeId: idIn(layout), loCatId: kindIn(layout), qsTypeId: idIn(style), qsCatId: kindIn(style), csTypeId: idIn(colors), csCatId: kindIn(colors), phldr: undefined,
  }, { dir: reversed ? 'rev' : undefined }), child(root, 'dgm:spPr') ?? EMPTY_LOOK, child(root, 'dgm:t') ?? SAYS_NOTHING));

  // A transition as it was, or a new one.
  const transition = (id: string | undefined, type: string, tie: string, of: string): string => {
    const known = byId.get(id ?? ''), own = known && !used.has(id!) ? id! : idFor(`${of} ${type}`);
    used.add(own);
    written.push(known && own === id ? known : withParts(xml('dgm:pt', { modelId: own, type, cxnId: tie }), xml('dgm:prSet'), EMPTY_LOOK, SAYS_NOTHING));
    return own;
  };
  points.forEach(({ id: wanted, text, assistant, branch, look }, i) => {
    const id = used.has(wanted) ? idFor(`${wanted} ${i}`) : wanted, known = byId.get(wanted), said = writeText({ text }, 'dgm:t', write), isEmpty = !text.blocks.some((block) => !isParagraph(block) || block.content.length);
    used.add(id);
    ids.push(id);
    // How the text stands is not said in the outline.
    const [body, list] = ['a:bodyPr', 'a:lstStyle'].map((name) => child(known, 'dgm:t', name)), { type: _, ...attributes } = known?.attributes ?? {};
    const own = { ...known, name: 'dgm:pt', attributes: { ...attributes, modelId: id, ...(assistant && { type: 'asst' }) }, children: known?.children ?? [] };
    written.push(withParts(
      withSettings(own, isEmpty ? { phldr: '1', phldrT: settingsOf(own)['phldrT'] ?? '[Text]' } : { phldr: undefined }, { hierBranch: branch && FORMER[branch] }),
      look ? withoutRaw(writeLook(look, 'dgm:spPr', write)) : EMPTY_LOOK,
      { ...withoutRaw(said), children: [body ?? xml('a:bodyPr'), list ?? xml('a:lstStyle'), ...[...elements(said)].filter(({ name }) => name === 'a:p')] },
    ));
    const tie = ties.get(id), tieId = tie?.id || idFor(`${id} parOf`), parent = parents[i]!, order = orders.get(parent) ?? 0;
    orders.set(parent, order + 1);
    connections.push(xml('dgm:cxn', {
      modelId: tieId, srcId: parent < 0 ? rootId : ids[parent], destId: id, srcOrd: order, destOrd: 0, parTransId: transition(tie?.before, 'parTrans', tieId, id), sibTransId: transition(tie?.after, 'sibTrans', tieId, id),
    }));
  });

  // The boxes that somebody changed go on with their points, but for what the points say themselves now. How many of a kind
  // there are is counted anew. Which box is in which, and shows what, is said again when it is known.
  const spoken = new Set(all.filter((point) => typeOf(point) === 'node' || typeOf(point) === 'asst').flatMap((point) => shownBy(old)(point.attributes['modelId'] ?? '')));
  if (isSameLayout) for (const box of all) {
    if (typeOf(box) !== 'pres' || !used.has(settingsOf(box)['presAssocID'] ?? '')) continue;
    const plain = withSettings(box, { presStyleIdx: undefined, presStyleCnt: undefined }, { dir: undefined, hierBranch: undefined });
    written.push(spoken.has(box) ? withParts(plain, onlyGeometry(child(box, 'dgm:spPr'))) : plain);
  }
  const rest = [...elements(old)].filter(({ name }) => name !== 'dgm:ptLst' && name !== 'dgm:cxnLst');
  return { name: 'dgm:dataModel', attributes: old?.attributes ?? {}, children: [xml('dgm:ptLst', null, written), xml('dgm:cxnLst', null, connections), ...(rest.length ? rest : [xml('dgm:bg'), xml('dgm:whole')])] };
}

// What is kept as XML, as elements: the layout reads what is written here.
function withoutRaw(element: XmlElement): XmlElement {
  return { ...element, children: element.children.flatMap((one) => (typeof one !== 'object' ? [one] : 'raw' in one ? parseXml(`<raw>${one.raw}</raw>`).children : [withoutRaw(one)])) };
}

const onlyGeometry = (look: XmlElement | undefined): XmlElement => xml('dgm:spPr', null, [...elements(look)].filter(({ name }) => /^a:(xfrm|prstGeom|custGeom)$/.test(name)));
