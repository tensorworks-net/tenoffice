// How an equation looks: what there is to draw, how much room it takes, and where in it the caret can be. In a line of its
// own it is set wide and placed in its column; in a line of text it stands on the baseline of the text.
import type { Fonts } from '../fonts/fonts.ts';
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
  readonly styleOf?: (look: CharacterProps) => TextStyle;
  readonly display?: boolean;              // in a line of its own
  readonly width?: number;                 // of the column, which such a line is placed in and broken for
  readonly justify?: Justify;              // where the equation does not say it
  readonly settings?: MathSettings;        // of the document (settings.ts)
  readonly rtl?: boolean;                  // absent: if its first letters are Arabic or Hebrew
  readonly placeholders?: boolean;         // empty parts are shown as squares; default true
}

export interface EquationLayout {
  readonly width: number;
  readonly ascent: number;                 // of the first line; `descent` has the others in it
  readonly descent: number;
  readonly scene: Scene;                   // from the top left
  readonly rows: readonly PlacedRow[];     // for the caret, from the top left too (caret.ts)
  // A formula in a line of text in the pieces that the line may be broken between, if there are several.
  readonly pieces?: readonly EquationPiece[];
}
export interface EquationPiece extends Omit<EquationLayout, 'pieces'> {
  readonly gap: number;                    // before it, unless a line begins with it
  readonly breaks?: boolean;               // the line ends after it
}

export function layoutEquation(equation: Equation, options: EquationOptions): EquationLayout {
  const { style, styleOf = () => style, display = false, settings = DEFAULT_SETTINGS, fonts, placeholders = true, width, rtl = isRtl(equation) } = options;
  const env: Env = { fonts, face: faceOf(fonts, settings.font), base: style, styleOf, display, settings, placeholders, ...(width !== undefined && { width }) };
  const setting: Setting = { env, size: style.size, level: 0, display, cramped: false }, alt = toLinear(equation);
  if (display) {
    const justify = equation.paragraph?.justify ?? options.justify ?? settings.justify;
    return finished(displayLines(equation, setting, { width: width ?? Infinity, justify }), rtl, alt);
  }
  const pieces = inlinePieces(equation, setting).map(({ box, gap, breaks }, i) =>
    ({ ...finished({ ...box, ...lineExtent(box, env.face, style.size) }, rtl, i ? undefined : alt), gap, ...(breaks && { breaks }) }));
  return pieces.length === 1 ? pieces[0]! : { ...together(pieces, rtl), pieces };
}

function finished(box: Box, rtl: boolean, alt?: string): Omit<EquationLayout, 'pieces'> {
  const { width, ascent, descent } = box, { items, rows } = flatten(box, 0, ascent, rtl);
  const scene: Scene = items.length ? [{ type: 'group', items, tag: { role: 'Formula', ...(alt !== undefined && { alt }) } }] : [];
  return { width, ascent, descent, scene, rows };
}

// The pieces next to each other, for those who do not break lines.
function together(pieces: readonly EquationPiece[], rtl: boolean): Omit<EquationLayout, 'pieces'> {
  const ascent = Math.max(...pieces.map((piece) => piece.ascent)), descent = Math.max(...pieces.map((piece) => piece.descent));
  const width = pieces.reduce((sum, piece) => sum + piece.gap + piece.width, 0), scene: Scene[number][] = [], rows: PlacedRow[] = [];
  let x = 0;
  for (const piece of pieces) {
    x += piece.gap;
    const left = rtl ? width - x - piece.width : x, top = ascent - piece.ascent;
    scene.push(...piece.scene.map((item): Scene[number] => (item.type === 'group' ? { ...item, transform: [1, 0, 0, 1, left, top] } : item)));
    rows.push(...piece.rows.map((row) => ({ ...row, x: row.x + left, y: row.y + top })));
    x += piece.width;
  }
  return { width, ascent, descent, scene, rows };
}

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
