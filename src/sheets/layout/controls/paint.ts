// How form controls look: what Windows has shown for them since long before there were themes.
import type { Rgba } from '../../../core/color.ts';
import type { Drawing } from '../../../core/drawing/model.ts';
import { entryOf } from '../../../core/entries.ts';
import { type Item, type Rect, rectPath, type Scene, translation } from '../../../core/paint/scene.ts';
import type { RichText } from '../../../core/text/text.ts';
import { textBlock } from '../block.ts';
import type { Looks } from '../look.ts';
import { PIXEL } from '../sizes.ts';
import { circle, EDGE, filled, framed, outlined, polygon, SIGN, tick } from '../vector.ts';
import { type BarParts, buttonOfDrop, listBar, scrollParts, spinButtons } from './parts.ts';
import { checkedIn, type ControlState, ENTRY, isChosen, selectedIn } from './state.ts';

const WHITE: Rgba = [255, 255, 255, 1], GRAY: Rgba = [240, 240, 240, 1], CHOSEN: Rgba = [0, 120, 215, 1];
const MARK = 12 * PIXEL;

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

function scrollBar(box: Rect, { lies, less, more, thumb }: BarParts): Item[] {
  return [
    framed(box, [250, 250, 250, 1], EDGE, PIXEL), ...(thumb ? [framed(thumb, [205, 205, 205, 1], EDGE, PIXEL)] : []),
    ...arrowButton(less, lies ? 'left' : 'up'), ...arrowButton(more, lies ? 'right' : 'down'),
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
  const [text] = state.entries, { height } = looks.of(ENTRY).line;
  return [
    framed(box, WHITE, EDGE, PIXEL), ...(text ? entry(text, box.x + 3, box.y + (box.height - height) / 2, looks) : []),
    ...arrowButton(buttonOfDrop(box), 'down'),
  ];
}

function listBox({ box, state, looks }: Kit): Item[] {
  const { entries, first } = state, { height } = looks.of(ENTRY).line, selected = selectedIn(state), bar = listBar(box, state, height);
  return [
    framed(box, WHITE, EDGE, PIXEL),
    ...entries.flatMap((text, i): Item[] => {
      const y = box.y + PIXEL + i * height, isSelected = selected.has(first + i + 1);
      const back = isSelected ? [filled(rectPath({ x: box.x, y, width: box.width, height }), CHOSEN)] : [];
      return [...back, ...entry(text, box.x + 3, y, looks, isSelected ? WHITE : undefined)];
    }),
    ...scrollBar({ ...bar.less, height: box.height }, bar),
  ];
}

function spinner({ box, state }: Kit): Item[] {
  const { lies, less, more } = spinButtons(box, state);
  return [...arrowButton(less, lies ? 'left' : 'down'), ...arrowButton(more, lies ? 'right' : 'up')];
}

const KINDS: Readonly<Record<string, (kit: Kit) => Item[]>> = {
  CheckBox: checkBox, Radio: radio, GBox: groupBox, Drop: dropDown, List: listBox, Spin: spinner, Scroll: ({ box, state }) => scrollBar(box, scrollParts(box, state)),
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
