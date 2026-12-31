// Drawings for Excalidraw. What was read from one of its files is written as it was there, but for what somebody has changed since:
// each element is read once more, and only what the shape says differently now is put into it. There is no clock and no dice in
// this, for several people may save the same drawing at once and should all get the same file.
import type { WriteOptions } from '../../core/document/document.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { sniff } from '../../core/image/sniff.ts';
import { sha1 } from '../../core/package/crypto/hash.ts';
import { blankBoard, BOARD_HEIGHT, boardLook, isBoard, newBoard, UNIT, WHITE } from '../board.ts';
import { standCell, standOf } from '../edit/bends.ts';
import { isLine } from '../edit/frames.ts';
import { holdOf } from '../edit/glue.ts';
import { placeOf } from '../formula/parse.ts';
import { seedOf } from '../layout/sketch.ts';
import type { VisioDocument, VisioPage } from '../model.ts';
import { hiddenByLayer, hiddenLayers, hiddenWithMembers, pagesBehind, sizeOf, type PageSize } from '../resolve/pages.ts';
import { containersOf } from '../resolve/relations.ts';
import { pageSheets, type SheetView } from '../resolve/sheets.ts';
import { elementOf, groupsOf, idIn, isRecord, type Element, type Kind, type Raw, type Spot } from './elements.ts';
import { fontId } from './fonts.ts';
import { newKeys } from './order.ts';
import { holdText, ownFileOf, ownGroupOf, ownOf, type OwnPicture, type OwnShape } from './own.ts';
import { piecesOf } from './pieces.ts';
import { dataUrl, TYPE } from './read.ts';
import { commonOf, kindOfShape, saidOf, textOf, type Json, type Said, type SaidText } from './said.ts';
import { change, changeLabel, isSame, laidIn, looseText, near, newElement, newText, type Written } from './say.ts';
import { shapeOf } from './shapes.ts';

// ---- what there is to write ----

interface Item {
  readonly view: SheetView;
  readonly size: PageSize;
  readonly right: number;                  // units that its page stands away from the first
  readonly key: string;                    // its page and its id
  readonly own?: OwnShape;
  readonly was?: Element;                  // what it was read as
  readonly isCopy: boolean;                // of one that was read: it looks the same, but is another
  readonly kind?: Kind;                    // absent: Excalidraw has no such thing
  readonly groups: readonly string[];      // from the inside out
  id: string;
}

// An element on its way to the file. `at`: where it stood there, if it did.
interface Entry { readonly element: Written; readonly at?: number; readonly of?: SheetView; isTouched: boolean }

const FRESH = 'shape-';

function idsFor(items: readonly Item[], taken: Set<string>): (wanted: string) => string {
  const free = (wanted: string): string => { let id = wanted; while (taken.has(id)) id += '_'; taken.add(id); return id; };
  for (const item of items) if (item.own && !item.isCopy) { const id = idIn(item.own.element), label = item.own.label && idIn(item.own.label.element); if (id !== undefined) { item.id = id; taken.add(id); } if (label !== undefined) taken.add(label); }
  for (const item of items) item.id ||= free(`${FRESH}${item.key}`);
  return free;
}

// The shapes as they were when they were read, to compare them with.
function before(items: readonly Item[]): ReadonlyMap<Item, SheetView> {
  const known = items.filter(({ was }) => was), shapes = known.map(({ was, own }, i) => {
    const label = own?.label && elementOf(own.label.element);
    return shapeOf(was!, String(i + 1), { ...(own?.media !== undefined && { media: own.media }), ...(label && { label }) }).shape;
  });
  const page = { ...newBoard('0', '', WHITE), shapes }, sheets = pageSheets({ ...blankBoard(), pages: [page] }, page);
  return new Map(known.flatMap((item, i): [Item, SheetView][] => { const view = sheets.get(String(i + 1)); return view ? [[item, view]] : []; }));
}

const BEFORE: PageSize = { width: 612, height: BOARD_HEIGHT * 72, scale: 72 };

const aside = (said: Said, right: number): Said => {
  if (!right) return said;
  const text = (one: SaidText): SaidText => ({ ...one, middle: [one.middle[0] + right, one.middle[1]] });
  return { ...said, place: { ...said.place, x: said.place.x + right }, ...(said.spots && { spots: said.spots.map(([x, y]): Spot => [x + right, y]) }), ...(said.label && { label: text(said.label) }), ...(said.aside && { aside: text(said.aside) }) };
};

