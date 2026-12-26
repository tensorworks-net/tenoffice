// How an equation looks: what there is to draw, how much room it takes, and where in it the caret can be. In a line of its
// own it is set wide and placed in its column; in a line of text it stands on the baseline of the text.
import type { Fonts } from '../fonts/fonts.ts';
import { maxOf } from '../lists.ts';
import type { Scene } from '../paint/scene.ts';
import type { TextStyle } from '../text/layout.ts';
import type { CharacterProps } from '../text/properties.ts';
import { toLinear } from './linear/write.ts';
import { flatten, type Box, type PlacedRow } from './layout/box.ts';
import { faceOf } from './layout/face.ts';
import { displayLines, inlinePieces, lineExtent } from './layout/lines.ts';
import type { Env, Setting } from './layout/setting.ts';
import type { Equation, Justify, Row } from './model.ts';
import { isStructure, partsOf } from './model.ts';
import { DEFAULT_SETTINGS, type MathSettings } from './settings.ts';

export type { PlacedRow } from './layout/box.ts';

export interface EquationOptions {
  readonly fonts: Fonts;
  readonly style: TextStyle;               // of the text around: its size and color are those of the formula
  // How a part looks that has a color, a size or a font of its own. Absent: as the rest.
  // Undefined: it is not shown, such as what was deleted.
  readonly styleOf?: (look: CharacterProps) => TextStyle | undefined;
  readonly display?: boolean;              // in a line of its own
  readonly width?: number;                 // of the column, which such a line is placed in and broken for
  readonly justify?: Justify;              // where the equation does not say it
  readonly settings?: MathSettings;        // of the document (settings.ts)
  readonly rtl?: boolean;                  // absent: if its first letters are Arabic or Hebrew
  readonly placeholders?: boolean;         // empty parts are shown as squares; default true
  readonly alt?: string;                   // what it says to those who do not see it; default: its text in UnicodeMath
}

export interface EquationLayout {
  readonly width: number;
  readonly ascent: number;                 // of the first line; `descent` has the others in it
  readonly descent: number;
  readonly scene: Scene;                   // from the top left
  readonly rows: readonly PlacedRow[];     // for the caret, from the top left too (caret.ts)
  // If there are several: the lines of one in lines of its own, or what a line of text may be broken between.
  readonly pieces?: readonly EquationPiece[];
  readonly rtl?: boolean;                  // which way they go
}
export interface EquationPiece extends Omit<EquationLayout, 'pieces' | 'rtl'> {
  readonly gap: number;                    // before it, unless a line begins with it
  readonly breaks?: boolean;               // the line ends after it
}

export function layoutEquation(equation: Equation, options: EquationOptions): EquationLayout {
  const { style, styleOf = () => style, display = false, settings = DEFAULT_SETTINGS, fonts, placeholders = true, width, rtl = isRtl(equation) } = options;
  const env: Env = { fonts, face: faceOf(fonts, settings.font), base: style, styleOf, display, settings, placeholders, ...(width !== undefined && { width }) };
  const setting: Setting = { env, size: style.size, level: 0, display, cramped: false }, alt = options.alt ?? toLinear(equation);
  const cut = display ? displayLines(equation, setting, { width: width ?? Infinity, justify: equation.paragraph?.justify ?? options.justify ?? settings.justify })
    .map((box, i, all) => ({ box, gap: 0, breaks: i < all.length - 1 }))
    : inlinePieces(equation, setting).map(({ box, ...rest }) => ({ ...rest, box: { ...box, ...lineExtent(box, env.face, style.size) } }));
  const pieces = cut.map(({ box, gap, breaks }, i) => ({ ...finished(box, rtl, i ? undefined : alt), gap, ...(breaks && { breaks }) }));
  if (pieces.length === 1 && !pieces[0]!.breaks) return pieces[0]!;
  return { ...(display ? below : beside)(pieces, rtl), pieces, ...(rtl && { rtl }) };
}

function finished(box: Box, rtl: boolean, alt?: string): Omit<EquationLayout, 'pieces'> {
  const { width, ascent, descent } = box, { items, rows } = flatten(box, 0, ascent, rtl);
  const scene: Scene = items.length ? [{ type: 'group', items, tag: { role: 'Formula', ...(alt !== undefined && { alt }) } }] : [];
  return { width, ascent, descent, scene, rows };
}

// The pieces as one, for those who do not break lines: next to each other, or as lines.
function beside(pieces: readonly EquationPiece[], rtl: boolean): Omit<EquationLayout, 'pieces'> {
  const ascent = maxOf(pieces.map((piece) => piece.ascent)), descent = maxOf(pieces.map((piece) => piece.descent));
  const width = pieces.reduce((sum, piece) => sum + piece.gap + piece.width, 0);
  let x = 0;
  const places = pieces.map((piece): Place => {
    const start = x + piece.gap;
    x = start + piece.width;
    return [rtl ? width - x : start, ascent - piece.ascent];
  });
  return { width, ascent, descent, ...together(pieces, places) };
}
function below(pieces: readonly EquationPiece[]): Omit<EquationLayout, 'pieces'> {
  const [first] = pieces, width = maxOf(pieces.map((piece) => piece.width));
  let y = 0;
  const places = pieces.map(({ ascent, descent }): Place => [0, (y += ascent + descent) - ascent - descent]);
  return { width, ascent: first!.ascent, descent: y - first!.ascent, ...together(pieces, places) };
}

type Place = readonly [x: number, y: number];
const together = (pieces: readonly EquationPiece[], places: readonly Place[]): Pick<EquationLayout, 'scene' | 'rows'> => ({
  scene: pieces.flatMap(({ scene }, i) => scene.map((item): Scene[number] => (item.type === 'group' ? { ...item, transform: [1, 0, 0, 1, ...places[i]!] } : item))),
  rows: pieces.flatMap(({ rows }, i) => rows.map((row) => ({ ...row, x: row.x + places[i]![0], y: row.y + places[i]![1] }))),
});

const RTL = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;

// Formulas go from right to left where their letters do. Words in them do not count.
function isRtl({ lines }: Equation): boolean {
  const first = (row: Row): string | undefined => {
    for (const node of row) {
      const letter = node.type === 'run' ? (node.normal ? undefined : /\p{L}/u.exec(node.text)?.[0]) : isStructure(node) ? partsOf(node).map(first).find(Boolean) : undefined;
      if (letter) return letter;
    }
    return undefined;
  };
  return RTL.test(lines.map(first).find(Boolean) ?? '');
}
