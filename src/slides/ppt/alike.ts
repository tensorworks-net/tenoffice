// Whether text looks the same by its old style and by the layout in DrawingML that newer files have beside it. Text says
// what differs from the old one, but PowerPoint shows it on the new one, so where the two differ to the eye the text has to
// say so itself. The old records say less than DrawingML (whole points, eight colors), and what is lost by that counts as
// the same, or no text would follow its layout any more.
import { resolveColor, type Color, type ColorContext } from '../../core/color.ts';
import type { Theme } from '../../core/drawing/theme.ts';
import type { Bullet, CharacterProps, FontNames, LineSpacing, ParagraphProps, Spacing } from '../../core/text/properties.ts';
import type { Alike } from './styles.ts';

type Props = CharacterProps & ParagraphProps;
interface Looks { readonly theme: Pick<Theme, 'major' | 'minor'>; readonly colors: ColorContext }

const SIZE = 18, SMALLEST = 1, SHADE = 4, SPACE = 0.05; // the size without any, points, of 255, of a line

const near = (a: number, b: number): boolean => Math.abs(a - b) < SMALLEST;
const bySwitch = (a: boolean | undefined, b: boolean | undefined): boolean => (a ?? false) === (b ?? false);
const byLength = (a: number | undefined, b: number | undefined): boolean => near(a ?? 0, b ?? 0);

function bySpace(a: Spacing | LineSpacing | undefined, b: Spacing | LineSpacing | undefined, none: number): boolean {
  const said = (space: Spacing | LineSpacing | undefined): readonly [amount: number, isPoints: boolean] => (space === undefined ? [none, false] : typeof space === 'number' ? [space, true]
    : space === 'auto' ? [0, false] : 'lines' in space ? [space.lines, false] : 'multiple' in space ? [space.multiple, false] : ['exactly' in space ? space.exactly : space.atLeast, true]);
  const [one, inPoints] = said(a), [other, too] = said(b);
  return (!one && !other) || (inPoints === too && Math.abs(one - other) < (inPoints ? SMALLEST : SPACE));
}

function byColor(a: Color | undefined, b: Color | undefined, { colors }: Looks): boolean {
  const [one, other] = [a, b].map((color) => resolveColor(color ?? { theme: 'tx1' }, colors));
  return one!.every((value, i) => i === 3 || Math.abs(value - other![i]!) <= SHADE);
}

function byFont(a: FontNames | undefined, b: FontNames | undefined, { theme }: Looks): boolean {
  const name = ({ latin = '+mn-lt' }: FontNames = {}): string => (latin === '+mj-lt' ? theme.major.latin : latin === '+mn-lt' ? theme.minor.latin : latin).toLowerCase();
  return name(a) === name(b);
}

const SYMBOLS = 0xf0;                      // where fonts of symbols may have their characters as well
function byBullet(a: Bullet | undefined, b: Bullet | undefined): boolean {
  const { type = 'none', scheme } = a ?? {}, sign = (bullet: Bullet | undefined): number => { const code = bullet?.text?.codePointAt(0) ?? 0; return code >> 8 === SYMBOLS ? code & 0xff : code; };
  return type === (b?.type ?? 'none') && (type !== 'character' || sign(a) === sign(b)) && (type !== 'number' || scheme === b?.scheme);
}

const LOOKS: { readonly [K in keyof Props]?: (a: Props[K], b: Props[K], looks: Looks) => boolean } = {
  size: (a = SIZE, b = SIZE) => near(a, b), bold: bySwitch, italic: bySwitch, color: byColor, font: byFont,
  underline: (a = 'none', b = 'none') => (a === 'none') === (b === 'none'),
  align: (a = 'left', b = 'left') => a === b, rtl: bySwitch, indentStart: byLength, indentFirst: byLength, bullet: byBullet,
  lineSpacing: (a, b) => bySpace(a, b, 1), spaceBefore: (a, b) => bySpace(a, b, 0), spaceAfter: (a, b) => bySpace(a, b, 0),
};

export const alikeIn = (looks: Looks): Alike => (a, b, name) => {
  const same = LOOKS[name as keyof Props] as ((a: unknown, b: unknown, looks: Looks) => boolean) | undefined;
  return !same || same(a, b, looks);
};
