// The 2014 collection's ooxml-strict folder includes these Transitional presentations.
import assert from 'node:assert/strict';
import { resolveColor } from '../../src/core/color.ts';
import { plainText } from '../../src/core/text/text.ts';
import type { Presentation } from '../../src/slides/model.ts';
import type { Example } from './example.ts';
import { painted, paragraphs, shape } from './slides-qa.ts';

const source = 'https://github.com/SheetJS/libreoffice_test-files/blob/5b50cc20b7b642a32b589e2366ee3a55451ce799/';
type Sample = Example<Presentation>;
function sample(name: string, title: string, check: Sample['check']): Sample {
  const path = 'ooxml-strict/' + (name.startsWith('title-') ? '' : 'impress/') + name + '.pptx';
  return { file: 'sheetjs-libreoffice/' + path, issue: 'LibreOffice Impress templates', source: source + path, title, check };
}

function run(doc: Presentation, text: string) {
  const span = paragraphs(shape(doc))[0]!.content.find((item) => item.text === text);
  assert.ok(span, `Missing formatted run ${text}`);
  return span.props;
}

export const slideArchive: readonly Sample[] = [
  sample('background_solid', 'The blank slide has a yellow background', async (doc, _stage, pages) => {
    assert.equal(doc.slides[0]!.shapes.length, 0);
    const bg = (await pages())[0]!.scene[0];
    assert.ok(bg?.type === 'path' && bg.fill?.type === 'solid');
    assert.deepEqual(bg.fill.color, [255, 255, 0, 1]);
  }),
  sample('placeholders', 'A subtitle without an explicit index inherits the first title slot', async (doc, _stage, pages) => {
    const title = shape(doc);
    assert.equal(title.placeholder?.type, 'subtitle');
    assert.equal(title.placeholder.index ?? 0, 0);
    assert.equal(plainText(title.text!), 'Title text');
    const [text] = painted((await pages())[0]!.scene);
    assert.equal(text?.font.size, 44);
  }),
  sample('title-and-subtitle-formatted', 'The title and subtitle inherit different font sizes from their layout', async (doc, _stage, pages) => {
    assert.equal(shape(doc).placeholder?.type, 'centeredTitle');
    assert.deepEqual(shape(doc, 1).placeholder, { type: 'subtitle', index: 1 });
    assert.deepEqual(painted((await pages())[0]!.scene).map(({ text, font }) => [text, font.family, font.size]), [
      ['Title text', 'Calibri', 44], ['Subtitle text', 'Calibri', 32],
    ]);
  }),
  sample('textbox_align', 'The centered text fits the same 66 words on eight lines as PowerPoint 2021', async (doc, _stage, pages) => {
    assert.equal(paragraphs(shape(doc))[0]!.props.align, 'center');
    const text = painted((await pages())[0]!.scene);
    const lines = [...Map.groupBy(text, (item) => item.y).values()];
    // First word of each line and its x-coordinate in the archived Office PDF, in points.
    const starts = ['Lorem', 'sed', 'aliqua.', 'exercitation', 'commodi', 'voluptate', 'Excepteur', 'culpa'];
    const lefts = [62.472, 52.872, 86.832, 85.152, 65.832, 50.352, 58.032, 64.752];
    const words = lines.map((line) => line.map(({ text }) => text).join('').trim().split(/\s+/));
    assert.equal(words.flat().length, 66);
    assert.deepEqual(words.map((line) => line[0]), starts);
    for (const [i, line] of lines.entries()) assert.ok(Math.abs(line[0]!.x - lefts[i]!) < 1, `Misaligned line ${i + 1}`);
  }),
  sample('textbox_char_props', 'The five differently formatted words keep their character properties', (doc) => {
    assert.equal(run(doc, 'ipsum').bold, true);
    assert.equal(run(doc, 'dolor').italic, true);
    assert.equal(run(doc, 'sit').underline, 'single');
    assert.equal(run(doc, 'consectetur').strike, 'single');
    const shadow = run(doc, 'amet').effects?.outerShadow;
    assert.ok(shadow);
    assert.deepEqual([shadow.blur, shadow.distance, shadow.direction], [3, 3, 45]);
    assert.deepEqual(resolveColor(shadow.color), [0, 0, 0, 0.43137]);
  }),
  sample('textbox_color', 'The two words keep their separate theme colors and luminance adjustments', (doc) => {
    assert.deepEqual(run(doc, 'ipsum').color, { theme: 'tx2', changes: [['lumMod', 0.6], ['lumOff', 0.4]] });
    assert.deepEqual(run(doc, 'amet').color, { theme: 'accent3', changes: [['lumMod', 0.75]] });
  }),
  sample('textbox_list', 'All four Arial bullets keep their hanging indents', async (doc, _stage, pages) => {
    const list = paragraphs(shape(doc));
    assert.equal(list.length, 4);
    for (const { props } of list) assert.deepEqual([props.indentStart, props.indentFirst], [22.5, -22.5]);
    const labels = painted((await pages())[0]!.scene).filter((item) => item.text === '•');
    assert.equal(labels.length, 4);
    assert.ok(labels.every((item) => item.font.family === 'Arial'));
  }),
  sample('textbox_numbered_list', 'Numbering advances only at the start of each paragraph', async (doc, _stage, pages) => {
    for (const { props } of paragraphs(shape(doc))) {
      assert.deepEqual([props.indentStart, props.indentFirst], [27, -27]);
      assert.ok(props.bullet?.type === 'number' && props.bullet.scheme === 'arabicPeriod');
    }
    const labels = painted((await pages())[0]!.scene).map(({ text }) => text).filter((text) => /^\d+\.$/.test(text));
    assert.deepEqual(labels, ['1.', '2.', '3.', '4.']);
  }),
];
