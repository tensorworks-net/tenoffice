// What a diagram (SmartArt) says, out of the part of a file that holds its data and back into it: its points as an outline,
// each with its text. ECMA-376 part 1, 21.4.3. What the outline does not have stays as it was in the file: the transitions
// from point to point with their texts, and what somebody changed on single boxes.
import type { Media } from '../../document/document.ts';
import { entryOf } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { chooseAlternates, Package } from '../../package/opc.ts';
import { child, elements, parseXml, textContent, writeXml, xml, type XmlElement } from '../../package/xml.ts';
import { isParagraph, type RichText } from '../../text/text.ts';
import { idFor, parentsOf } from '../diagram-outline.ts';
import { digestOf } from '../diagram-shapes.ts';
import type { DiagramContent, DiagramFrame, DiagramPoint, ShapeLook, ShapeStyle, TextBody } from '../model.ts';
import { MediaReader, MediaWriter, type ReadContext, type WriteContext } from './context.ts';
import { repairPoints, VARIABLES } from './diagram-repair.ts';
import { changed, withFormulaPoints } from './diagram-text.ts';
import { readLook, readStyle, writeLook, writeStyle } from './look.ts';
import { readText, writeText } from './text.ts';
import { bool, defined } from './values.ts';

// ---- the parts, among the document's media ----

// What they refer to are media already, by their ids.
class KnownReader extends MediaReader { override add(id: string): string { return id; } }
class KnownWriter extends MediaWriter { override add(id: string): string { return id; } }

const PART = '/part.xml';

export interface OpenPart {
  readonly root?: XmlElement;              // absent: it is missing or damaged
  readonly read: ReadContext;              // what it refers to
  readonly write: WriteContext;            // the same, for changing it
  changed(root: XmlElement): Media;        // it with this in it, and with what was written with `write`
}

export function openPart(id: string | undefined, media: Readonly<Record<string, Media>>): OpenPart {
  const part = entryOf(media, id ?? ''), references = new Package(), common = { package: references, source: PART }, root = rootOf(part), anchors = new Set<string>(); // slides that links lead to
  for (const { type, target, anchor, ...options } of part?.relationships ?? []) {
    references.relate(PART, type, target, options);
    if (anchor) anchors.add(target);
  }
  return {
    ...(root && { root }), read: { ...common, media: new KnownReader(references), anchor: (name) => (anchors.has(name) ? name : undefined) },
    write: { ...common, media: new KnownWriter(references, media, ''), part: (anchor) => { anchors.add(anchor); return anchor; } },
    changed: (now) => {
      const relationships = references.relationships(PART).map((one) => (anchors.has(one.target) ? { ...one, anchor: true as const } : one));
      return { type: part?.type ?? 'application/xml', data: new TextEncoder().encode(writeXml(now)), ...(relationships.length && { relationships }) };
    },
  };
}

const parsed = new WeakMap<Uint8Array, XmlElement>();
function rootOf(part: Media | undefined): XmlElement | undefined {
  try {
    const root = part && (parsed.get(part.data) ?? parseXml(part.data));
    if (root) parsed.set(part!.data, root);
    return root;
  } catch {
    return undefined;                      // as if it were not there
  }
}

export type DiagramPart = 'data' | 'layout' | 'style' | 'colors';
export interface OpenDiagram extends Omit<OpenPart, 'root'> { // these are for the data
  readonly parts: { readonly [K in DiagramPart]?: XmlElement }; // without those that are missing or damaged
  readonly repaired?: XmlElement;          // where the unedited file already needs a correction, with its alternatives intact
}

export function openDiagram({ parts: { data, ...others } }: Pick<DiagramFrame, 'parts'>, media: Readonly<Record<string, Media>>): OpenDiagram {
  const { root, ...open } = openPart(data, media), found: { [K in DiagramPart]?: XmlElement } = {};
  const model = root && modelData(root, () => rootOf(entryOf(media, others.drawing ?? '')));
  if (model) found.data = model.data;
  for (const key of ['layout', 'style', 'colors'] as const) {
    const part = rootOf(entryOf(media, others[key] ?? ''));
    if (part) found[key] = part;
  }
  return { parts: found, ...open, ...(model?.repaired && { repaired: model.repaired }), changed: (data) => open.changed(withFormulaPoints(data)) };
}

