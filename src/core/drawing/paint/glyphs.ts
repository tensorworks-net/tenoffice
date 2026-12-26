// Text as outlines, for what cannot be done with letters: bending them. That needs fonts that come from files; without, its
// letters one by one.
import type { Fonts } from '../../fonts/fonts.ts';
import { multiply, type Matrix, type PathCommand, type PathData, type PathItem, type Rect, type Scene, type TextItem } from '../../paint/scene.ts';
import { transformPath } from '../geometry/transform.ts';

const SLANT = 0.25;                        // of a made-up italic

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// The letters where they are in the scene, or undefined if the fonts have no outlines to give.
export function textOutline({ text, font, x, y, width, rtl, features, language, spacing = 0, wordSpacing = 0, scale = 1 }: TextItem, fonts: Fonts): PathData | undefined {
  // Letters with space between them are not joined to one.
  const wanted = spacing ? [...features ?? [], '-liga', '-clig'] : features;
  const runs = fonts.shape?.(text, font, { ...(rtl && { rtl }), ...(wanted && { features: wanted }), ...(language && { language }) });
  if (!runs?.length) return undefined;
  const starts = spacing ? new Set(Array.from(graphemes.segment(text), ({ index }) => index)) : undefined;
  const placed: { readonly outline: PathData; readonly at: number; readonly by: Matrix }[] = [];
  let pen = 0;                             // in points, before the text is stretched to its width
  for (const { face, glyphs, slanted } of runs) {
    const size = font.size / face.measures.unitsPerEm;
    for (const { glyph, advance, x: right, y: up, cluster, code } of glyphs) {
      const outline = face.outline(glyph);
      if (outline.length) placed.push({ outline, at: pen, by: [size, 0, slanted ? size * SLANT : 0, -size, right * size, -up * size] });
      pen += advance * size + (starts?.has(cluster) ? spacing / scale : 0) + (code === 32 ? wordSpacing / scale : 0);
    }
  }
  const stretch = pen > 0 && width > 0 ? width / pen : scale;
  const path: PathCommand[] = [];
  for (const { outline, at, by } of placed) for (const command of transformPath(outline, multiply([stretch, 0, 0, 1, x + at * stretch, y], by))) path.push(command);
  return path;
}

// ---- without outlines ----

const JOINED = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Mongolian}\p{Script=Nko}\p{Script=Mandaic}\p{Script=Phags_Pa}\p{Script=Adlam}]/u;

// A run letter by letter, each where it stands in it. Scripts whose letters are written in one stay whole.
export function lettersOf(item: TextItem, fonts: Fonts): TextItem[] {
  const { text, font, x, width, rtl, language, features, spacing = 0, wordSpacing = 0, scale = 1, ...rest } = item;
  if (JOINED.test(text)) return [item];
  const letters = Array.from(graphemes.segment(text), ({ segment }) => segment), options = { ...(features && { features }), ...(language && { language }) };
  const own = letters.map((letter) => fonts.width(letter, font, options) * scale);
  // With its next one a letter takes less room than alone if the font draws the two together.
  const steps = letters.map((letter, i) => (i + 1 < letters.length ? fonts.width(letter + letters[i + 1]!, font, options) * scale - own[i + 1]! : own[i]!) + spacing + (letter === ' ' ? wordSpacing : 0));
  const all = steps.reduce((sum, step) => sum + step, 0), stretch = all > 0 && width > 0 ? width / all : 1;
  let pen = 0;
  return letters.flatMap((letter, i): TextItem[] => {
    const at = pen, wide = own[i]! * stretch;
    pen += steps[i]! * stretch;
    return /\S/.test(letter) ? [{ ...rest, ...options, font, text: letter, x: rtl ? x + width - at - wide : x + at, width: wide, ...(scale !== 1 && { scale }), ...(rtl && { rtl }) }] : [];
  });
}

const TALL = /[^\sacegm-su-xyz\u00b5\u0131.,:;\-_~\u2010-\u2015\u2026]/u, LOW = /[gjpqyQ,;()[\]{}|_/\\ç\u0370-\u03ff\u0400-\u04ff\u0590-\u0dff]/u, WIDE = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff]/u, MARKED = /[\u00c0-\u00dc]/u;

// About what of its line a text fills with ink, as outlines would tell exactly.
export function inkOf({ text, font, x, y, width }: TextItem, fonts: Fonts): Rect {
  const { ascent, descent, xHeight, capHeight } = fonts.metrics(font, text), { size } = font;
  const above = WIDE.test(text) ? 0.86 * size : MARKED.test(text) ? ascent : TALL.test(text) ? capHeight : xHeight, below = WIDE.test(text) ? 0.1 * size : LOW.test(text) ? descent * 0.9 : 0;
  return { x, y: y - above, width, height: above + below };
}

// ---- of whole scenes ----

// How wide the line around letters is that makes up for a missing bold, as a part of their size. Canvases do the same.
export const boldness = (size: number): number => 1 / Math.min(32, Math.max(24, 24 + ((size - 9) / 27) * 8));

// The outlines of all letters in what is painted, each run's by itself: nothing for fonts that do not come from files.
export const textOutlines = (scene: Scene, fonts: Fonts): PathData[] => outlinesOf(scene, (item) => (item.type === 'text' && item.fill ? textOutline(item, fonts) : undefined));

// The same with whatever else is filled, as the marks of a list and the lines under words.
export const filledOutlines = (scene: Scene, fonts: Fonts): PathData[] =>
  outlinesOf(scene, (item) => (!item.fill ? undefined : item.type === 'text' ? textOutline(item, fonts) : item.path));

function outlinesOf(scene: Scene, outlineOf: (item: TextItem | PathItem) => PathData | undefined, matrix?: Matrix): PathData[] {
  return scene.flatMap((item): PathData[] => {
    if (item.type === 'image') return [];
    if (item.type === 'group') return outlinesOf(item.items, outlineOf, item.transform ? (matrix ? multiply(matrix, item.transform) : item.transform) : matrix);
    const outline = outlineOf(item);
    return outline?.length ? [matrix ? transformPath(outline, matrix) : outline] : [];
  });
}
