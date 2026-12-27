// Reproduce the document operations in the Online QA suite without a browser,
// clipboard or external service. Check both imported slides and the saved formats.
import assert from 'node:assert/strict';
import { applyAll, type Edit } from '../../src/core/document/op.ts';
import { textBox } from '../../src/core/drawing/edit/insert.ts';
import type { TextField } from '../../src/core/drawing/model.ts';
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import { caret, typeText } from '../../src/core/text/edit/index.ts';
import { embedded, paragraph, plainText } from '../../src/core/text/text.ts';
import { selectSlides } from '../../src/slides/edit/context.ts';
import { setBackground } from '../../src/slides/edit/design.ts';
import { insertDrawing } from '../../src/slides/edit/drawings.ts';
import { editPresentation } from '../../src/slides/edit/editor.ts';
import { settled } from '../../src/slides/edit/settle.ts';
import { addSlide, deleteSlides, duplicateSlides } from '../../src/slides/edit/slides.ts';
import { findNext, formatText, onTexts, replaceAll, toggleBullets } from '../../src/slides/edit/text.ts';
import { hitTest, loadPainters } from '../../src/slides/layout/index.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { odp } from '../../src/slides/odp/index.ts';
import { pptx } from '../../src/slides/pptx/index.ts';
import { sheetOf } from '../../src/slides/resolve/index.ts';
import type { Example, Stage } from './example.ts';
import { painted, shape } from './slides-qa.ts';

const source = 'https://github.com/LibreOffice/online/blob/d0edfeabbdc969a9a66cf90976a63c2f4403a6d3/';
const folder = 'libreoffice-online/', issue = 'LibreOffice Online Impress';
type Sample = Example<Presentation>;
function browser(platform: string, name: string, lines: string, title: string, check: Sample['check'], spec = name): Sample {
  return {
    file: folder + `cypress_test/data/${platform}/impress/${name}.odp`, issue, title, office: true, check,
    source: source + `cypress_test/integration_tests/${platform}/impress/${spec}_spec.js#L${lines}`,
  };
}

const at = ['slides', 0, 'shapes'], text = [...at, 0, 'text'];
const edited = (doc: Presentation, edit: Edit<unknown>) => applyAll(doc, settled(doc, edit).ops);
async function again(doc: Presentation, stage: Stage) {
  const format = stage === 'office' ? pptx : odp;
  return format.read!(await format.write!(doc));
}

