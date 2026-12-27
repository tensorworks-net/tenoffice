import assert from 'node:assert/strict';
import type { Workbook } from '../../src/sheets/model.ts';
import type { Example } from './example.ts';

const folder = 'libreoffice/sc/qa/unit/data/';
const qa = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/';

function linked(book: Workbook, url: string) {
  const drawings = book.sheets[0]!.drawings;
  assert.equal(drawings?.length, 1);
  const item = drawings[0]!.drawing;
  assert.equal(item.type, 'object');
  assert.equal(item.url, url);
  assert.equal(item.data, undefined);
  return item;
}

export const sheetObjects: readonly Example<Workbook>[] = [
  {
    file: folder + 'draw-object-link.fods', issue: 'testDrawObjectLinkDeferred',
    source: qa + 'subsequent_filters_test.cxx#L141', office: true,
    title: 'The remote object is a deferred link with a placeholder even without a preview',
    check(book) {
      const object = linked(book, 'http://192.0.2.1:12345/remote-object');
      assert.equal(object.name, 'Object1');
      assert.equal(object.image, undefined);
      assert.ok(object.frame && object.frame.width > 0 && object.frame.height > 0);
    },
  },
  {
    file: folder + 'ods/keep-preview-missing-obj-link.ods', issue: 'testPreviewMissingObjLink',
    source: qa + 'subsequent_filters_test3.cxx#L981', office: true,
    title: 'A missing linked document keeps its local vector preview through Excel conversion',
    check(book, stage) {
      const { image } = linked(book, 'file:///some/link/that/does/not/exist');
      assert.ok(image?.media);
      const preview = book.media[image.media];
      assert.ok(preview && preview.data.length);
      assert.equal(preview.type, stage === 'office' ? 'image/x-emf' : 'image/x-svm');
    },
  },
];