const BINDABLE: ReadonlySet<Kind> = new Set(['box', 'ellipse', 'diamond', 'image', 'text', 'frame', 'web']);
const PICTURES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/svg+xml', 'image/gif', 'image/webp', 'image/bmp', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/avif']);
const GAP = 80;                            // units between pages that are written side by side
const MIDDLE = 0.5001;                     // of a shape: Excalidraw takes no 0.5, for an arrow there could not tell one side from the other

export interface Drawn { readonly entries: readonly Entry[]; readonly files: Readonly<Record<string, unknown>> }

export function drawn(drawing: VisioDocument, onWarning?: WriteOptions['onWarning']): Drawn {
  const ownFile = ownFileOf(drawing), warned = new Set<string>(), warn = (message: string): void => { if (!warned.has(message)) onWarning?.({ message }); warned.add(message); };
  const lose = (what: string | undefined): void => { if (what !== undefined) warn(`Excalidraw has no word for ${what}: that is written as it comes nearest`); };
  const loose = new Set(ownFile.loose), rest = ownFile.rest ?? [], taken = new Set([...loose, ...rest.flatMap(({ element }) => (isRecord(element) ? idIn(element) ?? [] : []))]);
  if (drawing.comments?.length) warn('Comments cannot be written into drawings of Excalidraw');

  // Everything, page by page
  const items: Item[] = [], byKey = new Map<string, Item>(), groupIds = new Map<SheetView, string>(), pages = drawing.pages.filter(({ background }) => !background), sheetsOf = new Map<string, { readonly page: VisioPage; readonly items: Item[] }>();
  const collect = (page: VisioPage, prefix: string, right: number, isFirst: boolean, to: Item[]): void => {
    const sheets = pageSheets(drawing, page), size = sizeOf(drawing, page), hidden = hiddenLayers(sheets);
    const go = (view: SheetView, groups: readonly string[]): void => {
      if (view.shape?.deleted || view.type === 'guide') return;
      if (hiddenWithMembers(view) || hiddenByLayer(view, hidden)) {
        warn('Shapes on hidden layers are not written');
        if (!hiddenWithMembers(view)) for (const child of view.shapes) go(child, groups);
        return;
      }
      const own = view.type === 'group' ? undefined : ownOf(view), was = own && elementOf(own.element), key = prefix + view.id;
      let inside = groups;
      if (view.type === 'group') {
        const group = ownGroupOf(view), id = isFirst && group?.shape === view.id ? group.group : `group-${key}`;
        groupIds.set(view, id);
        inside = [id, ...groups];
      }
      const kind = kindOfShape(view, was?.kind), isSeen = own !== undefined || view.type !== 'group' || kind === undefined || view.is('LinePattern') || view.is('FillPattern') || view.text !== undefined;
      if (isSeen) { const item: Item = { view, size, right, key, ...(own && { own }), ...(was && { was }), isCopy: !isFirst || own?.shape !== view.id, ...(kind && { kind }), groups: inside, id: '' }; items.push(item); to.push(item); byKey.set(key, item); }
      for (const one of view.shapes) go(one, inside);
    };
    for (const view of sheets.shapes) go(view, []);
  };
  let right = 0;
  for (const [i, page] of pages.entries()) {
    const own: Item[] = [], prefix = i ? `${page.id}-` : '';
    for (const behind of pagesBehind(drawing, page)) collect(behind, `${page.id}-${behind.id}-`, right, false, own);
    collect(page, prefix, right, i === 0, own);
    sheetsOf.set(page.id, { page, items: own });
    if (pages.length > 1) { const { width, scale } = sizeOf(drawing, page); right += (isBoard(page) ? extent(own, right) : width / scale / UNIT) + GAP; }
  }
  const free = idsFor(items, taken), then = before(items);

  // One after the other
  const entries: Entry[] = [], late: Entry[] = [], entryFor = new Map<Item, Entry>(), labelFor = new Map<Item, Entry>(), partsOf = new Map<Item, Entry[]>(), files: Record<string, Raw> = {}, usedFiles = new Set<string>();
  const place = (entry: Entry): Entry => { entries.push(entry); return entry; };
  for (const item of items) {
    const { view, size, right: by, own, was, isCopy, kind } = item, at = isCopy ? undefined : own?.at, old = then.get(item), oldKind = old && kindOfShape(old, was!.kind), position = at !== undefined && { at };
    const words = commonOf(view), text = kind ? undefined : textOf(view, size)?.said, now = kind && aside(saidOf(view, size, kind), by);
    const parts: Entry[] = [];            // but for its label
    let side = now?.aside, angle = now?.place.angle ?? 0;
    if (now && old && own && oldKind === kind) {
      const said = saidOf(old, BEFORE, kind), element: Written = { ...own.element };
      const first = place({ element, ...position, of: view, isTouched: change(element, said, now) || isCopy });
      parts.push(first);
      if (now.kind === 'image' && !isShownSame(said.props['shown'], now.props['shown'])) { element['crop'] = cropFrom(now.props['shown'], element['crop'], drawing, view); first.isTouched = true; }
      if (said.lost !== now.lost) lose(now.lost);
      if (said.aside && now.aside && said.aside.text === now.aside.text) side = undefined;
      const label = own.label, raw: Written | undefined = label && { ...label.element };
      if (raw && label && (now.label || !said.label)) {
        const isChanged = now.label ? changeLabel(raw, said, now) : false, isBehind = isCopy || label.at === own.at + 1, entry: Entry = { element: raw, ...(!isCopy && { at: label.at }), of: view, isTouched: isChanged || isCopy };
        (isBehind ? entries : late).push(entry);
        labelFor.set(item, entry);
      }
    } else if (now) {
      const element = { ...newElement(item.id, now), ...(own && kept(own.element)) };
      if (now.kind === 'image') Object.assign(element, { fileId: null, status: 'saved', crop: cropFrom(now.props['shown'], null, drawing, view) });
      parts.push(place({ element, ...position, of: view, isTouched: true }));
      lose(now.lost);
    } else {
      const { all, lost, isCut } = piecesOf(view, size, words), ids = all.map((_, i) => (i ? free(`${item.id}-${i + 1}`) : item.id));
      if (all.length) lose('some of these shapes');
      if (isCut) warn('Some shapes have too many lines for Excalidraw');
      lose(lost);
      for (const [i, one] of all.entries()) parts.push(place({ element: { ...newElement(ids[i]!, aside(one, by)), ...(own && i === 0 && kept(own.element)) }, ...(i === 0 && position), of: view, isTouched: true }));
      if (text) { side = { ...text, middle: [text.middle[0] + by, text.middle[1]] }; angle = 0; }
    }
    if (now?.label && !labelFor.has(item) && now.kind !== 'text') {
      const before = isCopy ? undefined : own?.label, id = before && idIn(before.element);
      const entry = place({ element: { ...newText(id ?? free(`text-${item.key}`), now.label, laidIn(now, now.label), item.id), ...(before && kept(before.element)) }, ...(before && { at: before.at }), of: view, isTouched: true });
      labelFor.set(item, entry);
    }
    if (side && kind !== 'web') parts.push(place({ element: newText(free(`text-${item.key}`), side, looseText(side, angle), null), of: view, isTouched: true }));
    const [first] = parts;
    if (!first) continue;
    entryFor.set(item, first);
    partsOf.set(item, parts);
    if (isCopy && own) first.element['id'] = item.id;
    const label = labelFor.get(item);
    if (label && isCopy) { label.element['id'] = free(`text-${item.key}`); label.element['containerId'] = item.id; }
  }

  // Pictures
  const known = Object.entries(ownFile.files ?? {}), hashes = new Map<string, string>();
  for (const [item, entry] of entryFor) {
    const media = item.view.image?.media, picture = media === undefined ? undefined : entryOf(drawing.media, media), rawId = item.own?.element['fileId'];
    if (media === undefined || !picture || item.kind !== 'image') continue;
    let id = typeof rawId === 'string' && item.own?.media === media && entryOf(ownFile.files ?? {}, rawId)?.media === media ? rawId : known.find(([, file]) => file.media === media)?.[0];
    if (id === undefined) {
      id = hashes.get(media) ?? [...sha1(picture.data)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      hashes.set(media, id);
      const type = sniff(picture.data)?.type ?? picture.type;
      if (!PICTURES.has(type)) warn('Excalidraw cannot show some of the pictures, such as metafiles of Windows');
      setEntry(files, id, { mimeType: type, id, dataURL: dataUrl(type, picture.data), created: 1, lastRetrieved: 1 });
    }
    usedFiles.add(id);
    if (entry.element['fileId'] !== id) { entry.element['fileId'] = id; entry.element['status'] = 'saved'; entry.isTouched = true; }
  }
  const allFiles: Record<string, unknown> = {};
  for (const [id, file] of known) if (file.media === undefined || usedFiles.has(id)) setEntry(allFiles, id, whole(file, drawing));
  for (const [id, file] of Object.entries(files)) setEntry(allFiles, id, file);

  // What belongs together
  const frames = new Map<SheetView, string | undefined>(), frameOf = (item: Item): string | undefined => {
    const prefix = item.key.slice(0, item.key.length - item.view.id.length), known = (view: SheetView | undefined): string | undefined => {
      if (!view?.shape) return undefined;
      if (frames.has(view)) return frames.get(view);
      frames.set(view, undefined);         // containers may be in each other in a circle
      const frame = containersOf(view).map((one) => byKey.get(prefix + one.id)).find((one) => one?.kind === 'frame')?.id ?? known(view.parent);
      frames.set(view, frame);
      return frame;
    };
    return item.kind === 'frame' ? undefined : known(item.view);
  };
  const more = new Map<string, { readonly id: string; readonly type: string }[]>(), less = new Map<string, Set<string>>();
  const attach = (to: string, id: string, type: string): void => { const list = more.get(to) ?? []; list.push({ id, type }); more.set(to, list); }, detach = (from: unknown, id: string): void => { if (typeof from === 'string') { const set = less.get(from) ?? new Set(); set.add(id); less.set(from, set); } };
  const pageFrames = new Map<VisioPage, string>();
  if (pages.length > 1) for (const page of pages) if (!isBoard(page)) pageFrames.set(page, free(`page-${page.id}`));
  const pageOf = new Map([...sheetsOf.values()].flatMap(({ page, items: own }) => own.map((item): [Item, VisioPage] => [item, page])));

  for (const [item, entry] of entryFor) {
    const { own, isCopy, view, key, id } = item, { element } = entry, label = labelFor.get(item), parts = partsOf.get(item)!, together = [...parts, ...(label ? [label] : [])];
    // Groups
    const raw = own && item.was ? groupsOf(item.was) : [], inner = own && !isCopy ? raw.slice(0, Math.max(0, raw.length - (own.groups?.length ?? 0))) : [], groups = [...(parts.length > 1 ? [free(`${id}-group`)] : []), ...inner, ...item.groups];
    if (own ? !isSameList(raw, groups) : groups.length > 0) for (const one of together) { one.element['groupIds'] = groups; one.isTouched = true; }
    // The frame
    const frame = frameOf(item) ?? (item.kind === 'frame' ? undefined : pageFrames.get(pageOf.get(item)!));
    if (own ? own.in !== undefined ? frame !== own.in : frame !== undefined && frame !== element['frameId'] : frame !== undefined) for (const one of together) { one.element['frameId'] = frame ?? null; one.isTouched = true; }
    // What its ends hold on to
    if (isLine(view)) for (const [end, word] of [['Begin', 'startBinding'], ['End', 'endBinding']] as const) {
      const hold = holdOf(view, end), target = hold && byKey.get(key.slice(0, key.length - view.id.length) + hold.shape), binding = own?.element[word], to = isRecord(binding) ? binding['elementId'] : undefined, was = own?.held?.find((one) => one.startsWith(`${end} `));
      const isBound = target !== undefined && target.kind !== undefined && BINDABLE.has(target.kind) && entryFor.has(target);
      if (target && !isBound) warn('Lines that hold on to a group, or to a shape that Excalidraw does not have, only end there');
      if (!isBound || item.kind !== 'arrow' && item.kind !== 'line') { if (was !== undefined) { element[word] = null; entry.isTouched = true; if (!isCopy) detach(to, id); } continue; }
      const label = target.own?.label && idIn(target.own.label.element), isLabels = to !== undefined && to === label, isSameOne = to !== undefined && (isLabels || (target.own !== undefined && to === idIn(target.own.element)));
      const said = holdText(end, hold!.site, view.hasRow('User', `board${end}`) ? view.string(standCell(end)) : ''), isAsItWas = isRecord(binding) && isSameOne && said === was, next = isLabels && labelFor.has(target) ? String(labelFor.get(target)!.element['id']) : target.id;
      if (isAsItWas && !isCopy && next === to) continue;
      element[word] = isAsItWas ? { ...binding, elementId: next } : bindingFor(view, end, target, hold!.site, element['elbowed'] === true);
      entry.isTouched = true;
      if (!isCopy && was !== undefined) detach(to, id);
      attach(isAsItWas ? next : target.id, id, String(element['type']));
    }
    if (label && (isCopy || !own?.label || label.element['id'] !== own.label.element['id'])) attach(id, String(label.element['id']), 'text');
  }
  for (const [page, id] of pageFrames) {
    const { width, height, scale } = sizeOf(drawing, page), at = [...sheetsOf.get(page.id)?.items ?? []][0]?.right ?? 0;
    place({ element: newElement(id, { kind: 'frame', place: { x: at, y: 0, width: width / scale / UNIT, height: height / scale / UNIT, angle: 0 }, props: { name: page.name } }), isTouched: true });
  }

  // In their order
  const all = inOrder(entries, [...late, ...rest.map(({ at, element }): Entry => ({ element: isRecord(element) ? { ...element } : (element as Written), at, isTouched: false }))]);
  const there = new Set(all.flatMap(({ element }) => (isRecord(element) ? idIn(element) ?? [] : [])));
  for (const entry of all) if (entry.of) bound(entry, more, less, (id) => there.has(id) || loose.has(id));
  const keys = newKeys(all.map(({ at, element }) => ({ ...(at !== undefined && { at }), index: isRecord(element) ? element['index'] : undefined })));
  let latest = 0;
  for (const { element } of all) if (isRecord(element) && typeof element['updated'] === 'number' && element['updated'] > latest) latest = element['updated'];
  for (const [i, entry] of all.entries()) {
    const { element } = entry;
    if (!isRecord(element)) continue;
    if (keys[i] !== undefined && keys[i] !== element['index']) { element['index'] = keys[i]; entry.isTouched = true; }
    if (entry.isTouched) stamp(element, latest + 1, entry.at === undefined);
  }
  return { entries: all, files: allFiles };
}

const isSameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one, i) => one === b[i]);