export const slideOnline: readonly Sample[] = [
  browser('desktop', 'slide_operations', '17-L54', 'Adding and removing a slide leaves the original ready to duplicate', async (doc, stage) => {
    const two = edited(doc, addSlide(doc, selectSlides(0)));
    assert.equal(two.slides.length, 2);
    const one = edited(two, deleteSlides(two, selectSlides(1)));
    assert.deepEqual(one.slides, doc.slides);
    const copy = await again(edited(one, duplicateSlides(one, selectSlides(0))), stage);
    assert.equal(copy.slides.length, 2);
    assert.notEqual(copy.slides[0]!.id, copy.slides[1]!.id);
  }),
  browser('multiuser', 'slide_operations', '20-L44', 'Another editor can delete a newly inserted slide and leave the first intact', (doc) => {
    const a = editPresentation(doc, { client: 1 }), b = editPresentation(doc, { client: 2 });
    const original = a.document.slides;
    a.apply(addSlide(a.document, selectSlides(0)).ops);
    b.merge(a.changes(b.version));
    assert.equal(b.document.slides.length, 2);
    b.apply(deleteSlides(b.document, selectSlides(1)).ops);
    a.merge(b.changes(a.version));
    assert.deepEqual(a.document.slides, original);
    assert.deepEqual(b.document.slides, original);
  }, 'slide_operations_user2'),
  {
    file: folder + 'test/data/insert-delete.odp', issue, source: source + 'test/UnitInsertDelete.cpp#L99-L193', office: true,
    title: 'Undo and redo ten slide deletions without changing the original or replacing restored slides',
    check(doc) {
      const editor = editPresentation(doc, { client: 1 }), original = editor.document.slides;
      assert.equal(original.length, 1);
      for (let i = 1; i <= 10; i++) {
        editor.apply(addSlide(editor.document, selectSlides(i - 1)).ops);
        assert.equal(editor.document.slides.length, i + 1);
      }
      const all = editor.document.slides;
      for (let i = 10; i >= 1; i--) {
        editor.apply(deleteSlides(editor.document, selectSlides(i)).ops);
        assert.equal(editor.document.slides.length, i);
      }
      assert.deepEqual(editor.document.slides, original);
      for (let i = 1; i <= 10; i++) {
        editor.undo();
        assert.equal(editor.document.slides.length, i + 1);
      }
      assert.deepEqual(editor.document.slides, all);
      for (let i = 10; i >= 1; i--) {
        editor.redo();
        assert.equal(editor.document.slides.length, i);
      }
      assert.deepEqual(editor.document.slides, original);
    },
  },
  {
    file: folder + 'test/data/setclientpart.odp', issue, source: source + 'test/TileCacheTests.cpp#L1033-L1059', office: true,
    title: 'Two editors typing on slides three and six change only the shapes under their cursors',
    async check(doc, stage) {
      const a = editPresentation(doc, { client: 1 }), b = editPresentation(doc, { client: 2 });
      const environment = { fonts: fixedFonts(), ...await loadPainters(doc) };
      for (const [editor, i] of [[a, 2], [b, 5]] as const) {
        const page = sheetOf(editor.document, editor.document.slides[i]!);
        // The test clicks at 1500 twips on each axis.
        const hit = hitTest(page, 75, 75, environment);
        assert.deepEqual(hit?.path, ['slides', i, 'shapes', 0]);
        editor.apply(typeText(editor.document, caret([...hit.path, 'text'], 0), 'Some test').ops);
      }
      a.merge(b.changes(a.version));
      b.merge(a.changes(b.version));
      assert.deepEqual(a.document.slides, b.document.slides);
      const saved = await again(a.document, stage);
      assert.equal(saved.slides.length, 10);
      for (let i = 0; i < 10; i++) {
        const expected = i === 2 || i === 5 ? 'Some test' + i : String(i);
        assert.equal(plainText(shape(saved, 0, i).text!), expected);
        assert.equal(plainText(shape(saved, 1, i).text!), String(i));
      }
    },
  },
  browser('mobile', 'hamburger_menu', '341-L366', 'Searching for X selects the matching letter in its text shape', (doc) => {
    const found = findNext(doc, undefined, { text: 'X' });
    assert.deepEqual(found?.anchor.path, text);
    assert.deepEqual([found.anchor.offset, found.focus.offset], [0, 1]);
  }),
  browser('mobile', 'slide_properties', '37-L69', 'The green slide background remains painted after a save', async (doc, stage, pages) => {
    const change = setBackground(doc, selectSlides(0), { fill: { type: 'solid', color: { rgb: '00FF00' } } });
    const saved = await again(edited(doc, change), stage), background = (await pages(saved))[0]!.scene[0];
    assert.ok(background?.type === 'path' && background.fill?.type === 'solid');
    assert.deepEqual(background.fill.color, [0, 255, 0, 1]);
  }),
  browser('mobile', 'spellchecking', '50-L59', 'Correcting helljo to hello updates the existing subtitle', async (doc, stage) => {
    const edit = replaceAll(doc, undefined, { text: 'helljo' }, { text: 'hello' });
    assert.equal(edit.count, 1);
    const box = shape(await again(edited(doc, edit), stage));
    assert.equal(plainText(box.text!), 'hello');
    assert.equal(box.placeholder?.type, 'subtitle');
  }),
  browser('mobile', 'insertion_wizard', '295-L347', 'New fields show the slide number, title and count', async (doc, stage, pages) => {
    let changed = doc;
    for (const [i, field] of ['slidenum', 'slidename', 'slidecount'].entries()) {
      const value: TextField = { type: 'field', field, text: '' };
      const box = textBox({ x: 60, y: 80 + i * 80, width: 200, height: 40 }, paragraph([embedded(value)]));
      changed = edited(changed, insertDrawing(changed, at, box));
    }
    const saved = await again(changed, stage);
    assert.deepEqual(painted((await pages(saved))[0]!.scene).map(({ text }) => text), ['1', 'Slide 1', '1']);
  }),
  // Upstream disabled these two SVG queries during its canvas migration.
  // Exercise the same actions on the document and inspect the resulting painted text.
  browser('mobile', 'apply_font_shape', '27-L37', 'Applying bold to the shape changes its entire text', async (doc, stage, pages) => {
    const ops = onTexts(doc, [text], (at, context) => formatText(doc, at, { bold: true }, context));
    const saved = await again(applyAll(doc, ops), stage);
    const words = painted((await pages(saved))[0]!.scene);
    assert.deepEqual(words.map(({ text, font }) => [text, font.bold]), [['X', true]]);
  }),
  browser('mobile', 'apply_paragraph_props_shape', '154-L167', 'Default bulleting applies to both paragraphs in the shape', async (doc, stage, pages) => {
    const ops = onTexts(doc, [text], (at, context) => toggleBullets(doc, at, undefined, context));
    const saved = await again(applyAll(doc, ops), stage);
    const words = painted((await pages(saved))[0]!.scene);
    assert.equal(words.filter((item) => item.text === '•').length, 2);
    assert.equal(plainText(shape(saved).text!), 'Text 1\nText 2');
  }),
];
