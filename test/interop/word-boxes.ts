import assert from 'node:assert/strict';
import { plainText } from '../../src/core/text/text.ts';
import type { WordDocument } from '../../src/word/model.ts';
import { drawingsIn, embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

const file = 'libreoffice/sw/qa/extras/ooxmlexport/data/';
const suite = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sw/qa/extras/ooxmlexport/ooxmlexport';
const drawings = (doc: WordDocument) => [...embedsIn(doc.body)].flatMap(({ embed }) => embed.type === 'drawing' ? [embed] : []);
const captions = (doc: WordDocument) => drawings(doc).flatMap(({ drawing }) =>
  [...drawingsIn(drawing)].flatMap((item) => item.type === 'shape' && item.text ? [plainText(item.text)] : [])).filter(Boolean);

export const wordBoxes: readonly Example<WordDocument>[] = [
  {
    file: file + 'drawinglayer-pic-pos.docx', issue: 'testDrawinglayerPicPos', source: suite + '6.cxx#L814-L826',
    title: 'Keep the picture at its origin and retain the adjacent WordArt text box and bookmark',
    check(doc) {
      const [picture, art] = drawings(doc);
      assert.equal(picture?.drawing.type, 'picture');
      assert.equal(picture?.drawing.frame?.x, 0);
      assert.equal(picture?.drawing.frame?.y, 0);
      assert.match(art?.vml?.xml ?? '', /<v:textpath\b[^>]*string="The Space Race"/);
      assert.deepEqual(captions(doc), ['The Space Race']);
      assert.ok([...embedsIn(doc.body)].some(({ embed }) => embed.type === 'bookmarkStart' && embed.name === '_GoBack'));
    },
  },
  {
    file: file + 'fdo61343.docx', issue: 'fdo#61343', source: suite + '8.cxx#L798-L803',
    title: 'Keep one group and both captions when an OLE record refers to a missing shape',
    check(doc) {
      const items = drawings(doc);
      assert.deepEqual(items.map(({ drawing }) => drawing.type), ['group']);
      assert.deepEqual(captions(doc), ['Coupe d’un aimant en U', 'Moteur à courant continu']);
      assert.match(items[0]?.vml?.xml ?? '', /<o:OLEObject\b[^>]*ProgID="Word.Picture.8"/);
    },
  },
  {
    file: file + 'mce-wpg.docx', issue: 'testMceWpg', source: suite + '10.cxx#L280-L287',
    title: 'Use the DrawingML group captions once when the VML fallback has different text',
    check(doc) {
      assert.deepEqual(captions(doc), ['DML1', 'DML2']);
    },
  },
  {
    file: file + 'mce-nested.docx', issue: 'testMceNested', source: suite + '10.cxx#L289-L301',
    title: 'Keep the text box position and following group through nested alternate content',
    check(doc) {
      const [box, group] = drawings(doc);
      assert.equal(box?.drawing.type, 'shape');
      assert.equal(box?.anchor?.y.relativeTo, 'page');
      assert.equal(box?.anchor?.y.offset, 198);
      assert.equal(group?.drawing.type, 'group');
      assert.deepEqual(captions(doc), ['Sample Doc 002', '[Year]', 'EC2\nAmazon.com\n[Pick the date]']);
    },
  },
];
