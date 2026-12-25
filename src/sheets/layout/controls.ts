// Form controls on a sheet: check boxes, buttons, lists, scroll bars. A file has their kind and state as XML, and what is
// written on them in the shape that stands for them. A cell that a control is linked with knows its state better.
import type { Drawing } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { parseXml, XmlError } from '../../core/package/xml.ts';
import type { Rgba } from '../../core/color.ts';
import { type Item, type Rect, rectPath, type Scene, translation } from '../../core/paint/scene.ts';
import type { RichText } from '../../core/text/text.ts';
import { internFormat } from '../format.ts';
import type { Scalar, SheetDrawing } from '../model.ts';
import { textBlock } from './block.ts';
import { textAt } from './cell-text.ts';
import { type ChartCells, placesOf } from './chart-data.ts';
import type { Looks } from './look.ts';
import { memoize } from './memo.ts';
import { PIXEL } from './sizes.ts';
import { circle, EDGE, filled, framed, outlined, polygon, SIGN, tick } from './vector.ts';

type Settings = Readonly<Record<string, string>>;

export interface ControlState {
  readonly settings: Settings;
  readonly linked?: Scalar | undefined;    // what its cell holds
  readonly number?: number | undefined;    // of an option button in its group, from 1
  readonly count: number;                  // of the entries of a list
  readonly first: number;                  // of those that are in sight, from 0
  readonly entries: readonly string[];     // in sight
}

const ENTRY = internFormat({ font: { font: { latin: 'Segoe UI' }, size: 8 } });
const WHITE: Rgba = [255, 255, 255, 1], GRAY: Rgba = [240, 240, 240, 1], CHOSEN: Rgba = [0, 120, 215, 1];
const MARK = 12 * PIXEL, BUTTON = 16 * PIXEL;

const NONE: readonly SheetDrawing[] = [];
const known = new WeakMap<SheetDrawing, Settings>();

function settingsOf(item: SheetDrawing): Settings {
  let settings = known.get(item);
  if (settings) return settings;
  try {
    settings = parseXml(item.control ?? '').attributes;
  } catch (error) {
    if (!(error instanceof XmlError)) throw error;
    settings = {};
  }
  known.set(item, settings);
  return settings;
}

const isOn = (value: string | undefined): boolean => value === '1' || value === 'true';
const whole = (value: string | undefined, usual = 0): number => (Number.isFinite(Number(value)) && value ? Math.trunc(Number(value)) : usual);
// Which entry of a list, from 1.
const chosen = ({ settings, linked }: Pick<ControlState, 'settings' | 'linked'>): number =>
  (typeof linked === 'number' ? Math.trunc(linked) : whole(settings['sel']));

// Option buttons come in groups, each from a button that says it is the first to the next one that does. The cell that one of
// them is linked with holds the number of the button that is on.
const optionsOf = memoize((drawings: readonly SheetDrawing[]): ReadonlyMap<SheetDrawing, { readonly number: number; readonly link: string | undefined }> => {
  const groups: SheetDrawing[][] = [];
  for (const item of drawings) {
    if (item.control === undefined || settingsOf(item)['objectType'] !== 'Radio') continue;
    if (!groups.length || isOn(settingsOf(item)['firstButton'])) groups.push([]);
    groups.at(-1)!.push(item);
  }
  return new Map(groups.flatMap((group) => {
    const link = group.map((item) => settingsOf(item)['fmlaLink']).find(Boolean);
    return group.map((item, i) => [item, { number: i + 1, link }] as const);
  }));
});

export function controlState(item: SheetDrawing, height: number, looks: Looks, context: ChartCells): ControlState {
  const settings = settingsOf(item), { objectType: kind, fmlaRange: range } = settings;
  const option = kind === 'Radio' ? optionsOf(context.workbook.sheets[context.sheet]?.drawings ?? NONE).get(item) : undefined;
  const link = option?.link ?? settings['fmlaLink'];
  const cell = link ? placesOf(link, context)?.[0] : undefined;
  const list = range && (kind === 'List' || kind === 'Drop') ? placesOf(range, context)?.[0] : undefined;
  const state = { settings, linked: cell && context.cells.value(cell.sheet, cell.top, cell.left), ...(option && { number: option.number }) };
  if (!list) return { ...state, count: 0, first: 0, entries: [] };
  const { used } = context.workbook.sheets[list.sheet]!.grid;
  const count = Math.max(0, Math.min(list.bottom, used?.bottom ?? -1) - list.top + 1);
  const most = kind === 'Drop' ? 1 : Math.ceil(height / looks.of(ENTRY).line.height);
  const first = kind === 'Drop' ? chosen(state) - 1 : Math.max(0, Math.min(whole(settings['val']), count - 1));
  const rows = Array.from({ length: Math.min(most, count - first) }, (_, i) => first + i).filter((row) => row >= 0);
  return { ...state, count, first, entries: rows.map((row) => textAt(context, list.sheet, list.top + row, list.left)) };
}

