// Saved drawing windows control whether guides are visible. Ruler units
// and origins belong to a page and are measured in drawing coordinates.
import type { Edit } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { readKept } from '../../core/package/kept.ts';
import { child, elements, isElement, textContent, writeXml, xml, type XmlElement } from '../../core/package/xml.ts';
import { placeOf } from '../formula/parse.ts';
import { unitNamed } from '../formula/units.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { DOCUMENT_PART, relationshipOf, typeOf } from '../vsdx/names.ts';
import { WINDOWS } from '../vsdx/windows.ts';
import { nothing } from './context.ts';
import { pointOnPage } from './frames.ts';
import { indexesOf, setIndex } from './parts.ts';

export interface Rulers {
  readonly shown: boolean;
  readonly guides: boolean;
  readonly origin: Point;                  // from the top left in points
  readonly unit: string;
  readonly points: number;                 // width of one ruler unit on paper
  readonly snapGuides: boolean;
  readonly glueGuides: boolean;
}

function savedWindow(drawing: VisioDocument, id: string) {
  for (const { path, root } of indexesOf(drawing.kept, 'windows')) {
    if (root.name !== 'vis:Windows') continue;
    const windows = elements(root, 'vis:Window').filter(({ attributes: a }) => a['WindowType'] === 'Drawing' && (!a['ContainerType'] || a['ContainerType'] === 'Page'));
    // A single drawing window normally follows the user from page to page.
    const window = windows.find(({ attributes }) => (attributes['Page'] ?? attributes['Container']) === id) ?? windows[0];
    return { path, root, window };
  }
  return undefined;
}

const flag = (node: XmlElement | undefined, fallback: boolean) => {
  const text = textContent(node).trim().toLowerCase();
  return text === '1' || text === 'true' ? true : text === '0' || text === 'false' ? false : fallback;
};

const saved = new WeakMap<VisioDocument, Map<number, Rulers>>();
export function rulersOf(drawing: VisioDocument, index: number): Rulers | undefined {
  const page = drawing.pages[index];
  if (!page) return undefined;
  let known = saved.get(drawing);
  const before = known?.get(index);
  if (before) return before;
  const { window } = savedWindow(drawing, page.id) ?? {}, { sheet } = pageSheets(drawing, page), size = sizeOf(drawing, page);
  const unit = unitNamed(sheet.unit(placeOf('DrawingScale')) ?? sheet.unit(placeOf('PageWidth')));
  const extra = drawing.settings?.extra && readKept(drawing.settings.extra);
  const enabled = (name: string, bit: number): boolean => {
    const value = textContent(child(window, name) ?? (extra ? extra.find((node) => node.name === name) : undefined)).trim();
    if (!value) return true;
    const flags = Number(value);
    return !Number.isInteger(flags) || (!(flags & 0x8000) && !!(flags & bit));
  };
  const rulers = {
    shown: flag(child(window, 'vis:ShowRulers'), false), guides: flag(child(window, 'vis:ShowGuides'), true),
    origin: pointOnPage({ x: sheet.number('XRulerOrigin'), y: sheet.number('YRulerOrigin') }, size),
    unit: unit?.dimension === 'length' ? unit.shown.trim().replace(/\.$/, '') : 'in',
    points: size.scale * (unit?.dimension === 'length' ? unit.size : 1),
    snapGuides: !sheet.is('InhibitSnap') && enabled('vis:SnapSettings', 4), glueGuides: enabled('vis:GlueSettings', 1),
  };
  if (!known) saved.set(drawing, known = new Map());
  known.set(index, rulers);
  return rulers;
}

export type RulerChange = Partial<Pick<Rulers, 'shown' | 'guides'>>;

const ORDER = ['ShowRulers', 'ShowGrid', 'ShowPageBreaks', 'ShowGuides', 'ShowConnectionPoints', 'GlueSettings', 'SnapSettings', 'SnapExtensions', 'SnapAngles', 'DynamicGridEnabled', 'TabSplitterPos'].map((name) => 'vis:' + name);

// Update just the two visibility flags. Keep the window's scroll position,
// view scale, stencil list, snap settings and other open drawings.
export function setRulers<S>(drawing: VisioDocument, selection: S, index: number, change: RulerChange): Edit<S> {
  const page = drawing.pages[index];
  if (!page) return nothing(selection);
  const source = savedWindow(drawing, page.id), root = source?.root ?? xml('vis:Windows', { 'xml:space': 'preserve' });
  const draft = new Draft(drawing), window = source?.window;
  const children = [...(window?.children ?? [])];
  for (const [name, value] of [['vis:ShowRulers', change.shown], ['vis:ShowGuides', change.guides]] as const) {
    if (value === undefined) continue;
    const old = child(window, name);
    if (old && flag(old, !value) === value) continue;
    if (old) children[children.indexOf(old)] = { ...old, children: [value ? '1' : '0'] };
    else {
      const at = children.findIndex((node) => isElement(node) && ORDER.indexOf(node.name) > ORDER.indexOf(name));
      children.splice(at === -1 ? children.length : at, 0, xml(name, null, value ? '1' : '0'));
    }
  }
  if (!children.length || (window && children.length === window.children.length && children.every((node, i) => node === window.children[i]))) return nothing(selection);
  const ids = new Set(elements(root, 'vis:Window').map((node) => node.attributes['ID']));
  let id = 0;
  while (ids.has(String(id))) id++;
  const next = window ? { ...window, children } : xml('vis:Window', { ID: String(id), WindowType: 'Drawing', ContainerType: 'Page', Page: page.id, ViewScale: '-1' }, children);
  const updated = { ...root, children: window ? root.children.map((node) => node === window ? next : node) : [next, ...root.children] };
  if (source) setIndex(draft, source.path, updated);
  else {
    const { kept } = drawing;
    if (kept && (kept.format !== 'vsdx' || Object.hasOwn(kept.parts, WINDOWS) || Object.values(kept.parts).some((file) => file.from?.type === 'windows')))
      throw new RangeError('The existing drawing window cannot be edited');
    const from = { source: DOCUMENT_PART, id: 'rIdwindows', type: 'windows', uri: relationshipOf('windows') };
    const part = { from, type: typeOf('windows'), data: new TextEncoder().encode(writeXml(updated, { prefix: 'vis' })) };
    if (kept) draft.set(['kept', 'parts', WINDOWS], part);
    else draft.set(['kept'], { format: 'vsdx', parts: { [WINDOWS]: part } });
  }
  return { ops: draft.ops, selection };
}
