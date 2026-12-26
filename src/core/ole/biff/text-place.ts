// Where the text of a box is. TxO, and the objects of Excel 5, go by the sides of the box, also if the lines of the text go
// up or down. DrawingML goes by the lines: `align` is where they begin and end, and `anchor` on which side the first is.
import { entryOf } from '../../entries.ts';
import type { TextBody } from '../../drawing/model.ts';
import type { ParagraphProps } from '../../text/properties.ts';

type Align = Exclude<ParagraphProps['align'], undefined>;
type Anchor = NonNullable<TextBody['anchor']>;
export interface TextPlace { readonly align?: Align; readonly body: TextBody }

const HORIZONTAL = [undefined, 'left', 'center', 'right', 'justify', undefined, undefined, 'distribute'] as const;
const VERTICAL = [undefined, 'top', 'center', 'bottom', 'justify', undefined, undefined, 'distribute'] as const;
const TURNS = [undefined, 'stacked', 'rotated270', 'rotated90'] as const;

// How Excel says it when it saves an old file as a new one.
interface Turned { readonly align: Readonly<Record<Anchor, Align>>; readonly anchor: Readonly<Partial<Record<Align, Anchor>>> }
const DOWN: Turned = {
  align: { top: 'left', center: 'center', bottom: 'right', justify: 'justify', distribute: 'distribute' }, anchor: { left: 'bottom', center: 'center', right: 'top' },
};
const TURNED: Readonly<Record<NonNullable<(typeof TURNS)[number]>, Turned>> = {
  rotated90: DOWN, stacked: { ...DOWN, anchor: { left: 'top', center: 'center', right: 'bottom' } },
  rotated270: { align: { ...DOWN.align, top: 'right', bottom: 'left' }, anchor: { left: 'top', center: 'center', right: 'bottom' } },
};

export function readPlace(flags: number, turn: number): TextPlace {
  const across = HORIZONTAL[(flags >> 1) & 7], down = VERTICAL[(flags >> 4) & 7], direction = TURNS[turn & 3];
  if (!direction) return { ...(across && across !== 'left' && { align: across }), body: down ? { anchor: down } : {} };
  const { align, anchor } = TURNED[direction], along = align[down ?? 'top'];
  return { ...(along !== 'left' && { align: along }), body: { anchor: anchor[across ?? 'left'] ?? 'center', direction } };
}

export function writePlace(align: Align | undefined, { anchor, direction }: TextBody): { readonly flags: number; readonly turn: number } {
  const turn = Math.max(0, TURNS.findIndex((one) => one !== undefined && one === direction)), turned = TURNED[TURNS[turn] ?? 'stacked'];
  const across = turn ? keyOf(turned.anchor, anchor ?? 'top') : align, down = turn ? keyOf(turned.align, align ?? 'left') : anchor;
  const indexIn = (all: readonly (string | undefined)[], one: string | undefined): number => Math.max(1, all.findIndex((other) => other !== undefined && other === one));
  return { flags: (indexIn(HORIZONTAL, across) << 1) | (indexIn(VERTICAL, down) << 4), turn };
}

const keyOf = (all: Readonly<Record<string, string>>, value: string): string | undefined => Object.keys(all).find((key) => entryOf(all, key) === value);

export const isPlace = (align: ParagraphProps['align']): boolean => HORIZONTAL.some((one) => one === align);

// ---- what goes without saying ----

// Text stays upright in a shape that is turned, and what has no room below is not seen. In a shape that is as large as its
// text no line is broken, whatever the shape says.
export const oldBody = (body: TextBody = {}): TextBody =>
  ({ upright: true, verticalOverflow: 'clip', ...body, ...(body.fit?.type === 'shape' && { wrap: false }) });

// Points beside and above a text, by the size of its letters: what most texts have in the files that Excel converted. A third
// of a point goes by the font, too.
const MARGINS = [[30, 5.04, 3.6], [20, 3.6, 3.24], [18, 3.6, 2.88], [16, 2.88, 2.52], [12, 2.88, 2.16], [8, 2.16, 1.8], [0, 2.16, 1.44]] as const;

// The distances from the sides that Excel gives a text by itself: none from those that the text is not at.
export function ownMargins(flags: number, turn: number, size = 10): TextBody {
  const [, beside, above] = MARGINS.find(([least]) => size >= least) ?? MARGINS[5];
  const across = HORIZONTAL[(flags >> 1) & 7] ?? 'left', down = VERTICAL[(flags >> 4) & 7] ?? 'top', isStacked = TURNS[turn & 3] === 'stacked';
  return {
    insetLeft: across === 'right' ? 0 : beside, insetRight: across === 'left' ? 0 : beside,
    insetTop: isStacked || down === 'bottom' ? 0 : above, insetBottom: isStacked || down === 'top' ? 0 : above,
  };
}