// What an element keeps when it becomes one of another kind.
const kept = (raw: Raw): Written => Object.fromEntries(['customData', 'seed', 'version', 'boundElements', 'index', 'frameId', 'created', 'groupIds'].flatMap((key) => { const value = entryOf(raw, key); return value === undefined ? [] : [[key, value]]; }));

// An element has another version whenever something in it has changed: so others that have the same drawing know which is the newer.
function stamp(element: Written, updated: number, isNew: boolean): void {
  const { version } = element;
  element['version'] = isNew ? 1 : (typeof version === 'number' && Number.isFinite(version) ? version : 0) + 1;
  element['versionNonce'] = 0;
  element['updated'] = updated;
  element['versionNonce'] = seedOf(JSON.stringify(element));
}

// Those that have stood somewhere in the file, but not with another one here, stand behind what was before them.
function inOrder(entries: readonly Entry[], late: readonly Entry[]): Entry[] {
  const known = entries.filter((one): one is Entry & { readonly at: number } => one.at !== undefined).toSorted((a, b) => a.at - b.at), behind = new Map<Entry | undefined, Entry[]>();
  let next = 0;
  for (const entry of late.toSorted((a, b) => a.at! - b.at!)) {
    while (next < known.length && known[next]!.at < entry.at!) next++;
    const before = known[next - 1], list = behind.get(before) ?? [];
    list.push(entry);
    behind.set(before, list);
  }
  return [...behind.get(undefined) ?? [], ...entries.flatMap((entry) => [entry, ...behind.get(entry) ?? []])];
}

