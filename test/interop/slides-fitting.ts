// LibreOffice/core 9bfe698bbf02 added these for visual comparison. Each transparent PNG
// overlays a PowerPoint rendering in red on the editable text, in slide coordinates.
import assert from 'node:assert/strict';
import type { Picture } from '../../src/core/drawing/model.ts';
import { decodePng } from '../../src/core/image/png.ts';
import { IDENTITY, multiply, transformPoint, type Scene, type TextItem } from '../../src/core/paint/scene.ts';
import type { Presentation } from '../../src/slides/model.ts';
import type { Example } from './example.ts';
import { folder, qa } from './slides-qa.ts';

const source = qa + 'TextFittingTest.cxx#L33-L36', issue = 'LibreOffice/core@9bfe698bbf02';
const file = (suffix: string) => folder + 'TextFittingComparisonWithMSO_' + suffix + '.pptx';

function letters(scene: Scene, matrix = IDENTITY): TextItem[] {
  return scene.flatMap((item) => {
    if (item.type === 'group') return letters(item.items, item.transform ? multiply(matrix, item.transform) : matrix);
    if (item.type !== 'text' || !item.fill || item.text === '•') return [];
    const [x, y] = transformPoint(matrix, item.x, item.y);
    return [{ ...item, x, y }];
  });
}

// Ignore the thin rectangular border of the alignment examples and faint antialiasing.
function ink(doc: Presentation, { frame, image }: Picture) {
  assert.ok(frame && image.media);
  const { width, height, data } = decodePng(doc.media[image.media]!.data);
  let bottom = 0, firstRight = 0, passedFirst = false;
  for (let y = 0; y < height; y++) {
    let count = 0, right = 0;
    for (let x = 12; x < width - 12; x++) {
      const at = 4 * (width * y + x);
      if (data[at + 3]! < 128 || data[at]! < 200 || data[at + 1]! > 64) continue;
      count++;
      right = x + 1;
    }
    if (count < 5 || count > width * 0.8) continue;
    if (bottom && y > bottom) passedFirst = true;
    if (!passedFirst) firstRight = Math.max(firstRight, right);
    bottom = y + 1;
  }
  assert.ok(bottom, 'Empty PowerPoint overlay');
  return { bottom: frame.y + frame.height * bottom / height, firstRight: frame.x + frame.width * firstRight / width };
}

// The last line is all digits. Its baseline is within two points of the bottom of the ink.
function scaled(suffix: string, title: string, sizes: number[]): Example<Presentation> {
  return {
    file: file(suffix), issue, source, title,
    async check(doc, stage, pages) {
      const rendered = await pages();
      assert.equal(rendered.length, sizes.length);
      for (const [i, page] of rendered.entries()) {
        const last = letters(page.scene).at(-1)!;
        assert.equal(last.text, '1234567890');
        assert.equal(last.font.size, sizes[i]);
        const images = doc.slides[i]!.shapes.filter((s) => s.type === 'picture');
        if (suffix === '1' && i === 15) continue; // No overlay on the final, overflowing slide.
        assert.equal(images.length, 1);
        const { bottom } = ink(doc, images[0]!);
        assert.ok(Math.abs(last.y - bottom) < 2, `Slide ${i + 1}: digits at ${last.y}, expected near ${bottom}`);
      }
    },
  };
}

export const fitting: readonly Example<Presentation>[] = [
  scaled('1', 'AutoFit retains the ten-point paragraph gaps down to a nine-point font',
    [36, 36, 33, 33, 33, 33, 31, 28, 25, 23, 20, 17, 14, 12, 9, 9]),
  scaled('2', 'The six shrink levels without paragraph gaps place the final digits on the PowerPoint baseline',
    [36, 33, 28, 20, 12, 9]),
  {
    file: file('3'), issue, source,
    title: 'Shrunken Arial and Tahoma headings match the PowerPoint widths including 3.5-point tracking',
    async check(doc, stage, pages) {
      const rendered = await pages();
      assert.equal(rendered.length, 3);
      for (const [i, page] of rendered.entries()) {
        const images = doc.slides[i]!.shapes.filter((s) => s.type === 'picture').sort((a, b) => a.frame!.y - b.frame!.y);
        const titles = letters(page.scene).filter((t) => /^(Arial|Tahoma) - Level/.test(t.text)).sort((a, b) => a.y - b.y);
        assert.equal(images.length, 2);
        assert.deepEqual(titles.map((t) => t.font.size), i === 0 ? [36, 33] : [32, 25]);
        for (const [j, title] of titles.entries()) {
          if (i === 2) assert.equal(title.spacing, 3.5);
          const { firstRight } = ink(doc, images[j]!);
          // The run includes space beyond the final glyph, up to one tracking interval.
          assert.ok(Math.abs(title.x + title.width - firstRight) < 4, title.text);
        }
      }
    },
  },
  {
    file: file('TopBottomMiddleAlignment'), issue, source,
    title: 'Empty paragraphs move the text according to its top, bottom or middle anchor',
    async check(doc, stage, pages) {
      const labels = letters((await pages())[0]!.scene).filter((t) => /^(BOTTOM|TOP|MIDDLE)/.test(t.text));
      const images = doc.slides[0]!.shapes.filter((s) => s.type === 'picture');
      assert.equal(labels.length, 6);
      assert.equal(images.length, 6);
      for (const image of images) {
        const { x, y, width, height } = image.frame!;
        const label = labels.find((t) => t.x >= x && t.x < x + width && t.y >= y && t.y < y + height);
        assert.ok(label && label.font.size === 18);
        assert.ok(Math.abs(label.y - ink(doc, image).bottom) < 2, label.text);
      }
    },
  },
];