// What a control says or is set to.
export interface ControlValue {
  readonly kind: 'checkbox' | 'radio' | 'button' | 'choice' | 'field' | 'value' | 'text';
  readonly checked?: boolean;
  readonly value?: string;                 // that is chosen, or how far it is
}

const VALUES: Readonly<Record<string, (state: ControlState) => ControlValue>> = {
  CheckBox: (state) => ({ kind: 'checkbox', checked: checkedIn(state) === 'Checked' }),
  Radio: (state) => ({ kind: 'radio', checked: isChosen(state) }),
  Drop: ({ entries: [value] }) => ({ kind: 'choice', ...(value && { value }) }),
  List: (state) => ({ kind: 'choice', value: state.entries.filter((_, i) => selectedIn(state).has(state.first + i + 1)).join(', ') }),
  Spin: (state) => ({ kind: 'value', value: String(numberIn(state)) }), Scroll: (state) => ({ kind: 'value', value: String(numberIn(state)) }),
  Button: () => ({ kind: 'button' }), EditBox: () => ({ kind: 'field' }),
};
export const controlValue = (state: ControlState): ControlValue => entryOf(VALUES, state.settings['objectType'] ?? '')?.(state) ?? { kind: 'text' };

function checkedIn({ settings, linked }: ControlState): string | undefined {
  if (linked === undefined || linked === '') return settings['checked'];
  return typeof linked === 'object' ? 'Mixed' : linked ? 'Checked' : undefined;
}
const isChosen = ({ settings, linked, number }: ControlState): boolean => (typeof linked === 'number' ? Math.trunc(linked) === number : settings['checked'] === 'Checked');
const numberIn = ({ settings, linked }: ControlState): number => (typeof linked === 'number' ? linked : whole(settings['val']));
// The entries of a list that are selected, from 1.
const selectedIn = (state: ControlState): ReadonlySet<number> => {
  const { settings: { seltype, multiSel = '' } } = state;
  return new Set(seltype === 'multi' || seltype === 'extended' ? multiSel.split(',').map(Number) : [chosen(state)]);
};

// ---- parts ----

interface Kit {
  readonly box: Rect;
  readonly state: ControlState;
  readonly looks: Looks;
  readonly text: RichText | undefined;     // what is written on it
}

const ARROWS = {
  up: [[-3, 1.5], [3, 1.5], [0, -2]], down: [[-3, -1.5], [3, -1.5], [0, 2]],
  left: [[1.5, -3], [1.5, 3], [-2, 0]], right: [[-1.5, -3], [-1.5, 3], [2, 0]],
} as const;

function arrowButton(box: Rect, direction: keyof typeof ARROWS): Item[] {
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  return [framed(box, GRAY, EDGE, PIXEL), filled(polygon(...ARROWS[direction].map(([dx, dy]) => [x + dx, y + dy] as const)), SIGN)];
}

// Two buttons with a track between them, on which a thumb shows how far one is.
function scrollBar(box: Rect, lies: boolean, at: number): Item[] {
  const [length, across] = lies ? [box.width, box.height] : [box.height, box.width], button = Math.min(across, BUTTON, length / 2);
  const part = (from: number, size: number): Rect =>
    (lies ? { ...box, x: box.x + from, width: size } : { ...box, y: box.y + from, height: size });
  const track = length - 2 * button;
  const thumb = Math.min(button, track / 2);
  return [
    framed(box, [250, 250, 250, 1], EDGE, PIXEL),
    ...(track > 4 ? [framed(part(button + Math.max(0, Math.min(1, at)) * (track - thumb), thumb), [205, 205, 205, 1], EDGE, PIXEL)] : []),
    ...arrowButton(part(0, button), lies ? 'left' : 'up'), ...arrowButton(part(length - button, button), lies ? 'right' : 'down'),
  ];
}

const captionOf = ({ text, looks }: Kit, width: number) => (text ? textBlock(text, looks.of(ENTRY), looks, { width: Math.max(1, width) }) : undefined);

function caption(kit: Kit, box: Rect, where: { readonly center?: boolean; readonly top?: boolean } = {}): Item[] {
  const block = captionOf(kit, box.width);
  if (!block) return [];
  const x = box.x + (where.center ? (box.width - block.width) / 2 : 0), y = box.y + (where.top ? 0 : (box.height - block.height) / 2);
  return [{ type: 'group', items: block.lines.flatMap(({ scene }) => scene), transform: translation(x, y) }];
}

function entry(text: string, x: number, y: number, looks: Looks, color?: Rgba): Item[] {
  const block = textBlock(text, looks.of(ENTRY), looks, color ? { paint: { type: 'solid', color } } : {});
  return [{ type: 'group', items: block.lines.flatMap(({ scene }) => scene), transform: translation(x, y) }];
}

// ---- kinds ----

const inside = ({ x, y, width, height }: Rect, left: number, top = 0): Rect => ({ x: x + left, y: y + top, width: width - left, height: height - top });
const markIn = ({ x, y, height }: Rect): Rect => ({ x: x + 2 * PIXEL, y: y + (height - MARK) / 2, width: MARK, height: MARK });
const withMark = (kit: Kit, mark: Item[]): Item[] => [...mark, ...caption(kit, inside(kit.box, MARK + 6 * PIXEL))];

