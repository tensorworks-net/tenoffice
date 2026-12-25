// A font as formulas need it: how far the ink of each character reaches, which glyphs it has for scripts and for signs
// that grow, and its rules for formulas. Without a font file all of that is estimated.
import type { FontFile } from '../../fonts/font-file.ts';
import type { Fonts } from '../../fonts/fonts.ts';
import { mathForm, mathTableOf, type MathConstants, type MathTable } from '../../fonts/math.ts';
import { pathBounds } from '../../paint/bounds.ts';
import type { Font, PathData } from '../../paint/scene.ts';
import { likeWord, WORD_CONSTANTS } from './constants.ts';

// How far something reaches from the start of its baseline, in ems: to the sides, up and down.
export interface Ink {
  readonly left: number;
  readonly right: number;
  readonly ascent: number;
  readonly descent: number;
}

export interface FaceStyle {
  readonly bold?: boolean;
  readonly italic?: boolean;
}

export const CAMBRIA_MATH = 'Cambria Math';

export class Face {
  readonly fonts: Fonts;
  readonly family: string;                 // as scenes name it
  readonly style: FaceStyle;
  readonly file: FontFile | undefined;
  readonly math: MathTable | undefined;
  readonly constants: MathConstants;
  readonly line: { readonly ascent: number; readonly descent: number }; // of a line of text, in ems
  private readonly inks = new Map<number, Ink>();
  private readonly guesses = new Map<string, Ink>();
  private readonly outlines = new Map<number, PathData>();

  constructor(fonts: Fonts, family: string, style: FaceStyle) {
    this.fonts = fonts;
    this.style = style;
    this.file = fonts.file?.({ family, size: 1, ...style });
    this.math = this.file && mathTableOf(this.file);
    // By its own name, a font that stands in for Cambria Math keeps its own widths.
    this.family = this.math ? fonts.resolve(family) : family;
    const standsIn = family === CAMBRIA_MATH && !!this.math && !this.file!.families.has(CAMBRIA_MATH);
    this.constants = !this.math ? WORD_CONSTANTS : standsIn ? likeWord(this.math.constants) : this.math.constants;
    const { ascent, descent } = fonts.metrics({ family, size: 1, ...style });
    // Fonts for formulas may say that their lines are as high as their highest sign.
    this.line = ascent + descent > 1.6 ? { ascent: 0.95, descent: 0.222 } : { ascent, descent };
  }

  font(size: number): Font {
    return { family: this.family, size, ...this.style };
  }

  width(text: string, size: number): number {
    return this.fonts.width(text, this.font(size));
  }

  // The glyph of a character, if the font has one and it is known.
  glyph(character: string): number | undefined {
    return this.file?.glyph(character.codePointAt(0)!) || undefined;
  }

  // The one for scripts, or for scripts of scripts.
  scriptGlyph(glyph: number, level: number): number {
    return level > 0 && this.math ? mathForm(this.file!, glyph, 'ssty', level - 1) : glyph;
  }

  advance(glyph: number): number {
    return this.file!.advance(glyph) / this.file!.measures.unitsPerEm;
  }

  // In ems, with y downwards as in a scene.
  outline(glyph: number): PathData {
    let path = this.outlines.get(glyph);
    if (!path) {
      const { unitsPerEm } = this.file!.measures;
      path = scaledPath(this.file!.outline(glyph), 1 / unitsPerEm, -1 / unitsPerEm, 0, 0);
      this.outlines.set(glyph, path);
    }
    return path;
  }

  ink(glyph: number): Ink {
    let ink = this.inks.get(glyph);
    if (!ink) {
      const path = this.outline(glyph);
      if (path.length) {
        const { x, y, width, height } = pathBounds(path);
        ink = { left: x, right: x + width, ascent: -y, descent: y + height };
      } else {
        ink = { left: 0, right: 0, ascent: 0, descent: 0 };
      }
      this.inks.set(glyph, ink);
    }
    return ink;
  }

  inkOf(character: string): Ink {
    const glyph = this.glyph(character);
    if (glyph !== undefined) return this.ink(glyph);
    let ink = this.guesses.get(character);
    if (!ink) this.guesses.set(character, (ink = this.guess(character)));
    return ink;
  }

  private guess(character: string): Ink {
    const right = this.width(character, 1), { xHeight, capHeight } = this.fonts.metrics(this.font(1)), letter = character.normalize('NFKC');
    const [up, down] = REACH.find(([letters]) => letters.test(letter))?.slice(1) as [Reach, Reach] | undefined ?? ['cap', 0];
    const height = (reach: Reach): number => (reach === 'cap' ? capHeight : reach === 'x' ? xHeight : reach);
    return { left: 0, right, ascent: height(up), descent: height(down) };
  }
}
type Reach = 'cap' | 'x' | number;

// How far characters reach up and down, where nothing but the font's height is known.
const REACH: readonly (readonly [RegExp, Reach, Reach])[] = [
  [/^[\s\u200b\u2061-\u2064]$/, 0, 0],
  [/^[acemnorsuvwxzαεικνοπστυωϵıςϖ]$/, 'x', 0],
  [/^[gpqyηγμρχϱ]$/, 'x', 0.21],
  [/^[jβζξφψϕþ()[\]{}|/\\ſƒ⌈⌉⌊⌋⟨⟩]$/, 'cap', 0.21],
  [/^[,;]$/, 0.1, 0.14],
  [/^[.…]$/, 0.1, 0],
  [/^[+±×÷=−∈∋⊂⊃≤≥∪∩∧∨]$/, 0.57, 0.03],
  [/^[-⋅·∙∘→←↔⋯∼∝]$/, 0.45, -0.1],
  [/^[′″‴*∗]$/, 'cap', -0.3],
];

// Moved and stretched, without the general matrix, for there are many glyphs.
export function scaledPath(path: PathData, sx: number, sy: number, dx: number, dy: number): PathData {
  return path.map((command) => {
    switch (command[0]) {
      case 'M': return ['M', command[1] * sx + dx, command[2] * sy + dy];
      case 'L': return ['L', command[1] * sx + dx, command[2] * sy + dy];
      case 'Q': return ['Q', command[1] * sx + dx, command[2] * sy + dy, command[3] * sx + dx, command[4] * sy + dy];
      case 'C': return ['C', command[1] * sx + dx, command[2] * sy + dy, command[3] * sx + dx, command[4] * sy + dy, command[5] * sx + dx, command[6] * sy + dy];
      case 'Z': return command;
    }
  });
}

const faces = new WeakMap<Fonts, Map<string, Face>>();

export function faceOf(fonts: Fonts, family: string, style: FaceStyle = {}): Face {
  let known = faces.get(fonts);
  if (!known) faces.set(fonts, (known = new Map()));
  const key = `${style.bold ? 'b' : ''}${style.italic ? 'i' : ''} ${family}`;
  let face = known.get(key);
  if (!face) known.set(key, (face = new Face(fonts, family, style)));
  return face;
}
