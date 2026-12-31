// The two measurements of a font Visio uses for lines are its typographic
// ascent and descent, normalized to its size. Its script offsets are also
// different from PowerPoint's. The numbers are from the fonts' OS/2 tables.
import { entryOf } from '../../core/entries.ts';
import type { Font } from '../../core/paint/scene.ts';
import type { LineCompatibility, TextStyle } from '../../core/text/layout.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { TYPOGRAPHY } from './font-data.ts';

interface Face {
  readonly ascent: number;
  readonly superscript: number;
  readonly up: number;
  readonly subscript: number;
  readonly down: number;
  readonly family: number;
}
const faces = new Map<string, readonly (Face | undefined)[]>();
function faceOf(family: string, { bold, italic }: Pick<Font, 'bold' | 'italic'>): Face | undefined {
  const key = family.toLowerCase();
  let all = faces.get(key);
  if (!all) {
    const data = entryOf(TYPOGRAPHY, key);
    if (!data) return undefined;
    all = data.split('|').map((record) => {
      if (!record) return undefined;
      const [above, below, units, superscript, up, subscript, down, kind] = record.split(',').map(Number);
      return {
        ascent: above! / (above! + below!), superscript: superscript! / units!, up: up! / units!,
        subscript: subscript! / units!, down: down! / units!, family: kind!,
      };
    });
    faces.set(key, all);
  }
  return all[(bold ? 1 : 0) + (italic ? 2 : 0)] ?? all[0];
}

export const compatibility: LineCompatibility = {
  lineHeight: 'visio', typographicAscent: (font) => faceOf(font.family, font)?.ascent ?? 0.75,
};

// The usual Office fonts and those of East Asia use common offsets, even
// where the font has measurements for superscripts and subscripts of its own.
export function character(style: TextStyle, { script }: CharacterProps): TextStyle {
  if (!style.shift || (script !== 'super' && script !== 'sub')) return style;
  const { latin } = style.font, face = faceOf(latin, style);
  const usual = !face || face.family === 2 || /^(?:Calibri|Cambria)$/i.test(latin);
  const scale = usual ? 2 / 3 : script === 'super' ? face.superscript : face.subscript;
  const raise = script === 'super' ? (usual ? 0.3 : face.up) : -(usual ? 0.14 : face.down);
  return scale > 0 ? { ...style, shift: { scale, raise: style.size * raise } } : style;
}
