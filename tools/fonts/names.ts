// The names of fonts, each written in itself: for a menu of fonts, which would otherwise have to load all of them.
import { fileFonts, type FontFile } from '../../src/core/fonts/files/index.ts';
import { type DrawnNames, NAME_SIZE } from '../../src/core/fonts/pack.ts';
import type { PathData } from '../../src/core/paint/scene.ts';

// The regular of each family. A name that none of them has is written in what stands for it, as Office's are.
export function drawNames(names: Iterable<string>, regular: ReadonlyMap<string, FontFile>): DrawnNames {
  const fonts = fileFonts([...regular].map(([family, font]) => ({ families: [family], weight: 400, italic: false, load: () => font })), { likeOffice: false });
  return Object.fromEntries([...new Set(names)].sort().map((name) => {
    const pen = new Pen();
    let left = 0;
    for (const { face, glyphs } of fonts.shape(name, { family: name, size: NAME_SIZE })) {
      const scale = NAME_SIZE / face.measures.unitsPerEm;
      for (const { glyph, advance, x, y } of glyphs) {
        pen.draw(face.outline(glyph), scale, left + x * scale, -y * scale);
        left += advance * scale;
      }
    }
    return [name, [Math.ceil(left), pen.text]];
  }));
}

// Writes in whole units and from each point to the next, which is half as long as with places on the page.
class Pen {
  text = '';
  private at = [0, 0];

  draw(path: PathData, scale: number, left: number, top: number): void {
    let start = this.at;
    for (const [command, ...numbers] of path) {
      if (command === 'Z') this.at = start;
      const from = this.at, places = numbers.map((number, i) => Math.round(i % 2 ? top - number * scale : left + number * scale));
      if (command !== 'M' && command !== 'Z' && places.every((place, i) => place === from[i % 2])) continue; // too short to be seen
      this.text += command.toLowerCase() + places.map((place, i) => place - from[i % 2]!).join(' ').replaceAll(' -', '-');
      if (places.length) this.at = places.slice(-2);
      if (command === 'M') start = this.at;
    }
  }
}
