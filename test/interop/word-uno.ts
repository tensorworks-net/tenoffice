import assert from 'node:assert/strict';
import { read, write, type WordDocument } from '../../src/index.ts';
import type { Scene } from '../../src/core/paint/scene.ts';
import { isParagraph, plainText } from '../../src/core/text/text.ts';
import { BUILT_IN_STYLES } from '../../src/word/built-in.ts';
import { field } from '../../src/word/content.ts';
import { surveyOf, textBetween } from '../../src/word/fields/survey.ts';
import { updateFields } from '../../src/word/fields/update.ts';
import { drawingsIn, embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

type Sample = Example<WordDocument>;
const uno = (name: string, test: string, title: string, check: Sample['check']): Sample => ({
  file: 'openoffice/test/testuno/data/uno/sw/' + name,
  source: 'https://github.com/apache/openoffice/blob/085a44c2023a98250ef1ad97f49ab703c89f5773/test/testuno/source/fvt/uno/sw/' + test,
  issue: 'UNO ' + test.split('.java')[0], office: true, title, check,
});
const shown = (scene: Scene): string => scene.map((item) =>
  item.type === 'group' ? shown(item.items) : item.type === 'text' && (item.fill || item.stroke) ? item.text : '').join('');

// The Java tests insert fields into the fixtures. Check the edited document after saving in
// its original format and after conversion, in addition to the runner's unedited round trip.
async function saved(doc: WordDocument, format: 'doc' | 'odt' | 'docx'): Promise<WordDocument> {
  const reopened = await read(await write(doc, format), { name: 'edited.' + format });
  assert.equal(reopened.kind, 'word');
  return reopened;
}
function insert(doc: WordDocument, instruction: string): WordDocument {
  const blocks = doc.body.blocks.slice(), last = instruction === 'PAGE';
  const index = last ? blocks.length - 1 : 0, p = blocks[index]!;
  assert.ok(isParagraph(p));
  const fresh = field(instruction, '0');
  blocks[index] = { ...p, content: last ? [...p.content, ...fresh] : [...fresh, ...p.content] };
  return { ...doc, body: { ...doc.body, blocks } };
}
function pageField(code: 'PAGE' | 'NUMPAGES', format: 'doc' | 'odt', count: number): Sample {
  const last = code === 'PAGE';
  const test = last ? 'PageNumberField' : 'PageCountField';
  const file = 'field/' + test + (last ? 'Test.' : '.') + format;
  const title = last ? 'An inserted PAGE at the end shows ' : 'An inserted NUMPAGES at the start shows ';
  return uno(file, 'field/' + test + '.java' + (format === 'doc' ? '#L117-L133' : '#L89-L105'), title + count,
    async (doc, stage, pages) => {
      const edited = insert(doc, code);
      const target = stage === 'office' ? 'docx' : stage === 'read' ? format : format === 'doc' ? 'odt' : 'doc';
      for (const copy of [edited, await saved(edited, target)]) {
        assert.deepEqual(surveyOf(copy).fields.map(({ field }) => field.instruction.trim()), [code]);
        const result = await pages(copy);
        assert.equal(result.length, count);
        const text = shown(result.at(last ? -1 : 0)!.scene);
        assert.ok(last ? text.endsWith(String(count)) : text.startsWith(String(count)), text);
      }
    });
}
const property = (key: 'subject' | 'title', original: string, value: string): Sample['check'] => async (doc, stage) => {
  const instruction = key.toUpperCase();
  assert.equal(doc.properties[key], original);
  const edited = updateFields(insert(doc, instruction)).document;
  assert.ok(plainText(edited.body).startsWith(original));
  const changed = updateFields({ ...edited, properties: { ...doc.properties, [key]: value } }).document;
  const copy = await saved(changed, stage === 'office' ? 'docx' : stage === 'read' ? 'odt' : 'doc');
  assert.equal(copy.properties[key], value);
  assert.equal(surveyOf(copy).fields[0]!.field.instruction.trim(), instruction);
  assert.ok(plainText(copy.body).startsWith(value));
};
function heading(doc: WordDocument): string {
  const first = doc.body.blocks[0]!;
  assert.ok(isParagraph(first));
  return doc.styles[first.props.style!]!.name.toLowerCase();
}

export const wordUno: readonly Sample[] = [
  pageField('NUMPAGES', 'doc', 4),
  pageField('NUMPAGES', 'odt', 3),
  pageField('PAGE', 'doc', 2),
  pageField('PAGE', 'odt', 3),
  uno('field/SubjectField.odt', 'field/SubjectField.java#L86-L112', 'SUBJECT reflects the edited document property after reopening',
    property('subject', 'UNO API Subject', 'Test Subject Field')),
  uno('field/Test_Sample.odt', 'field/TitleField.java#L87-L113', 'TITLE takes its value from the document title',
    property('title', 'Title Test', 'Title Test')),
  uno('field/Test_Sample.doc', 'field/SubjectField.java#L48-L49', 'The DOC fixture’s existing AUTHOR field resolves to Author AOO', (doc) => {
    assert.equal(doc.properties.author, 'Author AOO');
    assert.match(surveyOf(doc).fields[0]!.field.instruction.trim(), /^AUTHOR\b/);
    assert.ok(plainText(updateFields(doc).document.body).startsWith('Author AOO'));
  }),
  uno('DocumentTest.ott', 'DocumentTest.java#L95-L106', 'A document from the template starts in Heading 1',
    (doc) => assert.equal(heading(doc), 'heading 1')),
  uno('DocumentTest.odt', 'DocumentTest.java#L114-L131', 'A change to Heading 1 survives saving and reopening', async (doc, stage) => {
    const blocks = doc.body.blocks.map((p) => isParagraph(p) ? { ...p, props: { ...p.props, style: 'Heading1' } } : p);
    const edited = { ...doc, styles: { ...doc.styles, Heading1: BUILT_IN_STYLES['Heading1']! }, body: { ...doc.body, blocks } };
    const copy = await saved(edited, stage === 'office' ? 'docx' : stage === 'read' ? 'odt' : 'doc');
    assert.equal(heading(copy), 'heading 1');
    assert.equal(plainText(copy.body), 'Document Test');
  }),
  uno('CheckFlies.odt', 'frame/CheckFrames.java#L51-L69', 'Both text frames retain their names, order and contents', (doc) => {
    const frames = [...embedsIn(doc.body)].flatMap(({ embed }) => embed.type === 'drawing' ? [...drawingsIn(embed.drawing)] : []);
    assert.deepEqual(frames.flatMap((d) => d.type === 'shape' && d.text ? [[d.name, plainText(d.text)]] : []),
      [['Frame1', 'PageBoundFrame'], ['Frame2', 'ParaBoundFrame']]);
  }),
  uno('CheckCrossReferences.odt', 'crossreference/CheckCrossReferences.java#L125-L170',
    'Relative references account for the shared levels of numbered and mixed lists', (doc) => {
      const refs = surveyOf(updateFields(doc).document).fields;
      // In the second list Word 2021 retains the intermediate bullet and drops the
      // terminal period. The Java test uses Writer's space and terminal period.
      assert.deepEqual(refs.map(({ at, start, end }) => textBetween(at.text, start + 1, end)),
        ['+b+*i*', '*i*', '-1-+b+*i*', '○1', '1', 'A.○1']);
    }),
];