// The data as it is now, whatever was edited: the same element as in the parts if nothing was. `write` is for pictures and
// links in it.
export function dataOf({ content, drawn, parts: ids }: Pick<DiagramFrame, 'content' | 'drawn' | 'parts'>, { parts, read, write }: Pick<OpenDiagram, 'parts' | 'read' | 'write'>): XmlElement | undefined {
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

const BRANCHES = { std: 'standard', hang: 'both', l: 'left', r: 'right' } as const;
const FORMER = Object.fromEntries(Object.entries(BRANCHES).map(([word, name]) => [name, word]));

const settingsOf = (point: XmlElement): Readonly<Record<string, string>> => child(point, 'dgm:prSet')?.attributes ?? {};
const variableOf = (point: XmlElement, name: string): string | undefined => child(point, 'dgm:prSet', 'dgm:presLayoutVars', name)?.attributes['val'];
const typeOf = ({ attributes: { type = 'node' } }: XmlElement): string => type;
export const pointsOf = (data: XmlElement | undefined): XmlElement[] => [...elements(child(data, 'dgm:ptLst'), 'dgm:pt')];

interface Tie { readonly id: string; readonly from: string; readonly to: string; readonly order: number; readonly ownOrder: number; readonly before?: string; readonly after?: string }

function tiesOf(data: XmlElement | undefined, wanted: string): Tie[] {
  return [...elements(child(data, 'dgm:cxnLst'), 'dgm:cxn')].filter(({ attributes: { type = 'parOf' } }) => type === wanted).map(({ attributes }) => {
    const { modelId = '', srcId = '', destId = '', srcOrd, destOrd, parTransId, sibTransId } = attributes;
    return { id: modelId, from: srcId, to: destId, order: Number(srcOrd) || 0, ownOrder: Number(destOrd) || 0, ...(parTransId && { before: parTransId }), ...(sibTransId && { after: sibTransId }) };
  }).sort((a, b) => a.order - b.order);
}

// Use the same points as the layout, including the Office 2010 version of a formula (tdf131553).
export function modelData(root: XmlElement, drawing: () => XmlElement | undefined): { data: XmlElement; repaired?: XmlElement } {
  const repaired = withLabels(repairPoints(root), drawing);
  return { data: chooseAlternates(repaired, new Set(['a14'])), ...(repaired !== root && { repaired }) };
}

// Some files have no dgm:t on the points at all. Their presOf connections name the shape holding the
// text and give the order of its points. PowerPoint needs the words in the data too.
function withLabels(data: XmlElement, drawing: () => XmlElement | undefined): XmlElement {
  const points = pointsOf(data);
  const missing = new Set(points.filter((point) => (typeOf(point) === 'node' || typeOf(point) === 'asst')
    && !child(point, 'dgm:t') && !bool(settingsOf(point)['phldr'])).map((point) => point.attributes['modelId']));
  if (!missing.size) return data;
  const tree = child(drawing(), 'dsp:spTree');
  if (!tree) return data;
  const shown = Map.groupBy(tiesOf(data, 'presOf'), ({ to }) => to), changes = new Map<string, (point: XmlElement) => XmlElement>();
  for (const shape of elements(tree, 'dsp:sp')) {
    const ties = shown.get(shape.attributes['modelId'] ?? '');
    if (!ties?.length) continue;
    const paragraphs = elements(child(shape, 'dsp:txBody'), 'a:p');
    if (ties.length > 1 && (paragraphs.length !== ties.length || ties.sort((a, b) => a.ownOrder - b.ownOrder).some(({ ownOrder }, i) => ownOrder !== i))) continue;
    for (const { from, ownOrder } of ties) {
      if (!missing.has(from) || changes.has(from)) continue;
      // Formatting, links and their relationship ids belong to the drawing. Only take the words and breaks.
      const own = (ties.length === 1 ? paragraphs : [paragraphs[ownOrder]!]).map((p) => xml('a:p', null, elements(p).map((run) => {
        const text = child(run, 'a:t');
        return text && textContent(text) ? xml('a:r', null, text) : run.name === 'a:br' && xml('a:br');
      })));
      if (own.some((p) => child(p, 'a:r'))) changes.set(from, (point) => withParts(point, xml('dgm:t', null, xml('a:bodyPr'), own)));
    }
  }
  return changes.size ? withChanges(data, changes) : data;
}

// The boxes that show a point before any other: what was set for one of them was set for it.
function shownBy(data: XmlElement | undefined): (point: string) => readonly XmlElement[] {
  const boxes = new Map(pointsOf(data).filter((point) => typeOf(point) === 'pres').map((point) => [point.attributes['modelId'], point]));
  const shown = Map.groupBy(tiesOf(data, 'presOf').filter(({ to, ownOrder }) => ownOrder === 0 && boxes.has(to)), ({ from }) => from);
  return (point) => (shown.get(point) ?? []).map(({ to }) => boxes.get(to)!);
}

// What somebody gave a single point or box. The style that was chosen for it stands with its settings.
export function lookIn(point: XmlElement | undefined, context: ReadContext): ShapeLook {
  const { geometry: _, ...look } = readLook(child(point, 'dgm:spPr'), context), style = readStyle(child(point, 'dgm:prSet', 'dgm:style'));
  return { ...look, ...(style && { style }) };
}
export function withStyle(point: XmlElement, style: ShapeStyle | undefined): XmlElement {
  const old = child(point, 'dgm:prSet');
  return !style && !child(old, 'dgm:style') ? point : withParts(point, xml('dgm:prSet', old?.attributes ?? null, [...elements(old)].filter(({ name }) => name !== 'dgm:style'), style && writeStyle(style, 'dgm:style')));
}

export function textOf(point: XmlElement, context: ReadContext): RichText {
  const text = child(point, 'dgm:t');
  return text ? readText(text, context).text : { blocks: [{ type: 'paragraph', props: {}, content: [] }] };
}

export function readContent(data: XmlElement | undefined, context: ReadContext): DiagramContent {
  const all = pointsOf(data), byId = new Map(all.map((point) => [point.attributes['modelId'] ?? '', point])), shown = shownBy(data);
  const boxes = Map.groupBy(all.filter((point) => typeOf(point) === 'pres'), (point) => settingsOf(point)['presAssocID']);
  const below = Map.groupBy(tiesOf(data, 'parOf'), ({ from }) => from), points: DiagramPoint[] = [], seen = new Set<string>();
  const add = (parent: string, level: number): void => {
    for (const { to } of below.get(parent) ?? []) {
      const point = byId.get(to), type = point && typeOf(point);
      if (!point || seen.has(to) || (type !== 'node' && type !== 'asst')) continue; // damaged, or a loop
      seen.add(to);
      const look = [point, ...shown(to)].reduce((sum: ShapeLook, one) => ({ ...sum, ...lookIn(one, context) }), {});
      const branch = (boxes.get(to) ?? []).map((box) => variableOf(box, 'dgm:hierBranch')).find((value) => value !== undefined && Object.hasOwn(BRANCHES, value));
      points.push({
        id: to, level, text: textOf(point, context), ...(type === 'asst' && { assistant: true }),
        ...(branch && { branch: BRANCHES[branch as keyof typeof BRANCHES] }), ...(Object.keys(look).length && { look }),
      });
      add(to, level + 1);
    }
  };
  const doc = all.find((point) => typeOf(point) === 'doc'), root = doc?.attributes['modelId'] ?? '';
  add(root, 0);
  // Of the whole its box says it, or the root itself where the layout has no way to turn it round.
  return { points, ...([...(boxes.get(root) ?? []), ...(doc ? [doc] : [])].some((box) => variableOf(box, 'dgm:dir') === 'rev') && { reversed: true }) };
}

// ---- writing ----

// The same element with these children in place of those that it has by their names, and where the schema has them.
const PARTS_OF_POINT = ['dgm:prSet', 'dgm:spPr', 'dgm:t', 'dgm:extLst'];
export function withParts(point: XmlElement, ...parts: readonly XmlElement[]): XmlElement {
  const names = new Set(parts.map(({ name }) => name)), all = [...[...elements(point)].filter(({ name }) => !names.has(name)), ...parts];
  return { ...point, children: all.sort((a, b) => PARTS_OF_POINT.indexOf(a.name) - PARTS_OF_POINT.indexOf(b.name)) };
}

export function withSettings(point: XmlElement, settings: Readonly<Record<string, string | undefined>>, variables?: Readonly<Record<string, string | undefined>>): XmlElement {
  const old = child(point, 'dgm:prSet'), attributes = Object.fromEntries(Object.entries({ ...old?.attributes, ...settings }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  const list = child(old, 'dgm:presLayoutVars'), left = [...elements(list)].filter(({ name }) => !(variables && Object.hasOwn(variables, name.slice(4))));
  const own = VARIABLES.flatMap((name) => { const value = entryOf(variables, name); return value === undefined ? left.filter((one) => one.name === `dgm:${name}`) : [xml(`dgm:${name}`, { val: value || undefined })]; });
  const others = [...elements(old)].filter(({ name }) => name !== 'dgm:presLayoutVars');
  return withParts(point, xml('dgm:prSet', attributes, own.length > 0 && xml('dgm:presLayoutVars', null, own), others));
}

const EMPTY_LOOK = xml('dgm:spPr'), SAYS_NOTHING = xml('dgm:t', null, xml('a:bodyPr'), xml('a:lstStyle'), xml('a:p', null, xml('a:endParaRPr', { lang: 'en-US' })));
const idIn = (part: XmlElement | undefined): string | undefined => part?.attributes['uniqueId'] || undefined;
const kindIn = (part: XmlElement | undefined): string | undefined => child(part, 'dgm:catLst', 'dgm:cat')?.attributes['type'];

// A point that says this. How the text stands is not said in the outline. `custT` is what makes PowerPoint keep to the sizes that
// letters were given, instead of finding ones that fit.
export function withText(point: XmlElement, text: RichText, write: WriteContext): XmlElement {
  const said = withoutRaw(writeText({ text }, 'dgm:t', write)), [body, list] = ['a:bodyPr', 'a:lstStyle'].map((name) => child(point, 'dgm:t', name)), isEmpty = !text.blocks.some((block) => !isParagraph(block) || block.content.length);
  const custT = text.blocks.some((block) => isParagraph(block) && block.content.some(({ props }) => props.size !== undefined)) ? '1' : undefined;
  return withParts(
    withSettings(point, { custT, ...(!/Trans$/.test(typeOf(point)) && (isEmpty ? { phldr: '1', phldrT: settingsOf(point)['phldrT'] ?? '[Text]' } : { phldr: undefined })) }),
    { ...said, children: [body ?? xml('a:bodyPr'), list ?? xml('a:lstStyle'), ...elements(said, 'a:p')] },
  );
}

// With what was changed of how the text of the shape stands that shows it: that goes before what the layout has for it.
export function withBody(point: XmlElement, from: TextBody, to: TextBody, read: ReadContext, write: WriteContext): XmlElement {
  const text = child(point, 'dgm:t') ?? SAYS_NOTHING, names = ([...new Set([...Object.keys(from), ...Object.keys(to)])] as (keyof TextBody)[]).filter((name) => !equal(from[name], to[name]));
  const body: TextBody = defined({ ...readText(text, read).body, ...Object.fromEntries(names.map((name) => [name, to[name]])) }), written = withoutRaw(writeText({ body }, 'dgm:t', write));
  return withParts(point, { ...text, children: [...[...elements(written)].filter(({ name }) => name === 'a:bodyPr'), ...[...elements(text)].filter(({ name }) => name !== 'a:bodyPr')] });
}

// The data with some of its points and boxes changed, by their ids, and all else as it was.
export type Changes = ReadonlyMap<string, (point: XmlElement) => XmlElement>;
export const withChanges = (data: XmlElement, changes: Changes): XmlElement =>
  changed(data, 'dgm:ptLst', (list) => changed(list, 'dgm:pt', (point) => changes.get(point.attributes['modelId'] ?? '')?.(point) ?? point));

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
    const id = used.has(wanted) ? idFor(`${wanted} ${i}`) : wanted, known = byId.get(wanted), { type: _, ...attributes } = known?.attributes ?? {};
    used.add(id);
    ids.push(id);
    const own = { ...known, name: 'dgm:pt', attributes: { ...attributes, modelId: id, ...(assistant && { type: 'asst' }) }, children: known?.children ?? [] };
    written.push(withParts(withStyle(withSettings(withText(own, text, write), {}, { hierBranch: branch && FORMER[branch] }), look?.style), look ? withoutRaw(writeLook(look, 'dgm:spPr', write)) : EMPTY_LOOK));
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
    written.push(spoken.has(box) ? withParts(withStyle(plain, undefined), onlyGeometry(child(box, 'dgm:spPr'))) : plain);
  }
  const rest = [...elements(old)].filter(({ name }) => name !== 'dgm:ptLst' && name !== 'dgm:cxnLst');
  return { name: 'dgm:dataModel', attributes: old?.attributes ?? {}, children: [xml('dgm:ptLst', null, written), xml('dgm:cxnLst', null, connections), ...(rest.length ? rest : [xml('dgm:bg'), xml('dgm:whole')])] };
}

// What is kept as XML, as elements: the layout reads what is written here.
export function withoutRaw(element: XmlElement): XmlElement {
  return { ...element, children: element.children.flatMap((one) => (typeof one !== 'object' ? [one] : 'raw' in one ? parseXml(`<raw>${one.raw}</raw>`).children : [withoutRaw(one)])) };
}

export const onlyGeometry = (look: XmlElement | undefined): XmlElement => xml('dgm:spPr', null, [...elements(look)].filter(({ name }) => /^a:(xfrm|prstGeom|custGeom)$/.test(name)));
