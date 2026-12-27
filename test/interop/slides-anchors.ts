// Which sites connectors attach to and which parts of text and pictures appear inside their frames.
import assert from 'node:assert/strict';
import { decodePng } from '../../src/core/image/png.ts';
import type { ImageItem, Scene } from '../../src/core/paint/scene.ts';
import { plainText } from '../../src/core/text/text.ts';
import type { Presentation } from '../../src/slides/model.ts';
import type { Example } from './example.ts';
import { exported, folder, imported, shape } from './slides-qa.ts';

function visible(scene: Scene): string {
  return scene.map((item) => item.type === 'text' ? item.text : item.type === 'group' ? visible(item.items) : '').join('');
}

// Impress samples the top left of the cropped bitmap before it is clipped to
// the shape. In DrawingML either srcRect or fillRect can move that pixel.
function firstPixel(doc: Presentation, scene: Scene): string {
  const images = (items: Scene): ImageItem[] => items.flatMap((item) => item.type === 'image' ? [item] : item.type === 'group' ? images(item.items) : []);
  const found = images(scene);
  assert.equal(found.length, 1);
  const { bounds, crop = { x: 0, y: 0, width: 1, height: 1 }, image } = found[0]!;
  const file = doc.media[image];
  assert.ok(file && file.type === 'image/png');
  const { width, height, data } = decodePng(file.data);
  const x = Math.round(width * (crop.x - bounds.x / bounds.width * crop.width));
  const y = Math.round(height * (crop.y - bounds.y / bounds.height * crop.height));
  assert.ok(x >= 0 && x < width && y >= 0 && y < height);
  const start = (y * width + x) * 4;
  return Buffer.from(data.subarray(start, start + 3)).toString('hex');
}

export const slideAnchors: readonly Example<Presentation>[] = [
  {
    file: folder + 'odp/tdf164775.odp', issue: 'tdf#164775', source: exported(3, 116), office: true,
    title: 'Automatic glue connects the right of Start to the left of End',
    check(doc) {
      const a = shape(doc), b = shape(doc, 1), line = shape(doc, 2);
      assert.equal(plainText(a.text!), 'Start');
      assert.equal(plainText(b.text!), 'End');
      assert.deepEqual(line.connector?.start, { shape: a.id, site: 3 });
      assert.deepEqual(line.connector?.end, { shape: b.id, site: 1 });
    },
  },
  {
    file: folder + 'odp/style-overflow-behavior-clip.fodp', issue: 'testOverflowBehaviorClip', source: imported(4, 858), office: true,
    title: 'A clipped second line is editable but stays outside the painted slide',
    async check(doc, _stage, pages) {
      const box = shape(doc);
      assert.equal(box.body?.verticalOverflow, 'clip');
      assert.match(plainText(box.text!), /Second line that is clipped/);
      const seen = visible((await pages())[0]!.scene);
      assert.ok(seen.includes('First line'));
      assert.ok(!seen.includes('Second line'));
    },
  },
  {
    file: folder + 'ppt/crop.ppt', issue: 'testPptCrop', source: imported(4, 152), office: true,
    title: 'The metafile in the binary slide stays cropped on all four sides',
    check(doc) {
      const item = doc.slides[0]!.shapes[1];
      assert.ok(item?.type === 'picture' && item.image?.media && doc.media[item.image.media]?.type === 'image/x-wmf');
      const crop = item.image.crop;
      assert.ok(crop && crop.left > 0 && crop.top > 0 && crop.right > 0 && crop.bottom > 0);
    },
  },
  {
    file: folder + 'pptx/crop-to-shape.pptx', issue: 'testCropToShape', source: imported(4, 391),
    title: 'Crop to shape uses a stretched bitmap inside an ellipse',
    check(doc) {
      const item = doc.slides[0]!.shapes[0];
      assert.ok(item?.type === 'picture' && item.image?.media && doc.media[item.image.media]);
      assert.ok(item.geometry && 'preset' in item.geometry && item.geometry.preset === 'ellipse');
      assert.equal(item.image.tile, undefined);
    },
  },
  {
    file: folder + 'pptx/crop-position.pptx', issue: 'tdf#134210', source: imported(4, 576),
    title: 'The cropped rounded rectangle begins in green beyond the red border',
    async check(doc, _stage, pages) {
      assert.equal(firstPixel(doc, (await pages())[0]!.scene), '81d41a');
    },
  },
  {
    file: folder + 'pptx/tdf134210.pptx', issue: 'tdf#134210', source: imported(2, 1216),
    title: 'The ellipse’s stretched image starts at the intended brown pixel',
    async check(doc, _stage, pages) {
      assert.equal(firstPixel(doc, (await pages())[0]!.scene), '605741');
    },
  },
];
