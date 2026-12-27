// Inspect links as data only. No updates, remote files or OLE activation.
import assert from 'node:assert/strict';
import { Package } from '../../src/core/package/opc.ts';
import { child } from '../../src/core/package/xml.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { odp } from '../../src/slides/odp/index.ts';
import { pptx } from '../../src/slides/pptx/index.ts';
import type { Example } from './example.ts';
import { exported, folder, imported, nodes } from './slides-qa.ts';

function object(doc: Presentation) {
  const first = doc.slides[0]!.shapes[0];
  assert.ok(first?.type === 'object');
  return first;
}

export const slideOle: readonly Example<Presentation>[] = [
  {
    file: folder + 'odp/ole_icon.odp', issue: 'tdf#151622', source: exported(5, 46), office: true,
    title: 'The embedded text document uses its icon in Impress and PowerPoint',
    check(doc) {
      const item = object(doc);
      assert.equal(item.icon, true);
      assert.ok(item.data && doc.media[item.data]?.data.length);
      assert.ok(item.image?.media && doc.media[item.image.media]?.data.length);
    },
  },
  {
    file: folder + 'odp/linked_ole.odp', issue: 'testLinkedOLE', source: exported(5, 76), office: true,
    title: 'An OLE link to the neighboring presentation survives without opening the target',
    check(doc) {
      const item = object(doc);
      assert.equal(item.url, '../ole_icon.odp');
      assert.equal(item.data, undefined);
      assert.ok(item.image?.media && doc.media[item.image.media]);
    },
  },
  {
    file: folder + 'linked_ole.fodp', issue: 'testLinkedOLEExport', source: imported(1, 1328), office: true,
    title: 'A link in a flat presentation stays relative after packaging it as ODP',
    async check(doc, stage) {
      assert.equal(object(doc).url, 'empty.fodp');
      if (stage === 'read') {
        const saved = await odp.read!(await odp.write!(doc));
        assert.equal(object(saved).url, 'empty.fodp');
      }
    },
  },
  {
    file: folder + 'pptx/ole.pptx', issue: 'tdf#124333', source: exported(4, 1320),
    title: 'A Word document with its preview and a rectangle make exactly two shapes',
    check(doc) {
      assert.deepEqual(doc.slides[0]!.shapes.map(({ type }) => type), ['object', 'shape']);
      const item = object(doc);
      assert.equal(item.program, 'Word.Document.12');
      assert.ok(item.data && item.image?.media);
    },
  },
  {
    file: folder + 'pptx/ole-emf_min.pptx', issue: 'tdf#152436', source: exported(5, 61),
    title: 'The metafile preview belongs to the linked worksheet and adds no second shape',
    check(doc) {
      assert.equal(doc.slides[0]!.shapes.length, 1);
      const item = object(doc);
      assert.ok(item.url && item.image?.media);
      assert.equal(doc.media[item.image.media]!.type, 'image/x-emf');
    },
  },
  {
    file: folder + 'pptx/tdf169088.pptx', issue: 'tdf#169088', source: exported(5, 739),
    title: 'The visibility and entrance effects target the equation itself and its preview has a separate ID',
    async check(doc) {
      const item = object(doc), root = doc.slides[0]!.timing?.root;
      assert.ok(root && item.image?.media);
      const effects = nodes(root).filter((n) => n.type === 'set' || n.type === 'effect');
      assert.deepEqual(effects.map((n) => [n.type, n.target?.shape]), [['set', item.id], ['effect', item.id]]);
      const file = Package.read(await pptx.write!(doc));
      const frame = child(file.xml('/ppt/slides/slide1.xml'), 'p:cSld', 'p:spTree', 'p:graphicFrame');
      const id = child(frame, 'p:nvGraphicFramePr', 'p:cNvPr')?.attributes['id'];
      const pic = child(frame, 'a:graphic', 'a:graphicData', 'p:oleObj', 'p:pic', 'p:nvPicPr', 'p:cNvPr');
      assert.ok(id && pic?.attributes['id']);
      assert.notEqual(pic.attributes['id'], id);
    },
  },
];