function checkBox(kit: Kit): Item[] {
  const box = markIn(kit.box), state = checkedIn(kit.state);
  return withMark(kit, [framed(box, state === 'Mixed' ? EDGE : WHITE, SIGN, PIXEL), ...(state === 'Checked' ? [tick(box, SIGN)] : [])]);
}

function radio(kit: Kit): Item[] {
  const box = markIn(kit.box), x = box.x + MARK / 2, y = box.y + MARK / 2, around = circle(MARK / 2, x, y);
  const dot = isChosen(kit.state) ? [filled(circle(MARK / 4, x, y), SIGN)] : [];
  return withMark(kit, [filled(around, WHITE), outlined(around, SIGN, PIXEL), ...dot]);
}

// A line around, which what is written on it interrupts.
function groupBox(kit: Kit): Item[] {
  const { box } = kit, block = captionOf(kit, box.width - 12), from = box.x + 6, to = block?.width ? from + block.width + 3 : from;
  const top = box.y + (block?.height ?? 0) / 2, right = box.x + box.width, bottom = box.y + box.height;
  return [
    outlined([['M', to, top], ['L', right, top], ['L', right, bottom], ['L', box.x, bottom], ['L', box.x, top], ['L', from, top]], EDGE, PIXEL),
    ...caption(kit, inside(box, 7.5), { top: true }),
  ];
}

function dropDown({ box, state, looks }: Kit): Item[] {
  const button = Math.min(BUTTON, box.width), [text] = state.entries, { height } = looks.of(ENTRY).line;
  return [
    framed(box, WHITE, EDGE, PIXEL), ...(text ? entry(text, box.x + 3, box.y + (box.height - height) / 2, looks) : []),
    ...arrowButton({ ...box, x: box.x + box.width - button, width: button }, 'down'),
  ];
}

function listBox({ box, state, looks }: Kit): Item[] {
  const { entries, first, count } = state, { height } = looks.of(ENTRY).line;
  const bar = Math.min(BUTTON, box.width), hidden = count - Math.floor(box.height / height);
  const selected = selectedIn(state);
  return [
    framed(box, WHITE, EDGE, PIXEL),
    ...entries.flatMap((text, i): Item[] => {
      const y = box.y + PIXEL + i * height, isSelected = selected.has(first + i + 1);
      const back = isSelected ? [filled(rectPath({ x: box.x, y, width: box.width, height }), CHOSEN)] : [];
      return [...back, ...entry(text, box.x + 3, y, looks, isSelected ? WHITE : undefined)];
    }),
    ...scrollBar({ ...box, x: box.x + box.width - bar, width: bar }, false, hidden > 0 ? first / hidden : 0),
  ];
}

function spinner({ box, state }: Kit): Item[] {
  const lies = isOn(state.settings['horiz']), { x, y, width, height } = box;
  return lies
    ? [...arrowButton({ ...box, width: width / 2 }, 'left'), ...arrowButton({ ...box, x: x + width / 2, width: width / 2 }, 'right')]
    : [...arrowButton({ ...box, height: height / 2 }, 'up'), ...arrowButton({ ...box, y: y + height / 2, height: height / 2 }, 'down')];
}

function scroller({ box, state }: Kit): Item[] {
  const { settings } = state, low = whole(settings['min']), high = whole(settings['max'], 100), value = numberIn(state);
  return scrollBar(box, isOn(settings['horiz']), high > low ? (value - low) / (high - low) : 0);
}

const KINDS: Readonly<Record<string, (kit: Kit) => Item[]>> = {
  CheckBox: checkBox, Radio: radio, GBox: groupBox, Drop: dropDown, List: listBox, Spin: spinner, Scroll: scroller,
  Button: (kit) => [framed(kit.box, GRAY, EDGE, PIXEL), ...caption(kit, kit.box, { center: true })],
  Label: (kit) => caption(kit, kit.box, { top: true }),
  EditBox: (kit) => [framed(kit.box, WHITE, EDGE, PIXEL), ...caption(kit, inside(kit.box, 3, 1.5), { top: true })],
  Dialog: (kit) => [framed(kit.box, GRAY, EDGE, PIXEL), ...caption(kit, inside(kit.box, 6, 3), { top: true })],
};

// What is over the shape's own fill and lines, or nothing if the kind is not known.
export function paintControl(drawing: Drawing, state: ControlState, box: Rect, looks: Looks): Scene | undefined {
  const paint = entryOf(KINDS, state.settings['objectType'] ?? '');
  if (!paint) return undefined;
  const text = drawing.type === 'shape' ? drawing.text : undefined;
  const around = { x: box.x - PIXEL, y: box.y - PIXEL, width: box.width + 2 * PIXEL, height: box.height + 2 * PIXEL }; // half of its lines
  return [{ type: 'group', clip: rectPath(around), items: paint({ box, state, looks, text }) }];
}
