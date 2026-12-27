import assert from 'node:assert/strict';
import { readLook } from '../../src/core/math/look.ts';
import { child, elements, parseXml } from '../../src/core/package/xml.ts';
import { plainText } from '../../src/core/text/text.ts';
import type { WordDocument } from '../../src/word/model.ts';
import type { Example } from './example.ts';
import { items, sample } from './word-qa.ts';

function strictDiagram(doc: WordDocument) {
  const diagram = items(doc, 'drawing').map(({ drawing }) => drawing).find((d) => d.type === 'diagram');
  assert.ok(diagram?.content && diagram.shapes);
  assert.deepEqual(diagram.content.points.map((point) => plainText(point.text)), ['a', 'b', 'c']);
  // Writer counts the background too. The six foreground shapes are the three nodes and their arrows.
  const kinds = diagram.shapes.map((shape) => {
    assert.ok(shape.type === 'shape' && shape.geometry && 'preset' in shape.geometry);
    return shape.geometry.preset;
  });
  assert.deepEqual(kinds, Array(3).fill(['ellipse', 'rightArrow']).flat());
}

export const wordXml: readonly Example<WordDocument>[] = [
  sample('ooxmlexport10', 563, 'strict.docx', 'Read point units and drawings, math and header text in Strict namespaces', (doc) => {
    assert.equal(doc.section.marginBottom, 72);
    assert.equal(doc.section.height, 792);
    assert.match(plainText(doc.body), /^Hello world!/);
    assert.deepEqual(Object.values(doc.headers).map((text) => plainText(text)), ['This is a header.']);
    assert.deepEqual(items(doc, 'drawing').map(({ drawing }) => drawing.type), ['picture', 'chart', 'diagram']);
    assert.match(items(doc, 'math')[0]!.omml, /<m:sSup>/);
    strictDiagram(doc);
  }),
  sample('ooxmlexport10', 608, 'strict-smartart.docx', 'Keep all three Strict diagram labels and their visible shapes', strictDiagram),
  sample('ooxmlexport26', 693, 'tdf67207.docx', 'Keep the database query and the cached values of its three merge fields', (doc, stage) => {
    assert.deepEqual(items(doc, 'fieldStart').map((field) => field.instruction), ['MERGEFIELD c1', 'MERGEFIELD c2', 'MERGEFIELD c3']);
    assert.match(plainText(doc.body), /Column 1: <c1>, Column 2: <c2>, Column 3: <c3>/);
    assert.ok(doc.settings.extra?.includes('<w:query w:val="SELECT * FROM database.dbo.Sheet1$"/>'));
    if (stage === 'saved') assert.ok(doc.settings.extra?.includes('<w:mainDocumentType w:val="formLetters"/><w:dataType w:val="textFile"/>'));
  }),
  sample('ooxmlexport2', 399, 'math-color-constructs.docx', 'Each equation operator keeps its ink and an invalid color gives no override', (doc) => {
    const equations = items(doc, 'math').map((item) => parseXml(item.omml));
    assert.equal(equations.length, 14);
    for (const equation of equations.slice(0, 11)) {
      const operator = elements(equation)[0]!;
      const control = child(operator, operator.name + 'Pr', 'm:ctrlPr');
      assert.deepEqual(readLook(control)?.color, { rgb: 'FF0000' });
    }
    assert.equal(child(equations[12], 'm:r', 'w:rPr', 'w:color'), undefined);
    assert.deepEqual(readLook(child(equations[13], 'm:r', 'w:rPr'))?.color, { rgb: '000000' });
  }),
];
