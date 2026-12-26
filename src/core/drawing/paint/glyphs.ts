// Text as outlines, for what cannot be done with letters: bending them. Needs fonts that come from files.
import type { Fonts } from '../../fonts/fonts.ts';
import { multiply, type Matrix, type PathCommand, type PathData, type PathItem, type Scene, type TextItem } from '../../paint/scene.ts';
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
