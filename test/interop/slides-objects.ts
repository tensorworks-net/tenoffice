import assert from 'node:assert/strict';
import { isCfb } from '../../src/core/package/cfb.ts';
import { Package } from '../../src/core/package/opc.ts';
import { child, elements } from '../../src/core/package/xml.ts';
import type { Scene } from '../../src/core/paint/scene.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { pptx } from '../../src/slides/pptx/index.ts';
import { resolveDrawing, sheetOf } from '../../src/slides/resolve/index.ts';
import type { Example } from './example.ts';
import { exported, folder, imported, paragraphs, shape } from './slides-qa.ts';

// An empty p:pic and no p:pic both mean "no preview" to the reader. Only
// the first form opens in PowerPoint. Inspect the actual conversion here.
async function slideXml(doc: Presentation, index = 1) {
  const file = Package.read(await pptx.write!(doc)), part = `/ppt/slides/slide${index}.xml`;
  return { file, part, tree: child(file.xml(part), 'p:cSld', 'p:spTree') };
}

function greenShapes(scene: Scene): number {
  return scene.reduce((n, item) => {
    if (item.type === 'group') return n + greenShapes(item.items);
    return n + Number(item.type === 'path' && item.fill?.type === 'solid' && item.fill.color.join() === '0,255,0,1');
  }, 0);
}

export const slideObjects: readonly Example<Presentation>[] = [
  {
    file: folder + 'odp/tdf169979.odp', issue: 'tdf#169979', source: exported(5, 316), office: true,
    title: 'An embedded object without a preview has an empty picture on slide two',
    async check(doc) {
      const shape = doc.slides[1]!.shapes[1];
      assert.ok(shape?.type === 'object' && shape.data && !shape.image);
      const data = doc.media[shape.data]!.data;
      assert.ok(isCfb(data));
      const { file, part, tree } = await slideXml(doc, 2);
      const ole = child(tree, 'p:graphicFrame', 'a:graphic', 'a:graphicData', 'p:oleObj');
      const rel = file.relationship(part, ole?.attributes['r:id']);
      assert.ok(rel && !rel.external);
      assert.deepEqual(file.data(rel.target), data);
      const pic = child(ole, 'p:pic'), info = child(pic, 'p:nvPicPr', 'p:cNvPr');
      assert.equal(info?.attributes['name'], '');
      assert.equal(info?.attributes['descr'], '');
      assert.ok(child(pic, 'p:blipFill') && child(pic, 'p:spPr'));
    },
  },
  {
    file: folder + 'pptx/tdf143222.pptx', issue: 'tdf#143222', source: exported(4, 847),
    title: 'An embedded Excel worksheet retains both its workbook and its metafile preview',
    check(doc) {
      const item = doc.slides[0]!.shapes[0];
      assert.ok(item?.type === 'object' && item.data && item.image?.media);
      assert.equal(item.program, 'Excel.Sheet.12');
      assert.ok(Package.read(doc.media[item.data]!.data).xml('/xl/workbook.xml'));
      const picture = doc.media[item.image.media]!;
      assert.equal(picture.type, 'image/x-emf');
      assert.ok(picture.data.length);
    },
  },
  {
    file: folder + 'pptx/tdf104201.pptx', issue: 'tdf#104201', source: imported(2, 635),
    title: 'Both child shapes use the green fill of their group',
    async check(doc, _stage, pages) {
      const group = doc.slides[0]!.shapes[0];
      assert.ok(group?.type === 'group');
      assert.deepEqual(group.fill, { type: 'solid', color: { rgb: '00FF00' } });
      assert.equal(greenShapes((await pages())[0]!.scene), 2);
    },
  },
  {
    file: folder + 'pptx/tdf104015.pptx', issue: 'tdf#104015', source: imported(2, 603),
    title: 'The centered title inherits a red fill, blue outline and shadow from the master',
    check(doc) {
      const title = resolveDrawing(shape(doc), sheetOf(doc, doc.slides[0]!));
      assert.equal(title.placeholder?.type, 'centeredTitle');
      assert.deepEqual(title.fill, { type: 'solid', color: { rgb: 'FF0000' } });
      assert.deepEqual(title.line?.fill, { type: 'solid', color: { rgb: '0000FF' } });
      assert.ok(title.effects?.outerShadow);
    },
  },
  {
    file: folder + 'pptx/tdf105150.pptx', issue: 'tdf#105150', source: imported(2, 733),
    title: 'The second shape uses the slide background even without a local background fill',
    check(doc) {
      assert.equal(shape(doc, 1).backgroundFill, true);
    },
  },
  {
    file: folder + 'pptx/tdf145162.pptx', issue: 'tdf#145162', source: exported(3, 632),
    title: 'An explicit override prevents an unwanted bullet on the second paragraph',
    check(doc) {
      assert.equal(paragraphs(shape(doc, 1))[1]?.props.bullet?.type, 'none');
    },
  },
  {
    file: folder + 'pptx/tdf147121.pptx', issue: 'tdf#147121', source: exported(4, 894),
    title: 'The blank line between FirstLine and ThirdLine keeps its 14 point type',
    async check(doc) {
      const { tree } = await slideXml(doc);
      const lines = elements(child(tree, 'p:sp', 'p:txBody', 'a:p'), 'a:br');
      assert.deepEqual(lines.map((line) => child(line, 'a:rPr')?.attributes['sz']), ['1400', '1400']);
    },
  },
];