// An element says what is bound to it. All it says about others stays, unless they are gone.
function bound(entry: Entry, more: ReadonlyMap<string, readonly { readonly id: string; readonly type: string }[]>, less: ReadonlyMap<string, ReadonlySet<string>>, isKnown: (id: string) => boolean): void {
  const { element, at } = entry, id = idIn(element), raw = element['boundElements'], list: readonly unknown[] = Array.isArray(raw) && at !== undefined ? raw : [], added = (id !== undefined && more.get(id)) || [], gone = id === undefined ? undefined : less.get(id), names = new Set(added.map((one) => one.id));
  const stays = list.filter((one) => { const other = isRecord(one) ? one['id'] : undefined; return typeof other !== 'string' || (isKnown(other) && (names.has(other) || !gone?.has(other))); }), has = new Set(stays.map((one) => (isRecord(one) ? one['id'] : undefined))), next = [...stays, ...added.filter((one, i) => !has.has(one.id) && added.findIndex((other) => other.id === one.id) === i)];
  if (at !== undefined && stays.length === list.length && next.length === list.length) return;
  element['boundElements'] = next.length ? next : raw === null || !Array.isArray(raw) ? null : [];
  entry.isTouched = true;
}

function bindingFor(view: SheetView, end: 'Begin' | 'End', { view: target, id }: Item, site: string | undefined, isElbow: boolean): Written {
  const share = (value: number, size: number): number => { const part = size ? value / size : 0.5; return Math.abs(part - 0.5) < 1e-4 ? MIDDLE : Math.round(part * 1e6) / 1e6; };
  if (site !== undefined) {
    const x = target.number(placeOf('X', 'Connection', site)), y = target.number(placeOf('Y', 'Connection', site)), width = target.number('Width'), height = target.number('Height');
    return { elementId: id, focus: 0, gap: 1, fixedPoint: [share(x, width), share(height - y, height)], mode: isElbow ? 'orbit' : 'inside' };
  }
  const { aim, gap } = standOf(view, end);
  return { elementId: id, focus: 0, gap: near(gap / UNIT), fixedPoint: aim ? [share(aim.x, 1), share(aim.y, 1)] : [MIDDLE, MIDDLE], mode: 'orbit' };
}

