import assert from 'node:assert/strict';
import { isParagraph, plainText } from '../../src/core/text/text.ts';
import type { WordDocument } from '../../src/word/model.ts';
import { resolveCharacter, resolveParagraph } from '../../src/word/resolve/index.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

const source = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sw/qa/extras/';
const files = 'libreoffice/sw/qa/extras/';

function hyphens(keep: 'auto' | 'page', where: 'default_paragraph' | 'text_body', line: number): Example<WordDocument> {
  return {
    file: files + `odfexport/data/tdf160518_${keep}_in_${where}_style.fodt`, office: true, issue: 'tdf#160518',
    source: source + 'odfexport/odfexport2.cxx#L' + line,
    title: `Keep the ${where.replace('_', ' ')} style's hyphenation rule at page breaks (${keep})`,
    async check(doc, _stage, pages) {
      assert.equal(doc.settings.hyphenation?.auto, true);
      assert.equal(doc.settings.compatibility.useWord2013TrackBottomHyphenation, '1');
      assert.equal(doc.settings.compatibility.allowHyphenationAtTrackBottom, keep === 'auto' ? '1' : undefined);

      // Heading 1 refers to an undeclared Heading. In generated ODTs Word 2021 treated this like any
      // missing parent, with no margins and the default typeface. The divided word fits on page one.
      const heading = doc.body.blocks[0]!;
      assert.ok(isParagraph(heading) && heading.props.style);
      const paragraph = resolveParagraph(doc, heading.props);
      assert.equal(paragraph.props.spaceBefore ?? 0, 0);
      assert.equal(paragraph.props.spaceAfter ?? 0, 0);
      assert.equal(resolveCharacter(doc, heading.content[0]!.props, paragraph).font?.latin, 'Times New Roman');
      assert.equal((await pages()).length, 2);

      // Writer supplies its own Heading defaults. Make them explicit on a copy to exercise the
      // upstream page break, which falls exactly between the two halves of “at-mosphere”.
      const id = heading.props.style, style = doc.styles[id]!;
      const styled = { ...doc, styles: { ...doc.styles, [id]: { ...style,
        paragraph: { ...style.paragraph, spaceBefore: 12, spaceAfter: 6 },
        character: { ...style.character, font: { latin: 'Liberation Sans' } },
      } } };
      assert.equal((await pages(styled)).length, keep === 'page' ? 3 : 2);
    },
  };
}

export const wordLayout: readonly Example<WordDocument>[] = [
  {
    file: files + 'ooxmlexport/data/n764005.docx', issue: 'bnc#764005',
    source: source + 'ooxmlexport/ooxmlexport8.cxx#L220-L231',
    title: 'Float the picture from the header paragraph even with page anchors on w10:wrap',
    check(doc) {
      const header = doc.headers[doc.section.headers!.default!]!;
      const picture = [...embedsIn(header)].find(({ embed }) => embed.type === 'drawing')?.embed;
      assert.ok(picture?.type === 'drawing' && picture.drawing.type === 'picture');
      // Word 2021's reference has the picture at (72, 36), the text margin and header distance.
      assert.deepEqual(picture.anchor?.x, { relativeTo: 'column', offset: 0 });
      assert.deepEqual(picture.anchor?.y, { relativeTo: 'paragraph', offset: 0 });
      assert.equal(picture.anchor?.wrap, 'none');
    },
  },
  {
    file: files + 'rtfexport/data/tdf121623.rtf', issue: 'tdf#121623', office: true,
    source: source + 'rtfexport/rtfexport3.cxx#L488-L495',
    title: 'Fit a 33-row table and the text in the second column on one page',
    async check(doc, _stage, pages) {
      const table = [...embedsIn(doc.body)].find(({ embed }) => embed.type === 'table')?.embed;
      assert.ok(table?.type === 'table');
      assert.equal(table.rows.length, 33);
      assert.equal(doc.section.columns?.count, 2);
      assert.equal((await pages()).length, 1);
    },
  },
  {
    file: files + 'ooxmlexport/data/fdo76249.docx', issue: 'fdo#76249',
    source: source + 'ooxmlexport/ooxmlexport7.cxx#L131-L143',
    title: 'Keep the locked canvas inside the text box with its picture and both captions',
    check(doc) {
      const outer = [...embedsIn(doc.body)].find(({ embed }) => embed.type === 'drawing')?.embed;
      assert.ok(outer?.type === 'drawing' && outer.drawing.type === 'shape' && outer.drawing.text);
      const inner = [...embedsIn(outer.drawing.text)].find(({ embed }) => embed.type === 'drawing')?.embed;
      assert.ok(inner?.type === 'drawing' && inner.canvas && inner.drawing.type === 'group');
      assert.match(inner.canvas.xml, /<lc:lockedCanvas\b/);
      assert.deepEqual(inner.drawing.children.map((s) => s.type === 'shape' && s.text ? plainText(s.text) : s.type), ['picture', 'ATHENA', 'Proyecto']);
    },
  },
  hyphens('page', 'default_paragraph', 238),
  hyphens('auto', 'default_paragraph', 250),
  hyphens('page', 'text_body', 262),
  hyphens('auto', 'text_body', 274),
];