// ---- pictures ----

const isShownSame = (a: Json | undefined, b: Json | undefined): boolean => (Array.isArray(a) && Array.isArray(b) ? a.every((one, i) => Math.abs(Number(one) - Number(b[i])) < 2e-5) : a === b);

function cropFrom(shown: Json | undefined, raw: unknown, drawing: VisioDocument, view: SheetView): Json {
  if (!Array.isArray(shown)) return null;
  const media = entryOf(drawing.media, view.image?.media ?? ''), info = media && sniff(media.data), known = isRecord(raw) ? raw : {}, wide = Number(known['naturalWidth']) || info?.width || 1000, high = Number(known['naturalHeight']) || info?.height || 1000, [x = 0, y = 0, width = 1, height = 1] = shown.map(Number);
  return { x: near(x * wide), y: near(y * high), width: near(width * wide), height: near(height * high), naturalWidth: wide, naturalHeight: high };
}

function whole({ media, header, file }: OwnPicture, drawing: VisioDocument): unknown {
  const picture = header === undefined || media === undefined ? undefined : entryOf(drawing.media, media);
  return picture && isRecord(file) ? { ...file, dataURL: dataUrl(header!, picture.data) } : file;
}

// How far to the right shapes on a board go. Only pages after it want to know.
const extent = (items: readonly Item[], right: number): number => items.reduce((most, { view, size, kind, right: by }) => { const { x, width } = kind ? saidOf(view, size, kind).place : { x: 0, width: 0 }; return Math.max(most, x + width + by - right); }, 0);

// ---- the file ----

const SOURCE = 'tenoffice', GRID = 20;

export function writeDrawing(drawing: VisioDocument, { onWarning }: WriteOptions = {}): Uint8Array<ArrayBuffer> {
  const { file, color } = ownFileOf(drawing), { entries, files } = drawn(drawing, onWarning), defaults = drawing.pages.find(isBoard)?.board, board = defaults?.color ?? WHITE, isNew = Object.keys(file).length === 0;
  const elements = entries.map(({ element }) => element), appState = isRecord(file['appState']) ? file['appState'] : {}, isSameColor = !isNew && (color ?? WHITE).toLowerCase() === board.toLowerCase();
  const { roughness, font, width, size, color: ink } = defaults ? boardLook(drawing) : {}, next = {
    ...(roughness !== undefined && { currentItemRoughness: roughness }), ...(font !== undefined && { currentItemFontFamily: fontId(font) }),
    ...(ink && { currentItemStrokeColor: ink }), ...(width !== undefined && { currentItemStrokeWidth: width }), ...(size !== undefined && { currentItemFontSize: size }),
    ...(defaults?.roundness && { currentItemRoundness: defaults.roundness }), ...(defaults?.arrowType && { currentItemArrowType: defaults.arrowType }),
  };
  const all: Written = isNew ? { type: TYPE, version: 2, source: SOURCE, elements, appState: { gridSize: GRID, viewBackgroundColor: `#${board.toLowerCase()}`, ...next }, files } : {
    ...file, ...(file['type'] !== TYPE && { type: TYPE }), elements, ...(!isSameColor && { appState: { ...appState, viewBackgroundColor: `#${board.toLowerCase()}` } }), ...((isRecord(file['files']) || Object.keys(files).length > 0) && { files }),
  };
  return new TextEncoder().encode(JSON.stringify(all, null, 2));
}
